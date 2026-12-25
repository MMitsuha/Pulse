import { setTimeout as delay } from 'node:timers/promises'
import type { CheckResult, MonitorProvider, Network, ScheduledMonitor } from '@pulse/sdk'

// These sample columns use signed INTEGER on both database backends.
function sampleInteger(value: number) {
  return Number.isInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647
}

async function attempt(
  job: ScheduledMonitor,
  provider: MonitorProvider,
  network: Network,
  parent: AbortSignal,
): Promise<CheckResult> {
  const now = Date.now()
  if (job.windows.some((w) => w.startsAt > job.claimedAt && w.startsAt <= now))
    throw new DOMException('Maintenance', 'AbortError')
  const trace: import('@pulse/types').HttpPhase[] = []
  const timeout = AbortSignal.timeout(job.timeoutMs)
  const signal = AbortSignal.any([parent, timeout])
  const start = performance.now()
  let cancel!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason)
  })
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const result = await Promise.race([
      provider.check({
        trace,
        monitorId: job.id,
        signal,
        network,
        config: job.config,
        now: Date.now(),
        lastHeartbeatAt: job.lastHeartbeatAt,
        createdAt: job.createdAt,
        intervalSec: job.intervalSec,
      }),
      cancelled,
    ])
    signal.throwIfAborted()
    if (
      typeof result?.ok !== 'boolean' ||
      typeof result.message !== 'string' ||
      (result.degraded != null && typeof result.degraded !== 'boolean') ||
      (result.code != null && !sampleInteger(result.code)) ||
      (result.certificateDays != null && !sampleInteger(result.certificateDays)) ||
      (result.latencyMs != null &&
        (!Number.isFinite(result.latencyMs) || !sampleInteger(Math.round(result.latencyMs)))) ||
      (result.nextCheckAt != null && !Number.isSafeInteger(result.nextCheckAt))
    )
      throw new Error('invalid_check_result')
    return {
      ...result,
      trace: trace.length ? trace : undefined,
      latencyMs: Math.max(0, Math.round(result.latencyMs ?? performance.now() - start)),
    }
  } catch {
    parent.throwIfAborted()
    return {
      trace: trace.length ? trace : undefined,
      ok: false,
      message: timeout.aborted ? 'Check timed out' : 'Check failed',
      latencyMs: Math.round(performance.now() - start),
    }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
export async function execute(
  job: ScheduledMonitor,
  provider: MonitorProvider,
  network: Network,
  signal: AbortSignal,
  pending: ReadonlySet<string>,
) {
  let attempts = 0
  for (;;) {
    signal.throwIfAborted()
    const result = await attempt(job, provider, network, signal)
    attempts++
    if (result.ok || attempts > job.retries || provider.push) return { result, attempts }
    await delay(Math.min(1500, 150 * 2 ** (attempts - 1)), undefined, { signal })
    if (pending.has(job.id)) return { result, attempts }
  }
}
