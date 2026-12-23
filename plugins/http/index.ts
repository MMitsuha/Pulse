import { definePlugin } from '@pulse/sdk'
import { createHttp } from '@pulse/server'
export const httpPlugin = (origin?: string) =>
  definePlugin({
    id: 'http',
    name: 'HTTP & WebSocket',
    version: '1.0.0',
    kind: 'infrastructure',
    inject: ['auth', 'db', 'log', 'bus'],
    protected: true,
    fields: [],
    apply(ctx) {
      ctx.provide('api', createHttp(ctx, origin))
    },
  })
