import { definePlugin } from '@pulse/sdk'
export const webPlugin = (directory: string) =>
  definePlugin({
    id: 'web',
    name: 'Web console',
    version: '1.0.0',
    kind: 'web',
    protected: true,
    inject: ['api'],
    fields: [],
    apply(ctx) {
      ctx.api.serve(ctx, directory)
    },
  })
