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
    const history = await ctx.metrics.history(config.range as Period)
    return {
      description: {
        zh: '按 UTC 时间段汇总所有服务的实际检测。',
        en: 'Checks across all services, grouped by UTC period.',
      },
      rows: history.points
        .slice()
        .reverse()
        .map((point) => {
          const value = new Date(point.at)
            .toISOString()
            .slice(0, config.range === '24h' ? 13 : 10)
            .replace('T', ' ')
          return {
            label: { zh: value, en: value },
            value: point.uptime === null ? '—' : point.uptime.toFixed(2) + '% · ' + point.samples,
          }
        }),
    }
  },
})
