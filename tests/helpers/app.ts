import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createApp, type AppOptions } from '../../apps/pulse/src/app'
import type { Logger } from '../../packages/sdk/src'

export const credentials = { username: 'admin', password: 'this is a test passphrase' }
export async function fixture(options: Partial<AppOptions> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'pulse-api-'))
  const log: Logger = (level, event, fields) => {
    if (level === 'error') console.error(event, fields)
  }
  const config = { directory, log, ...options }
  let app = await createApp(config)
  let base = await app.listen()
  let cookie = ''
  async function request(
    path: string,
    method = 'GET',
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const r = await fetch(base + '/api' + path, {
      method,
      headers: {
        'x-pulse-request': '1',
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const set = r.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0]
    return r
  }
  async function api<T = Record<string, unknown>>(
    path: string,
    method = 'GET',
    data?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> {
    const response = await request(path, method, data, headers)
    if (!response.ok)
      throw new Error(method + ' ' + path + ' failed ' + response.status + ' ' + (await response.text()))
    return response.json() as Promise<T>
  }
  return {
    get app() {
      return app
    },
    get cookie() {
      return cookie
    },
    get base() {
      return base
    },
    directory,
    request,
    api,
    setup: () => api('/setup', 'POST', credentials),
    async restart() {
      await app.stop()
      app = await createApp(config)
      base = await app.listen()
    },
    async close() {
      await app.stop()
      await rm(directory, { recursive: true, force: true })
    },
  }
}
