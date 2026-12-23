import { describe, it, expect, vi } from 'vitest'
import { createRuntime, registryPlugin } from '../packages/core/src/index'
import { definePlugin, defineMonitor } from '../packages/sdk/src/index'

const plugin = definePlugin({
  id: 'counter',
  name: 'Counter',
  version: '1.0.0',
  kind: 'service',
  inject: [],
  fields: [
    { key: 'step', label: { en: 'Step', zh: '步长' }, type: 'number', min: 1, max: 10, default: 2 },
  ],
  apply(ctx, config) {
    if (config.step === 7) throw new Error('broken')
    ctx.provide('counter', config.step)
  },
})
describe('Cordis runtime', () => {
  it('owns dependent resources and reactivates after a provider returns', async () => {
    const app = createRuntime(vi.fn())
    const seen = vi.fn(),
      dispose = vi.fn()
    await app.install(plugin)
    await app.install(
      definePlugin({
        id: 'consumer',
        name: 'Consumer',
        version: '1',
        kind: 'service',
        inject: ['counter', 'bus'],
        fields: [],
        apply(ctx) {
          ctx.bus.on('results', seen)
          ctx.effect(() => dispose)
        },
      }),
    )
    app.ctx.get('bus')!.emit('results')
    expect(seen).toHaveBeenCalledTimes(1)
    await app.configure('counter', { enabled: false })
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(app.list().find((p) => p.id === 'consumer')?.state).toBe('PENDING')
    app.ctx.get('bus')!.emit('results')
    expect(seen).toHaveBeenCalledTimes(1)
    await app.configure('counter', { enabled: true })
    app.ctx.get('bus')!.emit('results')
    expect(seen).toHaveBeenCalledTimes(2)
    await app.stop()
    expect(dispose).toHaveBeenCalledTimes(2)
  })
  it('rejects unknown or protected modules and rolls back failed config changes', async () => {
    const app = createRuntime(vi.fn())
    await app.install(plugin)
    await app.install(registryPlugin)
    await expect(app.configure('providers', { enabled: false })).rejects.toMatchObject({ status: 409 })
    await expect(app.configure('remote-package', { enabled: true })).rejects.toMatchObject({
      status: 404,
    })
    await expect(app.configure('counter', { config: { step: -1 } })).rejects.toMatchObject({
      status: 400,
    })
    await app.configure('counter', { config: { step: 3 } })
    expect(app.ctx.get('counter')).toBe(3)
    await expect(app.configure('counter', { config: { step: 7 } })).rejects.toMatchObject({
      status: 409,
    })
    expect(app.ctx.get('counter')).toBe(3)
    await app.stop()
  })
  it('unregisters a provider, aborts its work and isolates bad listeners', async () => {
    const app = createRuntime(vi.fn())
    await app.install(registryPlugin)
    await app.install(
      defineMonitor({
        id: 'sample',
        name: 'Sample',
        fields: [],
        validate: (c) => c,
        check: async () => ({ ok: true, message: 'OK' }),
      }),
    )
    const seen = vi.fn()
    app.ctx.get('bus')!.on('results', () => {
      throw new Error('broken listener')
    })
    app.ctx.get('bus')!.on('results', seen)
    app.ctx.get('bus')!.emit('results')
    expect(seen).toHaveBeenCalledOnce()
    const providers = app.ctx.get('providers')!
    expect(providers.monitors.has('sample')).toBe(true)
    await app.configure('monitor-sample', { enabled: false })
    expect(providers.monitors.size).toBe(0)
    await app.stop()
  })
})
