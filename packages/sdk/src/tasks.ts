import type { Context } from 'cordis'
/** Coalesce hints, retaining durable work between runs. The boot service appears only
 * after every enabled, reviewed extension has had a chance to register providers. */
export function worker(ctx: Context, intervalMs: number, work: (signal: AbortSignal) => Promise<void>) {
  let active = false,
    requested = false,
    ready = false
  const { fiber, log } = ctx
  const wake = () => {
    if (!ready || fiber.signal.aborted) return
    if (active) {
      requested = true
      return
    }
    active = true
    void fiber
      .task<void>(async () => {
        do {
          requested = false
          try {
            await work(fiber.signal)
          } catch (error) {
            if (!fiber.signal.aborted) log('error', 'worker.failed', { plugin: fiber.name, error })
          }
        } while (requested && ready && !fiber.signal.aborted)
      })
      .catch(() => {})
      .finally(() => {
        active = false
        if (requested && ready) wake()
      })
  }
  ctx.inject(['workersReady'], (scope) => {
    ready = true
    const handle = setInterval(wake, intervalMs)
    const start = setTimeout(wake, 0)
    scope.effect(() => () => {
      ready = false
      clearInterval(handle)
      clearTimeout(start)
    })
  })
  return wake
}
