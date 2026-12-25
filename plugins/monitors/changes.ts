import { loadAll, dump, JSON_SCHEMA } from 'js-yaml'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'cordis'
import { audit, digest } from '@pulse/server'
import { Problem, publicConfig, requireValue, type Query, type Principal } from '@pulse/sdk'
import { monitorSchema, type MonitorSaved, type Config } from '@pulse/types'
import { lockDependencies } from './dependencies'
import { getWindows, settings, unlock, type MonitorRow } from './records'

const tags = z.array(z.string().trim().min(1).max(48)).max(30)
const patchSchema = monitorSchema.pick({
  group: true,
  intervalSec: true,
  retries: true,
  timeoutMs: true,
  failureThreshold: true,
  responseThresholdMs: true,
  policyId: true,
  severity: true,
  dependsOn: true,
  flap: true,
})
// A patch must not apply the monitor form's defaults to omitted fields.
const patch = z
  .strictObject({
    ...Object.fromEntries(Object.keys(patchSchema.shape).map((k) => [k, z.unknown().optional()])),
    addTags: tags.optional(),
    removeTags: tags.optional(),
  })
  .refine((v) => Object.keys(v).length > 0)
const form = z
  .strictObject({
    ids: z.array(z.string().uuid()).min(1).max(300).optional(),
    patch: patch.optional(),
    yaml: z
      .string()
      .min(1)
      .max(1024 * 1024)
      .optional(),
    revision: z
      .string()
      .regex(/^[a-f0-9]{7,64}$/i)
      .optional(),
    authorized: z.boolean().optional(),
    fingerprint: z.string().length(64).optional(),
  })
  .refine((b) => (b.yaml ? !b.ids && !b.patch : !!b.ids && !!b.patch))
const document = z.strictObject({
  apiVersion: z.literal('pulse/v1'),
  kind: z.literal('Monitor'),
  metadata: z.strictObject({
    name: z.string().trim().min(1).max(120),
    key: z.string().trim().min(1).max(128).optional(),
    group: z.string().optional(),
    id: z.string().uuid().optional(),
  }),
  spec: z.record(z.string(), z.unknown()),
})
type Doc = z.infer<typeof document>
function parse(input: string) {
  try {
    const docs = loadAll(input, null, { schema: JSON_SCHEMA, maxDepth: 30 }).flat()
    if (!docs.length || docs.length > 300) throw Error()
    const seen = new Set<object>()
    const check = (v: unknown) => {
      if (!v || typeof v !== 'object') return
      if (seen.has(v) || seen.size > 25000) throw Error()
      seen.add(v)
      for (const [k, child] of Object.entries(v)) {
        if (['__proto__', 'prototype', 'constructor', '<<'].includes(k)) throw Error()
        check(child)
      }
    }
    check(docs)
    return docs.map((d) => document.parse(d))
  } catch {
    throw new Problem(400, 'invalid_manifest')
  }
}
export type Save = (
  user: Principal,
  body: unknown,
  id?: string,
  within?: Query,
) => Promise<MonitorSaved & { resetJob?: boolean }>
export function changeRoutes(ctx: Context, save: Save) {
  const { db, api, bus, providers, vault } = ctx
  const get = async (q: Query, id: string) =>
    requireValue(
      await q.one<MonitorRow>(
        'SELECT * FROM monitors WHERE id=?' + (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
        [id],
      ),
    )
  function view(row: MonitorRow) {
    const plugin = requireValue(providers.monitors.get(row.provider), 'provider_unavailable')
    return {
      name: row.name,
      provider: row.provider,
      ...settings(row),
      config: publicConfig(plugin.fields, requireValue(unlock(row, vault), 'invalid_monitor_config')),
    }
  }
  api.route(ctx, 'GET', '/monitors/export', 'monitors:write', () =>
    db.tx(async (q) => {
      const windows = await getWindows(q)
      const rows = await q.all<MonitorRow & { manifest_key?: string }>(
        'SELECT m.*,b.name AS manifest_key FROM monitors m LEFT JOIN monitor_manifests b ON m.id=b.monitor_id ORDER BY m.name,m.id',
      )
      return {
        yaml: rows
          .map((row) => {
            const { name, group, provider, ...spec } = view(row)
            return dump(
              {
                apiVersion: 'pulse/v1',
                kind: 'Monitor',
                metadata: { name, id: row.id, key: row.manifest_key ?? row.id, group },
                spec: { type: provider, ...spec, windows: windows.get(row.id) ?? [] },
              },
              { schema: JSON_SCHEMA, noRefs: true },
            )
          })
          .join('---\n'),
      }
    }, 'snapshot'),
  )
  for (const apply of [false, true]) {
    api.route(
      ctx,
      'POST',
      apply ? '/monitors/apply' : '/monitors/plan',
      'monitors:write',
      async ({ user, body }) => {
        const input = form.parse(body)
        if (apply && (!input.authorized || !input.fingerprint))
          throw new Problem(400, 'confirmation_required')
        const docs: Doc[] = input.yaml ? parse(input.yaml) : []
        const changes: { id?: string; name: string; action: string; fields: Record<string, unknown> }[] =
          []
        const version: unknown[] = []
        const saved: { id: string; resetJob?: boolean; pushKey?: string }[] = []
        const preview = new Error('preview')
        let fingerprint = ''
        try {
          await db.tx(async (q) => {
            await lockDependencies(q, db.dialect)
            const seen = new Set<string>()
            const items: { id?: string; doc?: Doc; key?: string }[] = input.ids
              ? [...new Set(input.ids)].sort().map((id) => ({ id }))
              : []
            for (const doc of docs) {
              const key = doc.metadata.key ?? doc.metadata.name
              const binding = await q.one<{ monitor_id: string }>(
                'SELECT monitor_id FROM monitor_manifests WHERE name=?',
                [key],
              )
              if (
                seen.has(key) ||
                (binding && doc.metadata.id && doc.metadata.id !== binding.monitor_id)
              )
                throw new Problem(409, 'manifest_conflict')
              seen.add(key)
              const id = doc.metadata.id ?? binding?.monitor_id
              if (id) {
                const other = await q.one<{ name: string }>(
                  'SELECT name FROM monitor_manifests WHERE monitor_id=?',
                  [id],
                )
                if (other && other.name !== key) throw new Problem(409, 'manifest_conflict')
              }
              items.push({ id, doc, key })
            }
            seen.clear()
            for (const { doc, id, key } of items) {
              if (id && seen.has(id)) throw new Problem(400, 'invalid_manifest')
              if (id) seen.add(id)
              const row = id ? await get(q, id) : undefined
              const before = row
                ? { ...view(row), windows: (await getWindows(q, row.id)).get(row.id) ?? [] }
                : undefined
              version.push(row ? [id, row.definition, row.config, row.name, before?.windows] : null)
              let data: Config
              if (doc) {
                const { type, target, interval, timeout, labels, ...spec } = doc.spec
                const provider = z.string().parse(type ?? spec.provider ?? before?.provider)
                const fields = requireValue(
                  providers.monitors.get(provider),
                  'provider_unavailable',
                ).fields
                const config = {
                  ...before?.config,
                  ...(spec.config === undefined
                    ? {}
                    : z.record(z.string(), z.unknown()).parse(spec.config)),
                }
                if (target !== undefined) {
                  const field = fields.find((f) => f.target)
                  if (!field) throw new Problem(400, 'invalid_manifest')
                  config[field.key] = target
                }
                const resolvedTimeout =
                  typeof timeout === 'number' && timeout > 0 && timeout <= 60
                    ? Math.round(timeout * 1000)
                    : timeout
                data = {
                  ...before,
                  ...spec,
                  config,
                  provider,
                  name: doc.metadata.name,
                  group: doc.metadata.group ?? spec.group ?? before?.group,
                  intervalSec: interval ?? spec.intervalSec ?? before?.intervalSec,
                  timeoutMs: resolvedTimeout ?? spec.timeoutMs ?? before?.timeoutMs,
                  tags: labels ?? spec.tags ?? before?.tags,
                }
              } else {
                const { addTags = [], removeTags = [], ...rest } = input.patch!
                data = {
                  ...before,
                  ...rest,
                  tags: [
                    ...new Set([...before!.tags.filter((t) => !removeTags.includes(t)), ...addTags]),
                  ],
                }
              }
              const validated = monitorSchema.strict().parse({ ...data, authorized: true })
              const res = await save(user!, validated, id, q)
              const latest = await get(q, res.id)
              const after = { ...view(latest), windows: (await getWindows(q, res.id)).get(res.id) ?? [] }
              const fields: Record<string, unknown> = {}
              for (const [key, value] of Object.entries(after)) {
                const prev = before?.[key as keyof typeof before]
                if (key === 'config') {
                  if (!row || !isDeepStrictEqual(unlock(row, vault), unlock(latest, vault)))
                    fields.config = 'changed'
                } else if (!isDeepStrictEqual(prev, value)) fields[key] = [prev ?? null, value]
              }
              const action = !id ? 'create' : Object.keys(fields).length ? 'update' : 'unchanged'
              changes.push({ id, name: latest.name, action, fields })
              if (key)
                await q.run(
                  'INSERT INTO monitor_manifests(name,monitor_id,revision,applied_at) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET revision=excluded.revision,applied_at=excluded.applied_at',
                  [key, res.id, input.revision ?? null, Date.now()],
                )
              if (action !== 'unchanged') {
                saved.push(res)
                if (apply)
                  await audit(
                    q,
                    user!.username,
                    (doc ? 'monitor.sync' : 'monitor.edit') +
                      (input.revision ? '@' + input.revision : ''),
                    res.id,
                  )
              }
            }
            fingerprint = digest(
              JSON.stringify([user!.id, input.ids, input.patch, input.yaml, input.revision, version]),
            )
            if (!apply) throw preview
            if (input.fingerprint !== fingerprint) throw new Problem(409, 'preview_stale')
          })
        } catch (e) {
          if (e !== preview) throw e
        }
        if (apply) {
          for (const m of saved) if (m.resetJob) bus.emit('cancel', m.id)
          bus.emit('results')
          bus.emit('changed', 'monitors')
          bus.emit('changed', 'incidents')
        }
        return {
          fingerprint,
          changes,
          affected: saved.length,
          ...(apply
            ? { created: saved.filter((m) => m.pushKey).map(({ id, pushKey }) => ({ id, pushKey })) }
            : {}),
        }
      },
    )
  }
}
