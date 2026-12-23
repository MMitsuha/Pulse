import { it, expect, describe } from 'vitest'
import { randomBytes } from 'node:crypto'
import { fixture, credentials } from './helpers/app'
import { LoginLimiter } from '../plugins/auth/rate'
import { createVault } from '../plugins/vault'

describe('access and persistence', () => {
  it('rejects wrong setup code and concurrent initialization, retains session after restart', async () => {
    const f = await fixture({ setupCode: 'only-once' })
    try {
      expect((await f.api('/session')).setup).toBe(true)
      expect((await f.request('/setup', 'POST', credentials)).status).toBe(403)
      const results = await Promise.all(
        [1, 2].map(() => f.request('/setup', 'POST', { ...credentials, code: 'only-once' })),
      )
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      const cookie = results.find((r) => r.ok)!.headers.get('set-cookie')
      expect(cookie).toContain('HttpOnly')
      expect(cookie).toContain('SameSite=Strict')
      await f.restart()
      expect((await f.api('/session')).user).toMatchObject({ role: 'admin' })
      expect(await f.api<unknown[]>('/users')).toHaveLength(1)
      expect((await f.request('/logout', 'POST', {}, { origin: 'https://other.example' })).status).toBe(
        403,
      )
      await f.api('/logout', 'POST', {})
      expect((await f.request('/users')).status).toBe(401)
      expect((await f.request('/login', 'POST', { ...credentials, password: 'bad' })).status).toBe(401)
      await f.api('/login', 'POST', credentials)
      expect((await f.api<unknown[]>('/audit')).length).toBeGreaterThanOrEqual(4)
    } finally {
      await f.close()
    }
  })
  it('restricts bearer grants, revocation and viewer operations', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const token = await f.api<{ value: string; id: string }>('/tokens', 'POST', {
        name: 'Read only',
        scopes: ['read'],
      })
      const headers = { authorization: 'Bearer ' + token.value }
      expect((await f.request('/providers', 'GET', undefined, headers)).status).toBe(200)
      expect((await f.request('/users', 'GET', undefined, headers)).status).toBe(403)
      expect((await f.request('/plugins/providers', 'PUT', { enabled: false }, headers)).status).toBe(
        403,
      )
      await f.api('/tokens/' + token.id, 'DELETE')
      expect((await f.request('/providers', 'GET', undefined, headers)).status).toBe(401)
      await f.api('/users', 'POST', { ...credentials, username: 'guest', role: 'viewer' })
      await f.api('/login', 'POST', { ...credentials, username: 'guest' })
      expect((await f.request('/plugins')).status).toBe(403)
      expect(
        (await f.request('/tokens', 'POST', { name: 'upgrade', scopes: ['monitors:write'] })).status,
      ).toBe(403)
    } finally {
      await f.close()
    }
  })
  it('bounds login attempts and isolates encrypted records by purpose', () => {
    const limit = new LoginLimiter(2, 100)
    limit.attempt('client', 0)
    limit.attempt('client', 1)
    expect(() => limit.attempt('client', 99)).toThrow('rate_limited')
    expect(() => limit.attempt('client', 100)).not.toThrow()
    const vault = createVault(randomBytes(32))
    const value = vault.seal({ token: 'not-for-logs' }, 'channel:a')
    expect(value).not.toContain('not-for-logs')
    expect(vault.open(value, 'channel:a')).toEqual({ token: 'not-for-logs' })
    expect(() => vault.open(value, 'channel:b')).toThrow()
  })
})
