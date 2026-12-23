import { definePlugin, worker } from '@pulse/sdk'
export const retentionPlugin = definePlugin({
  id: 'retention',
  name: 'Data retention',
  kind: 'service',
  version: '1.0.0',
  inject: ['metrics', 'log'],
  fields: [
    {
      key: 'retentionDays',
      type: 'number',
      integer: true,
      min: 1,
      max: 730,
      default: 30,
      label: { zh: '原始记录保留天数', en: 'Raw retention (days)' },
    },
  ],
  apply(ctx, config) {
    const { metrics } = ctx
    worker(ctx, 3600000, async () => metrics.purge(Date.now(), Number(config.retentionDays)))
  },
})
