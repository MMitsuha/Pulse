import { Context } from 'cordis'
import { z } from 'zod'
import { registryPlugin } from '@pulse/core'
import { createNetwork } from '@pulse/server'
import { monitorPlugins } from '../../../plugins/monitor-providers'
import type { Config } from '@pulse/types'

const delay = z.number().int().min(1).max(86400000)
const grant = z.union([
  z.strictObject({
    lease: z.string().uuid(),
    timeoutMs: z.number().int().min(1).max(60000),
    intervalSec: z.number().int().min(5).max(86400),
  }),
  z.strictObject({ waitMs: delay, suspended: z.boolean().optional() }),
])
const receipt = z.strictObject({ accepted: z.literal(true), waitMs: delay })
interface ProbeOptions {
  server: string
  provider: string
  token: string
  config: Config
  allowedHosts?: string[]
}

export async function createRegionalProbe(options: ProbeOptions) {
  const server = new URL(options.server)
  if (
    (server.protocol !== 'https:' &&
      !(server.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(server.hostname))) ||
    server.username ||
    server.password ||
    server.href !== server.origin + '/' ||
    !/^[-\w]{43}$/.test(options.token)
  )
    throw new Error('invalid_agent_settings')
  const control = createNetwork([server.hostname])
  const network = createNetwork(options.allowedHosts)
  const ctx = new Context()
  async function post(path: string, data: object, parent: AbortSignal) {
    const result = await control.request(server.origin + '/api/probe/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.any([parent, AbortSignal.timeout(10000)]),
      body: JSON.stringify({ token: options.token, ...data }),
      maxBytes: 4096,
    })
    if (result.status !== 200) throw new Error('control_http_' + result.status)
    return JSON.parse(result.body)
  }
  try {
    await registryPlugin.apply(ctx, {})
    for (const plugin of monitorPlugins) await plugin.apply(ctx, {})
    const provider = ctx.providers.monitors.get(options.provider)
    if (!provider || provider.push) throw new Error('unsupported_provider')
    const config = provider.validate(options.config)
    return {
      async run(signal: AbortSignal) {
        const job = grant.parse(await post('claim', { provider: provider.id }, signal))
        if (!('lease' in job)) return job
        const now = Date.now()
        const result = await provider.check({
          config,
          network,
          now,
          lastHeartbeatAt: null,
          createdAt: now,
          intervalSec: job.intervalSec,
          signal: AbortSignal.any([signal, AbortSignal.timeout(job.timeoutMs)]),
        })
        signal.throwIfAborted()
        // Local targets, response text, request headers and provider error details stay here.
        const { ok, degraded, code, latencyMs } = result
        return receipt.parse(
          await post(
            'report',
            { lease: job.lease, ok, degraded, code, latencyMs: latencyMs ?? 0 },
            signal,
          ),
        )
      },
      close: () => ctx.fiber.dispose(),
    }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}
