import { it, expect, vi } from 'vitest'
import { setTimeout as delay } from 'node:timers/promises'
import {
  defineMonitor,
  definePlugin,
  type MonitorProvider,
  type CheckInput,
  type CheckResult,
} from '../packages/sdk/src'
import { createRuntime } from '../packages/core/src'
import { fixture } from './helpers/app'
import type { Monitor, MonitorSaved } from '../packages/types/src'

const input = {
  provider: 'local',
  name: 'Fixture',
  authorized: true,
  timeoutMs: 1000,
  intervalSec: 5,
  retries: 0,
  failureThreshold: 1,
}
class Provider implements MonitorProvider {
  id = 'local'
  name = 'Local'
  fields = []
  validate() {
    return {}
  }
  async check(input: CheckInput): Promise<CheckResult> {
    input.signal.throwIfAborted()
    return { ok: true, message: this.name }
  }
}
it('registers class-based providers and bulk actions only affect matching states', async () => {
  const f = await fixture({ extensions: [defineMonitor(new Provider())] })
  try {
    await f.setup()
    await f.app.configure('monitor-local', { enabled: true })
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', input)
    await vi.waitFor(async () => expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('UP'))
    const cancellations = vi.fn()
    f.app.ctx.get('bus')!.on('cancel', cancellations)
    expect(await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'resume' })).toEqual({
      affected: 0,
    })
    expect(cancellations).not.toHaveBeenCalled()
  } finally {
    await f.close()
  }
})
it('never stores cancelled checks during concurrent provider reload', async () => {
  let starts = 0
  const calls = vi.fn(async ({ signal }: CheckInput) => {
    const n = ++starts
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    )
    if (n === 2) await delay(40)
    return { ok: false, message: 'cancelled' }
  })
  const f = await fixture({
    extensions: [
      defineMonitor({ id: 'local', name: 'Local', fields: [], validate: (c) => c, check: calls }),
    ],
  })
  try {
    await f.setup()
    await f.app.configure('monitor-local', { enabled: true })
    await f.api('/monitors', 'POST', input)
    await f.api('/monitors', 'POST', input)
    await vi.waitFor(() => expect(starts).toBe(2))
    await f.app.configure('monitor-local', { enabled: false })
    expect(await f.app.ctx.get('db')!.all('SELECT id FROM monitor_results')).toEqual([])
  } finally {
    await f.close()
  }
})
it('does not retry or commit checks that run into maintenance', async () => {
  let calls = 0
  const check = async ({ signal }: CheckInput) => {
    calls++
    await delay(260, undefined, { signal })
    return { ok: false, message: 'unavailable' }
  }
  const f = await fixture({
    extensions: [defineMonitor({ id: 'local', name: 'Local', fields: [], validate: (c) => c, check })],
  })
  try {
    await f.setup()
    await f.app.configure('monitor-local', { enabled: true })
    await f.app.configure('scheduler', { config: { tickMs: 100 } })
    const now = Date.now()
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
      ...input,
      retries: 2,
      windows: [{ title: 'Update', startsAt: now + 160, endsAt: now + 1100 }],
    })
    await vi.waitFor(
      async () => expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('MAINTENANCE'),
      { timeout: 800 },
    )
    expect(calls).toBe(1)
    expect(await f.api('/monitors/' + id + '/results')).toEqual([])
    await vi.waitFor(async () => expect(calls).toBe(2), { timeout: 1700 })
  } finally {
    await f.close()
  }
})
it('caps ignored cancellation, tracks the outstanding operation and allows unloading', async () => {
  let finish!: () => void
  const blocked = new Promise<void>((resolve) => {
    finish = resolve
  })
  const check = vi.fn(async () => {
    await blocked
    return { ok: true, message: 'late' }
  })
  const f = await fixture({
    extensions: [defineMonitor({ id: 'local', name: 'Local', fields: [], validate: (c) => c, check })],
  })
  try {
    await f.setup()
    await f.app.configure('monitor-local', { enabled: true })
    await f.app.configure('scheduler', { config: { concurrency: 1, tickMs: 100 } })
    await f.api('/monitors', 'POST', { ...input, timeoutMs: 100, retries: 1 })
    await delay(500)
    expect(check).toHaveBeenCalledTimes(1)
    expect(f.app.ctx.get('scheduler')!.running()).toBe(1)
    const disable = f.app.configure('monitor-local', { enabled: false }).then(() => true)
    expect(await Promise.race([disable, delay(600, false)])).toBe(true)
  } finally {
    finish()
    await f.close()
  }
})
it('waits for reviewed extensions before scheduling, even on a slow restart', async () => {
  const plugin = defineMonitor({
    id: 'local',
    name: 'Local',
    fields: [],
    validate: (c) => c,
    check: async () => ({ ok: true, message: 'ok' }),
  })
  const f = await fixture({
    extensions: [
      {
        ...plugin,
        async apply(ctx, config) {
          await delay(80)
          return plugin.apply(ctx, config)
        },
      },
    ],
  })
  try {
    await f.setup()
    await f.app.configure('monitor-local', { enabled: true })
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', input)
    await vi.waitFor(async () => expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('UP'))
    await f.app.ctx.get('db')!.run('UPDATE monitors SET due_at=0')
    await f.restart()
    await vi.waitFor(
      async () => expect((await f.api<unknown[]>('/monitors/' + id + '/results')).length).toBe(2),
      { timeout: 1500 },
    )
  } finally {
    await f.close()
  }
})
it('reports failing plugin disposers before declaring shutdown successful', async () => {
  const logger = vi.fn()
  const app = createRuntime(logger)
  await app.install(
    definePlugin({
      id: 'cleanup',
      name: 'cleanup',
      kind: 'service',
      fields: [],
      version: '1',
      inject: [],
      apply(ctx) {
        ctx.effect(() => () => {
          throw new Error('cleanup failure')
        })
      },
    }),
  )
  await expect(app.stop()).rejects.toThrow('cleanup')
  expect(logger).toHaveBeenCalled()
})
