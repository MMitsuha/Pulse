import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { defineMonitor, type Field } from '@pulse/sdk'
import { hostField, hostName, resolveTarget, integer } from '../monitor-common/endpoint'
import { networkCheck, validator } from '../monitor-common/probe'

const run = promisify(execFile)
const fields: Field[] = [
  hostField,
  {
    key: 'count',
    type: 'number',
    integer: true,
    min: 1,
    max: 10,
    default: 3,
    label: { zh: '探测次数', en: 'Echo requests' },
    description: { zh: '每轮发送 1 至 10 个请求。', en: 'Send 1 to 10 requests per check.' },
  },
  {
    key: 'packetSize',
    type: 'number',
    integer: true,
    min: 8,
    max: 1400,
    default: 56,
    advanced: true,
    label: { zh: '数据大小（字节）', en: 'Payload size (bytes)' },
    description: { zh: '不含 IP 和 ICMP 头。', en: 'Excludes IP and ICMP headers.' },
  },
  {
    key: 'waitSec',
    type: 'number',
    integer: true,
    min: 1,
    max: 30,
    default: 2,
    advanced: true,
    label: { zh: '等待回复（秒）', en: 'Reply timeout (s)' },
    description: { zh: '整轮仍受监控超时限制。', en: 'The monitor timeout applies to the whole check.' },
  },
]
const validate = validator(fields, (v) => ({
  host: hostName(v.host),
  count: integer(v.count, 'count'),
  packetSize: integer(v.packetSize, 'packetSize'),
  waitSec: integer(v.waitSec, 'waitSec'),
}))

export const pingPlugin = defineMonitor({
  id: 'ping',
  name: 'ICMP Ping',
  fields,
  validate,
  check: networkCheck(validate, 'ICMP check failed', async ({ config, network, signal }) => {
    const { address, family } = await resolveTarget(network, config.host, signal)
    const mac = process.platform === 'darwin'
    const file = mac ? (family === 6 ? '/sbin/ping6' : '/sbin/ping') : '/usr/bin/ping'
    const args = ['-n', '-c', String(config.count), '-s', String(config.packetSize)]
    if (!mac || family === 4) args.push('-W', String(config.waitSec * (mac ? 1000 : 1)))
    // Never pass raw monitor input, shell strings or application secrets to ping.
    try {
      const { stdout } = await run(file, [...args, address], {
        signal,
        encoding: 'utf8',
        maxBuffer: 16384,
        env: { LC_ALL: 'C' },
      })
      const avg = stdout.match(/(?:rtt|round-trip)[^=]*=\s*[\d.]+\/([\d.]+)\//)?.[1]
      if (!avg || !Number.isFinite(Number(avg))) return { ok: false, message: 'No ICMP reply' }
      return { ok: true, message: 'ICMP echo received', latencyMs: Number(avg) }
    } catch (e) {
      signal.throwIfAborted()
      const code = (e as { code?: number | string }).code
      return {
        ok: false,
        message: typeof code === 'number' ? 'No ICMP reply' : 'ICMP probe unavailable',
      }
    }
  }),
})
