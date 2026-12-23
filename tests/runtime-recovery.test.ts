import { describe, expect, it, vi } from 'vitest'
import { definePlugin, type PulsePlugin } from '../packages/sdk/src'
import { fixture } from './helpers/app'
const good: PulsePlugin = definePlugin({
  id: 'sample-view',
  name: 'Report',
  version: '1',
  kind: 'web',
  inject: [],
  fields: [],
  navigation: { path: 'custom-report', role: 'admin', label: { en: 'Report', zh: '报告' } },
  apply() {},
  async page() {
    return { description: { zh: '状态', en: 'Status' }, rows: [] }
  },
})

describe('recovery for optional extensions', () => {
  it('keeps startup and the first registration intact when reviewed entries conflict', async () => {
    const log = vi.fn()
    const duplicate = { ...good, id: 'another-view' }
    const f = await fixture({
      extensions: [
        good,
        duplicate,
        { ...good, id: 'auth', navigation: undefined },
        { ...good, id: 'other-valid', navigation: undefined },
      ],
      log,
    })
    try {
      await f.setup()
      expect((await f.api('/system')).database).toBe('sqlite')
      expect(f.app.list().filter((p) => p.id === 'auth')).toMatchObject([{ protected: true }])
      expect(f.app.list().find((p) => p.id === 'other-valid')).toMatchObject({ state: 'DISABLED' })
      expect(log.mock.calls.filter(([level]) => level === 'error')).toHaveLength(2)
      await f.app.configure(good.id, { enabled: true })
      expect(await f.api('/extensions')).toEqual([expect.objectContaining({ id: good.id })])
    } finally {
      await f.close()
    }
  })
  it('can disable a plugin with obsolete saved settings and recover on its next valid configuration', async () => {
    const entry: PulsePlugin = {
      ...good,
      fields: [{ key: 'zone', type: 'text', required: true, label: { zh: '区域', en: 'Zone' } }],
    }
    const f = await fixture({ extensions: [entry], log: vi.fn() })
    try {
      await f.setup()
      await f.app.configure(entry.id, { enabled: true, config: { zone: 'local' } })
      const { ctx } = f.app
      const obsolete = ctx.get('vault')!.seal({ oldZone: 'local' }, 'plugin:' + entry.id)
      await ctx.get('db')!.run('UPDATE plugin_configs SET config=? WHERE id=?', [obsolete, entry.id])
      await f.restart()
      expect(f.app.list().find((p) => p.id === entry.id)?.state).toBe('FAILED')
      expect(await f.api('/plugins/' + entry.id, 'PUT', { enabled: false })).toMatchObject({
        enabled: false,
        state: 'DISABLED',
      })
      expect(
        await f.app.ctx.get('db')!.one('SELECT config FROM plugin_configs WHERE id=?', [entry.id]),
      ).toEqual({ config: obsolete })
      await f.restart()
      expect(f.app.list().find((p) => p.id === entry.id)?.state).toBe('DISABLED')
      await f.app.configure(entry.id, { enabled: true, config: { zone: 'updated' } })
      expect(f.app.list().find((p) => p.id === entry.id)).toMatchObject({
        state: 'ACTIVE',
        config: { zone: 'updated' },
      })
    } finally {
      await f.close()
    }
  })
})
