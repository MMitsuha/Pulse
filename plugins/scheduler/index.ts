import { definePlugin, worker, type ScheduledMonitor } from '@pulse/sdk'
import { checkBudgetMs } from '../monitors/state'
import { execute } from './check'
export const schedulerPlugin = definePlugin({
  id: 'scheduler',
  name: 'Check scheduler',
  kind: 'service',
  version: '1.0.0',
  inject: ['monitors', 'providers', 'monitorNetwork', 'bus', 'log'],
  fields: [
    {
      type: 'number',
      integer: true,
      key: 'concurrency',
      min: 1,
      max: 128,
      default: 10,
      label: { en: 'Concurrent checks', zh: '最大并发检查数' },
    },
    {
      type: 'number',
      integer: true,
      key: 'tickMs',
      min: 100,
      max: 5000,
      default: 500,
      label: { en: 'Scheduler tick (ms)', zh: '调度间隔（毫秒）' },
    },
  ],
  apply(ctx, config) {
    const { monitors, monitorNetwork, providers, fiber, bus, log } = ctx
    const active = new Map<string, AbortController>()
    const lifecycle = fiber.signal
    function running() {
      return new Set([...active.keys(), ...providers.inFlight]).size
    }
    async function run(job: ScheduledMonitor, local: AbortController) {
      const provider = providers.monitors.get(job.provider)
      const signals = [lifecycle, local.signal]
      if (provider?.lifecycle) signals.push(provider.lifecycle)
      const boundary = job.windows.find((w) => w.startsAt > job.claimedAt)?.startsAt
      if (boundary && boundary - job.claimedAt <= checkBudgetMs(job)) {
        signals.push(AbortSignal.timeout(Math.max(0, boundary - Date.now())))
      }
      const signal = AbortSignal.any(signals)
      let committed = false
      let next = Date.now() + 1000
      try {
        if (!provider || signal.aborted || providers.inFlight.has(job.id)) return
        const network = monitorNetwork(provider.fields, job)
        const { result, attempts } = await execute(job, provider, network, signal, providers.inFlight)
        if (signal.aborted || providers.monitors.get(job.provider) !== provider) return
        committed = await monitors.finish(job, result, attempts, Date.now())
      } catch (error) {
        if (!signal.aborted && !(error instanceof DOMException && error.name === 'AbortError'))
          log('error', 'scheduler.failed', { error })
        else next = Date.now()
      } finally {
        active.delete(job.id)
        if (!committed) await monitors.release(job, next)
      }
    }
    const wake = worker(ctx, Number(config.tickMs), async (signal) => {
      const slots = Math.floor(Number(config.concurrency)) - running()
      if (slots <= 0) return
      const jobs = await monitors.claim(slots, Date.now())
      for (const job of jobs) {
        if (signal.aborted || active.has(job.id)) {
          await monitors.release(job, Date.now())
          continue
        }
        const controller = new AbortController()
        active.set(job.id, controller)
        void fiber
          .task<void>(() => run(job, controller))
          .catch((error) => log('error', 'scheduler.release_failed', { error }))
      }
    })
    bus.on('cancel', (id) => active.get(id)?.abort())
    bus.on('results', wake)
    ctx.provide('scheduler', { wake, running })
  },
})
