import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { z } from 'zod'
import { Problem, publicConfig, requireValue } from '@pulse/sdk'
import { monitorPresetSchema } from '@pulse/types'
import { settings, unlock, type MonitorRow } from './records'

const create = z.strictObject({ monitorId: z.string().uuid(), name: z.string().trim().min(1).max(120) })

export function monitorTemplateRoutes(ctx: Context) {
  const { api, db, providers, vault } = ctx
  api.route(ctx, 'GET', '/monitor-templates', 'monitors:write', async () => {
    const rows = await db.all<{ id: string; name: string; definition: string }>(
      'SELECT id,name,definition FROM monitor_templates ORDER BY name,id',
    )
    return rows.map(({ id, name, definition }) => ({ id, name, ...JSON.parse(definition) }))
  })
  api.route(ctx, 'POST', '/monitor-templates', 'monitors:write', async ({ body }) => {
    const { monitorId, name } = create.parse(body)
    const source = requireValue(
      await db.one<MonitorRow>('SELECT * FROM monitors WHERE id=?', [monitorId]),
    )
    const provider = requireValue(providers.monitors.get(source.provider), 'provider_unavailable')
    const config = publicConfig(
      provider.fields,
      requireValue(unlock(source, vault), 'invalid_monitor_config'),
    )
    const preset = monitorPresetSchema.parse({
      ...settings(source),
      provider: source.provider,
      name,
      config,
    })
    const id = randomUUID()
    const saved = await db.run(
      'INSERT INTO monitor_templates(id,name,definition) VALUES(?,?,?) ON CONFLICT(name) DO NOTHING',
      [id, name, JSON.stringify(preset)],
    )
    if (!saved) throw new Problem(409, 'template_name_taken')
    return { id }
  })
  api.route(ctx, 'DELETE', '/monitor-templates/:id', 'monitors:write', async ({ params }) => {
    if (!(await db.run('DELETE FROM monitor_templates WHERE id=?', [params.id])))
      throw new Problem(404, 'not_found')
  })
}
