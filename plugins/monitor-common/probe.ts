import { maxCheckTimeoutMs } from '@pulse/types'
import {
  parseFields,
  networkFailure,
  Problem,
  type CheckInput,
  type CheckResult,
  type Config,
  type Field,
  type MonitorProvider,
} from '@pulse/sdk'

/** Shared by the built-in probes. Keep user input and native error text out of the result. */
export function validator<T extends Config>(fields: Field[], normalize: (values: Config) => T) {
  return (input: Config): T => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Problem(400, 'invalid_monitor_config')
    }
    try {
      return normalize(parseFields(fields, input))
    } catch (error) {
      if (error instanceof Problem && fields.some((field) => field.key === error.field)) throw error
      throw new Problem(400, 'invalid_monitor_config')
    }
  }
}

export function networkCheck<T extends Config>(
  validate: (config: Config) => T,
  failure: string,
  check: (input: Omit<CheckInput, 'config'> & { config: T }) => Promise<CheckResult>,
): MonitorProvider['check'] {
  return async (input) => {
    const start = performance.now()
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(maxCheckTimeoutMs)])
    let result: CheckResult
    try {
      signal.throwIfAborted()
      result = await check({ ...input, signal, config: validate(input.config) })
      signal.throwIfAborted()
    } catch (error) {
      const reason = networkFailure(error)?.message
      const timedOut = signal.aborted && signal.reason?.name === 'TimeoutError'
      result = {
        ok: false,
        message: timedOut
          ? 'Check timed out'
          : signal.aborted
            ? 'Check cancelled'
            : reason && reason !== 'Network operation failed'
              ? reason
              : failure,
      }
    }
    return { ...result, latencyMs: Math.round(result.latencyMs ?? performance.now() - start) }
  }
}
