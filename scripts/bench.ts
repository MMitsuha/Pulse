import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { fixture } from '../tests/helpers/app'
import type { Monitor, OverviewData } from '../packages/types/src'

const size = Number(process.env.PULSE_BENCH_MONITORS ?? 100)
if (!Number.isInteger(size) || size < 1 || size > 1000) throw new Error('Use 1–1000 monitors')
const concurrency = Math.min(size, 16)
let requests = 0
const target = createServer((_, reply) => {
  requests++
  reply.writeHead(200, { 'content-type': 'application/json' })
  reply.end('{"ready":true}')
})
target.listen(0, '127.0.0.1')
await once(target, 'listening')
const address = target.address()
if (!address || typeof address === 'string') throw new Error('No local port')
const f = await fixture({ allowedHosts: ['127.0.0.1'] })
const loop = monitorEventLoopDelay({ resolution: 10 })
const elapsed = (start: number) => Math.round(performance.now() - start)
async function stats(path: string) {
  const values: number[] = []
  for (let i = 0; i < 40; i++) {
    const start = performance.now()
    await f.api(path)
    values.push(performance.now() - start)
  }
  values.sort((a, b) => a - b)
  return {
    requests: values.length,
    p50Ms: Number(values[19].toFixed(2)),
    p95Ms: Number(values[37].toFixed(2)),
  }
}
try {
  await f.setup()
  await f.api('/plugins/scheduler', 'PUT', { enabled: false })
  const insertion = performance.now()
  for (let i = 0; i < size; i++) {
    await f.api('/monitors', 'POST', {
      name: 'Local fixture ' + i,
      provider: 'http',
      intervalSec: 3600,
      retries: 0,
      authorized: true,
      config: {
        url: 'http://127.0.0.1:' + address.port + '/health',
        jsonCondition: { path: 'ready', op: 'eq', value: true },
      },
    })
  }
  const createMs = elapsed(insertion)
  loop.enable()
  const start = performance.now()
  await f.api('/plugins/scheduler', 'PUT', { enabled: true, config: { concurrency, tickMs: 100 } })
  let aggregate: OverviewData
  do {
    if (elapsed(start) > 60000) throw new Error('Check batch exceeded 60 seconds')
    await delay(25)
    aggregate = await f.api<OverviewData>('/overview')
  } while (aggregate.samples < size)
  const checkMs = elapsed(start)
  if (aggregate.samples !== size || aggregate.counts.UP !== size || requests !== size)
    throw new Error('Missing, incorrect or duplicate result')
  const list = await f.api<Monitor[]>('/monitors')
  if (list.length !== size || list.some((item) => item.recent.length !== 1))
    throw new Error('Timeline mismatch')
  const overview = await stats('/overview')
  const monitors = await stats('/monitors')
  loop.disable()
  console.log(
    JSON.stringify(
      {
        node: process.version,
        os: process.platform,
        arch: process.arch,
        monitors: size,
        concurrency,
        createMs,
        checkMs,
        requests,
        checkedPerSec: Math.round((size * 1000) / checkMs),
        overview,
        monitorList: monitors,
        eventLoopP95Ms: Math.round(loop.percentile(95) / 1e4) / 100,
        rssMiB: Math.round(process.memoryUsage().rss / 1048576),
      },
      null,
      2,
    ),
  )
} finally {
  loop.disable()
  await f.close()
  target.closeAllConnections()
  target.close()
}
