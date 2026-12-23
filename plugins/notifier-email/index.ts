import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { connect, isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { defineNotifier } from '@pulse/sdk'
import nodemailer from 'nodemailer'
import type SMTPTransport from 'nodemailer/lib/smtp-transport'
import { z } from 'zod'
import { field, optional, validHost } from '../notifier-common/config'
import { delivery, DeliveryError } from '../notifier-common/delivery'

const mailbox = z
  .email()
  .max(254)
  .refine((value) => {
    const [local, domain] = value.split('@')
    return local.length <= 64 && z.hostname().safeParse(domain).success
  })
const credential = optional(
  z
    .string()
    .max(1024)
    .regex(/^[^\p{Cc}]+$/u)
    .refine((value) => !!value.trim()),
)
const schema = z
  .strictObject({
    host: z.string().max(253).refine(validHost),
    port: z.number().int().min(1).max(65535).optional(),
    secure: z.boolean().optional(),
    user: credential,
    password: credential,
    from: mailbox,
    to: mailbox,
  })
  .refine((c) => !c.user || !!c.password, { path: ['password'] })
  .refine((c) => !c.password || !!c.user, { path: ['user'] })
  .transform((config) => ({
    ...config,
    port: config.port ?? (config.secure ? 465 : 587),
    secure: config.secure ?? config.port === 465,
  }))

function smtpError(error: unknown) {
  const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number }
  const status =
    typeof responseCode === 'number' &&
    Number.isInteger(responseCode) &&
    responseCode >= 400 &&
    responseCode <= 599
      ? ' (' + responseCode + ')'
      : ''
  if (code === 'EAUTH') return new DeliveryError('SMTP authentication failed' + status)
  if (code === 'ETIMEDOUT') return new DeliveryError('SMTP timed out')
  // Nodemailer wraps Node's TLS errors as ESOCKET. Classify only, never log the raw reason.
  if (
    code === 'ETLS' ||
    (code === 'ESOCKET' &&
      error instanceof Error &&
      /certificate|self[- ]signed|tls|ssl|altname|unable to verify/i.test(error.message))
  ) {
    return new DeliveryError('SMTP TLS negotiation or certificate verification failed' + status)
  }
  return new DeliveryError(
    status ? 'SMTP message rejected' + status : 'SMTP connection or delivery failed',
  )
}

export const email = defineNotifier({
  id: 'email',
  networkTarget: { type: 'smtp', field: 'host' },
  name: 'Email (SMTP)',
  capabilities: ['text'],
  fields: [
    field('host', 'SMTP host', 'SMTP 主机'),
    field('port', 'Port', '端口', {
      type: 'number',
      integer: true,
      min: 1,
      max: 65535,
      default: 587,
      defaultWhen: { key: 'secure', equals: true, value: 465 },
    }),
    field('secure', 'Implicit TLS', '隐式 TLS', {
      type: 'boolean',
      default: false,
      defaultWhen: { key: 'port', equals: 465, value: true },
      description: {
        en: 'Usually enabled on port 465. Otherwise STARTTLS is mandatory.',
        zh: '465 端口通常启用此项。关闭时仍强制使用 STARTTLS。',
      },
    }),
    field('user', 'Username', '用户名', { type: 'secret', required: false }),
    field('password', 'Password', '密码', { type: 'secret', required: false }),
    field('from', 'Sender address', '发件邮箱'),
    field('to', 'Recipient address', '收件邮箱', {
      description: { en: 'One address per channel.', zh: '每个渠道填写一个邮箱。' },
    }),
  ],
  ...delivery(schema, async (config, { network, signal, message }) => {
    const { host, port, secure, user, password, from, to } = config
    const pin = await network.resolve(host, signal)
    signal.throwIfAborted()
    if (isIP(pin.address) !== pin.family) throw new DeliveryError('Invalid resolved SMTP address')
    // Supply an already connected socket. Nodemailer must neither resolve the hostname
    // again nor fall back to another address if this connection fails.
    const socket = network.tunnel
      ? await network.tunnel(pin.address, port, signal)
      : connect({ host: pin.address, family: pin.family, port })
    try {
      if (!network.tunnel) await once(socket, 'connect', { signal })
      signal.throwIfAborted()
      const options: SMTPTransport.Options & { forceAuth: boolean } = {
        connection: socket,
        host: pin.address,
        port,
        secure,
        requireTLS: !secure,
        tls: {
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
          ...(network.caPem ? { ca: network.caPem } : {}),
          servername: isIP(host) ? undefined : host,
          checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert),
        },
        auth: user && password ? { user, pass: password } : undefined,
        forceAuth: !!user,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 10_000,
        disableFileAccess: true,
        disableUrlAccess: true,
      }
      const transport = nodemailer.createTransport(options)
      const id = createHash('sha256').update(message.idempotencyKey).digest('hex')
      let abort: () => void
      const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(new DeliveryError('SMTP cancelled'))
        signal.addEventListener('abort', abort, { once: true })
      })
      try {
        const result = await Promise.race([
          cancelled,
          transport.sendMail({
            from,
            to,
            subject: message.title.replace(/[\r\n]+/g, ' '),
            text: message.body,
            messageId: '<' + id + '@' + from.split('@')[1] + '>',
          }),
        ])
        if (result.accepted.length !== 1 || result.rejected.length)
          throw new DeliveryError('SMTP recipient rejected')
      } finally {
        signal.removeEventListener('abort', abort!)
        transport.close()
      }
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw smtpError(error)
    } finally {
      // Closing an unpooled transporter alone does not close an in-flight socket.
      socket.destroy()
    }
  }),
})
