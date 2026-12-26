import { definePlugin } from '@pulse/sdk'
import type { Period } from '@pulse/types'

export const report = definePlugin({
  id: 'availability-report',
  name: 'Availability report',
  version: '1.0.0',
  kind: 'web',
  inject: ['metrics'],
  navigation: {
    path: 'availability',
    label: { zh: '可用率报告', en: 'Availability report' },
    role: 'operator',
  },
  fields: [
    {
      key: 'range',
      label: { zh: '统计周期', en: 'Period' },
      type: 'select',
      default: '7d',
      options: ['24h', '7d', '30d', '90d'].map((value) => ({
        value,
        label: { zh: value.replace('d', ' 天').replace('h', ' 小时'), en: value },
      })),
    },
  ],
  apply() {},
  async page(ctx, config) {
    const range = config.range as Period
    const { points } = await ctx.metrics.history(range)
    const labelLength = range === '24h' ? 13 : 10
    return {
      description: {
        zh: '按 UTC 时间段汇总所有服务的实际检测。',
        en: 'Checks across all services, grouped by UTC period.',
      },
      rows: points.toReversed().map(({ at, uptime, samples }) => {
        const label = new Date(at).toISOString().slice(0, labelLength).replace('T', ' ')
        return {
          label: { zh: label, en: label },
          value: uptime === null ? '—' : `${uptime.toFixed(2)}% · ${samples}`,
        }
      }),
    }
  },
})
