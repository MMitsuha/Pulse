import { defineMonitor, type Field } from '@pulse/sdk'
import { integer } from '../monitor-common/endpoint'
import { validator } from '../monitor-common/probe'

const fields: Field[] = [
  {
    key: 'graceSec',
    type: 'number',
    min: 0,
    max: 86400,
    default: 0,
    label: { en: 'Grace period (seconds)', zh: '宽限时间（秒）' },
    description: {
      en: 'Extra time after each interval, including the first heartbeat after creation.',
      zh: '每个心跳间隔后的额外等待时间，也适用于创建后的首次上报。',
    },
  },
]
const validate = validator(fields, (values) => ({ graceSec: integer(values.graceSec, 'graceSec') }))

export const heartbeatPlugin = defineMonitor({
  id: 'heartbeat',
  name: 'Push / Heartbeat',
  push: true,
  fields,
  validate,
  async check({ config, signal, now, lastHeartbeatAt, createdAt, intervalSec }) {
    if (signal.aborted) return { ok: false, message: 'Check cancelled' }
    const { graceSec } = validate(config)
    const deadline = (lastHeartbeatAt ?? createdAt) + (intervalSec + graceSec) * 1000
    if (now > deadline) return { ok: false, message: 'Heartbeat overdue' }
    return {
      ok: true,
      nextCheckAt: deadline + 1,
      message: lastHeartbeatAt === null ? 'Waiting for first heartbeat' : 'Heartbeat received',
    }
  },
})
