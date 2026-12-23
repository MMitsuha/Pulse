import { createServer } from 'node:http'
import { once } from 'node:events'
import { fixture } from './app'
import type {
  MonitorSaved,
  NotificationPolicy,
  Incident,
  AlertRule,
  Delivery,
} from '../../packages/types/src'

export interface Receipt {
  path: string
  key: string
  body: { title: string; body: string; idempotencyKey: string }
}
export async function alertFixture(databaseUrl?: string) {
  const received: Receipt[] = []
  const server = createServer(async (req, res) => {
    let payload = ''
    for await (const bytes of req) payload += bytes
    received.push({
      path: req.url!,
      key: String(req.headers['idempotency-key']),
      body: JSON.parse(payload),
    })
    res.writeHead(req.url === '/fail' ? 503 : 200).end('OK')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no_port')
  const url = 'http://127.0.0.1:' + address.port
  const f = await fixture({ databaseUrl, allowedHosts: ['127.0.0.1'] })
  await f.setup()
  await f.api('/plugins/scheduler', 'PUT', { enabled: false })
  const base = Date.now() + 60000
  async function channel(path: string) {
    return (
      await f.api<{ id: string }>('/channels', 'POST', {
        provider: 'webhook',
        name: path,
        config: { url: url + '/' + path, token: 'sensitive-token' },
      })
    ).id
  }
  async function monitor(name = 'API', extra: Record<string, unknown> = {}) {
    return (
      await f.api<MonitorSaved>('/monitors', 'POST', {
        name,
        provider: 'http',
        config: { url: url + '/check' },
        authorized: true,
        failureThreshold: 1,
        intervalSec: 5,
        tags: ['prod'],
        ...extra,
      })
    ).id
  }
  async function policy(channelIds: string[], options: Record<string, unknown> = {}) {
    return f.api<NotificationPolicy>('/policies', 'POST', { name: 'On call', channelIds, ...options })
  }
  async function rule(p: NotificationPolicy, options: Record<string, unknown> = {}) {
    return f.api<AlertRule>('/rules', 'POST', {
      name: 'Production',
      policyId: p.id,
      tags: ['prod'],
      ...options,
    })
  }
  const issues = () => f.api<Incident[]>('/incidents')
  const deliveries = () => f.api<Delivery[]>('/deliveries')
  const evaluate = (at: number) => f.app.ctx.get('alerts')!.evaluate(at)
  const dispatch = (at: number) => f.app.ctx.get('dispatcher')!.dispatch(at)
  async function check(at: number, ok: boolean, selected?: string[]) {
    const ctx = f.app.ctx
    const service = ctx.get('monitors')!
    const jobs = await service.claim(100, at)
    if (!jobs.length) throw new Error('empty claim')
    for (const job of jobs) {
      if (selected && !selected.includes(job.id)) {
        await service.release(job, at)
        continue
      }
      await service.finish(job, { ok, message: ok ? 'OK' : 'Service unavailable', latencyMs: 40 }, 1, at)
    }
    await ctx.get('incidents')!.drain()
    await evaluate(at)
  }
  async function close() {
    await f.close()
    server.closeAllConnections()
    server.close()
  }
  return {
    f,
    received,
    base,
    channel,
    policy,
    rule,
    monitor,
    issues,
    deliveries,
    check,
    evaluate,
    dispatch,
    close,
    url,
  }
}
