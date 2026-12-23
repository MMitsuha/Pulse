import { Problem, DeliveryError } from '@pulse/sdk'
import type { Config, NotifierProvider, NotificationMessage, SendInput } from '@pulse/sdk'
import { z } from 'zod'

// Only application-controlled errors may be shown in the delivery log.
export { DeliveryError }

const envelope: z.ZodType<NotificationMessage> = z.object({
  title: z.string(),
  body: z.string(),
  severity: z.enum(['Info', 'Warning', 'Critical']),
  format: z.enum(['text', 'markdown']),
  idempotencyKey: z.string().regex(/^[!-~]{1,255}$/),
})

export function delivery<T extends Config>(
  schema: z.ZodType<T>,
  deliver: (config: T, input: SendInput) => Promise<void>,
): Pick<NotifierProvider, 'validate' | 'send'> {
  function validate(config: Config) {
    const result = schema.safeParse(config)
    if (!result.success) {
      const field = result.error.issues[0].path[0]
      if (typeof field === 'string') throw new Problem(400, 'invalid_field', field)
      throw new Problem(400, 'invalid_notifier_config')
    }
    return result.data
  }
  return {
    validate,
    async send(input) {
      const config = validate(input.config)
      const result = envelope.safeParse(input.message)
      if (!result.success) {
        const invalidKey = result.error.issues[0].path[0] === 'idempotencyKey'
        throw new DeliveryError(invalidKey ? 'Invalid idempotency key' : 'Invalid notification message')
      }
      const message = result.data
      if (!message.title.trim() && !message.body.trim()) throw new DeliveryError('Empty notification')
      const deadline = AbortSignal.timeout(15_000)
      const signal = AbortSignal.any([input.signal, deadline])
      try {
        signal.throwIfAborted()
        await deliver(config, { ...input, message, signal })
      } catch (error) {
        if (signal.aborted) {
          const timeout = deadline.aborted || signal.reason?.name === 'TimeoutError'
          throw new DeliveryError(timeout ? 'Notification timed out' : 'Notification cancelled')
        }
        if (error instanceof DeliveryError) throw error
        throw new DeliveryError('Notification network request failed')
      }
    },
  }
}

export function content(message: NotificationMessage) {
  return [message.title, message.body].filter(Boolean).join('\n')
}

export function limit(value: string, max: number, unit: 'bytes' | 'characters' = 'bytes') {
  const length = unit === 'bytes' ? Buffer.byteLength(value) : Array.from(value).length
  if (length > max) throw new DeliveryError('Message exceeds the limit of ' + max + ' ' + unit)
}
