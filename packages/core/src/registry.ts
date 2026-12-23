import { Service, type Context } from 'cordis'
import {
  definePlugin,
  type CheckResult,
  type MonitorProvider,
  type NotifierProvider,
  type ProviderRegistry,
} from '@pulse/sdk'

/** Give an aborted provider a short cleanup grace. An extension that never settles
 * cannot keep the Cordis unload operation waiting forever. */
function bounded<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => {
      timer = setTimeout(() => reject(new DOMException('Operation aborted', 'AbortError')), 200)
    }
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
  return Promise.race([operation, cancelled]).finally(() => {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  })
}
class Providers extends Service implements ProviderRegistry {
  monitors: ProviderRegistry['monitors'] = new Map()
  notifiers: ProviderRegistry['notifiers'] = new Map()
  inFlight = new Set<string>()
  constructor(ctx: Context) {
    super(ctx, 'providers')
  }

  private register<T extends { id: string }>(ctx: Context, entries: Map<string, T>, provider: T) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(provider.id) || entries.has(provider.id))
      throw new Error('invalid_or_duplicate_provider')
    ctx.effect(() => {
      entries.set(provider.id, provider)
      return () => {
        entries.delete(provider.id)
      }
    })
  }
  registerMonitor(ctx: Context, p: MonitorProvider) {
    const { fiber } = ctx,
      lifecycle = fiber.signal
    const pending = this.inFlight
    this.register(ctx, this.monitors, {
      id: p.id,
      name: p.name,
      fields: p.fields,
      push: p.push,
      lifecycle,
      validate: (input) => p.validate(input),
      check(input) {
        const id = input.monitorId
        const signal = AbortSignal.any([lifecycle, input.signal])
        return fiber.task<CheckResult>(() => {
          if (signal.aborted) throw new DOMException('Operation aborted', 'AbortError')
          if (id && pending.has(id)) throw new Error('already_in_flight')
          if (id) pending.add(id)
          const result = Promise.resolve()
            .then(() => {
              if (signal.aborted) throw new DOMException('Operation aborted', 'AbortError')
              return p.check({ ...input, signal })
            })
            .finally(() => {
              if (id) pending.delete(id)
            })
          return bounded(result, signal)
        })
      },
    })
  }
  registerNotifier(ctx: Context, p: NotifierProvider) {
    const { fiber } = ctx,
      lifecycle = fiber.signal
    this.register(ctx, this.notifiers, {
      id: p.id,
      name: p.name,
      fields: p.fields,
      capabilities: p.capabilities,
      networkTarget: p.networkTarget,
      lifecycle,
      validate: (input) => p.validate(input),
      send(input) {
        const signal = AbortSignal.any([lifecycle, input.signal])
        return fiber.task<void>(() =>
          bounded(
            Promise.resolve().then(() => {
              if (signal.aborted) throw new DOMException('Operation aborted', 'AbortError')
              return p.send({ ...input, signal })
            }),
            signal,
          ),
        )
      },
    })
  }
}
export const registryPlugin = definePlugin({
  id: 'providers',
  name: 'Provider registry',
  kind: 'infrastructure',
  version: '1.0.0',
  protected: true,
  inject: [],
  fields: [],
  apply(ctx) {
    new Providers(ctx)
  },
})
