import { definePlugin } from '@pulse/sdk'
import { createNetwork, channelTransport } from '@pulse/server'
export function networkPlugin(allowedHosts: string[]) {
  return definePlugin({
    id: 'network',
    name: 'Outbound policy',
    kind: 'infrastructure',
    protected: true,
    version: '1.0.0',
    fields: [],
    inject: [],
    apply(ctx) {
      const network = createNetwork(allowedHosts)
      ctx.provide('network', network)
      ctx.provide('notifierNetwork', (provider, config, policy) =>
        channelTransport(network, allowedHosts, provider, config, policy),
      )
      // An opt-in belongs to this job only. Do not modify shared monitors or notification transports.
      ctx.provide('monitorNetwork', (fields, job) => {
        if (job.allowPrivate !== true && job.allowReserved !== true) return network
        const target = fields.find((field) => field.target)
        if (!target) return network
        const value = job.config[target.key]
        if (typeof value !== 'string' || !value) return network
        const host = target.target === 'url' ? new URL(value).hostname : value
        const reservedTargets = [host]
        const redirect = fields.find((field) => field.redirectTarget)
        const origin = redirect && job.config[redirect.key]
        if (typeof origin === 'string' && origin && job.allowReserved)
          reservedTargets.push(new URL(origin).hostname)
        return createNetwork(job.allowPrivate === true ? [...allowedHosts, host] : allowedHosts, {
          reservedHost: job.allowReserved === true ? reservedTargets : undefined,
        })
      })
    },
  })
}
