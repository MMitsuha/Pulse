import { z } from 'zod'
import { definePlugin, requireValue } from '@pulse/sdk'
import { allows } from '@pulse/types'
export const managementPlugin = definePlugin({
  id: 'plugin-manager',
  name: 'Plugin manager',
  kind: 'infrastructure',
  version: '1.0.0',
  protected: true,
  inject: ['api', 'manager', 'providers'],
  fields: [],
  apply(ctx) {
    const { api, manager, providers } = ctx
    api.route(ctx, 'GET', '/plugins', 'admin', () => manager.list())
    api.route(ctx, 'PUT', '/plugins/:id', 'admin', ({ params, body }) => {
      const command = z
        .object({
          config: z.record(z.string(), z.unknown()).optional(),
          enabled: z.boolean().optional(),
          reload: z.literal(true).optional(),
        })
        .strict()
        .refine((value) => Object.keys(value).length > 0)
        .parse(body)
      return manager.configure(params.id, command)
    })
    function pages(user: import('@pulse/sdk').Principal) {
      return manager
        .list()
        .filter((p) => {
          if (p.state !== 'ACTIVE' || !p.navigation) return false
          const need =
            p.navigation.role === 'admin'
              ? 'admin'
              : p.navigation.role === 'operator'
                ? 'monitors:write'
                : 'read'
          return (
            allows(user.role, need) && (!user.scopes || (need !== 'admin' && user.scopes.includes(need)))
          )
        })
        .map((p) => ({ id: p.id, ...p.navigation! }))
    }
    api.route(ctx, 'GET', '/extensions', 'read', ({ user }) => pages(user!))
    api.route(ctx, 'GET', '/extensions/:path', 'read', async ({ user, params }) => {
      const meta = requireValue(pages(user!).find((e) => e.path === params.path))
      return { ...meta, ...(await manager.page(meta.id)) }
    })
    api.route(ctx, 'GET', '/providers', 'read', ({ user }) => ({
      monitors: [...providers.monitors.values()].map(({ id, name, fields, push }) => ({
        id,
        name,
        fields,
        push,
      })),
      notifiers:
        user!.role === 'admin'
          ? [...providers.notifiers.values()].map(
              ({ id, name, fields, capabilities, networkTarget }) => ({
                networkTarget,
                id,
                name,
                fields,
                capabilities,
              }),
            )
          : [],
    }))
  },
})
