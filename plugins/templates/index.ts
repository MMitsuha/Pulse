import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  notificationLanguageSchema,
  notificationScenarios,
  templateSchema,
  templateVariables,
  type TemplateVars,
  type NotificationTemplate,
} from '@pulse/types'
import { definePlugin, Problem } from '@pulse/sdk'
import { render } from '@pulse/server'
import { example } from './example'
import { groupLabel, placesGroup } from './group'
import { telegramBody } from '../notifier-telegram/message'

const defaults = Object.fromEntries(
  templateVariables.map((key) => [key, '‹' + key + '›']),
) as unknown as TemplateVars
export const templatesPlugin = definePlugin({
  id: 'templates',
  name: 'Notification templates',
  kind: 'service',
  protected: true,
  version: '1.0.0',
  fields: [],
  inject: ['db', 'api', 'bus'],
  apply(ctx) {
    const { db, api, bus } = ctx
    ctx.provide('templates', { render })
    async function save(body: unknown, existing?: string) {
      const template = templateSchema.parse(body)
      render(template, defaults)
      const id = existing ?? randomUUID()
      const params = [template.name, template.title, template.body, template.format, id]
      const count = await db.run(
        existing
          ? 'UPDATE notification_templates SET name=?,title=?,body=?,format=? WHERE id=?'
          : 'INSERT INTO notification_templates(name,title,body,format,id) VALUES(?,?,?,?,?)',
        params,
      )
      if (!count) throw new Problem(404, 'not_found')
      bus.emit('changed', 'notifications', id)
      return { ...template, id }
    }
    api.route(ctx, 'GET', '/templates', 'read', () =>
      db.all<NotificationTemplate>('SELECT * FROM notification_templates ORDER BY name'),
    )
    api.route(ctx, 'POST', '/templates', 'admin', ({ body }) => save(body))
    api.route(ctx, 'PUT', '/templates/:id', 'admin', ({ params, body }) => save(body, params.id))
    api.route(ctx, 'POST', '/templates/preview', 'admin', ({ body }) => {
      const { template, variables, scenario, language, provider } = z
        .object({
          template: templateSchema.nullable(),
          provider: z.literal('telegram').optional(),
          scenario: z.enum(notificationScenarios).optional(),
          language: notificationLanguageSchema.default('en'),
          variables: z.record(z.string(), z.string().max(512)).default({}),
        })
        .parse(body)
      const values = template
        ? { ...(scenario ? example(scenario, language) : defaults), ...variables }
        : example(scenario ?? 'down', language)
      const group = groupLabel(values['monitor.group'], language)
      const message = render(template, { ...values, 'monitor.group': group })
      if (provider !== 'telegram') return message
      const text =
        template && placesGroup(template) ? message.body : telegramBody(message, group, language)
      return { ...message, body: text, format: 'text' }
    })
    api.route(ctx, 'DELETE', '/templates/:id', 'admin', async ({ params }) => {
      await db.tx(async (q) => {
        const policies = await q.all<{ definition: string }>(
          'SELECT definition FROM notification_policies',
        )
        if (policies.some((p) => JSON.parse(p.definition).templateId === params.id))
          throw new Problem(409, 'in_use')
        if (!(await q.run('DELETE FROM notification_templates WHERE id=?', [params.id])))
          throw new Problem(404, 'not_found')
      })
      bus.emit('changed', 'notifications', params.id)
    })
  },
})
