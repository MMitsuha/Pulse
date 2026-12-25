import { z } from 'zod'
import {
  parseFields,
  Problem,
  type Database,
  type Manager,
  type ProviderRegistry,
  type Vault,
} from '@pulse/sdk'
import {
  channelSchema,
  monitorSchema,
  monitorPresetSchema,
  policySchema,
  ruleSchema,
  statusPageSchema,
  templateSchema,
  templateVariables,
  type Maintenance,
  type TemplateVars,
} from '@pulse/types'
import { publicLogo, render, openChannel, validateChannelNetwork } from '@pulse/server'
import { dependencyError } from '../monitors/dependencies'

const id = z.string().uuid()
const plugin = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
})
const agent = z.strictObject({
  id,
  name: z.string().trim().min(1).max(80),
  intervalSec: z.number().int().min(10).max(3600),
  autoSync: z.boolean(),
})
const snapshot = z.strictObject({
  agents: z.array(agent).default([]),
  monitorTemplates: z.array(monitorPresetSchema.extend({ id })).default([]),
  monitors: z.array(
    monitorSchema.omit({ authorized: true, clearSecrets: true }).extend({ id }).strict(),
  ),
  channels: z.array(channelSchema.omit({ clearSecrets: true }).extend({ id }).strict()),
  templates: z.array(templateSchema.extend({ id }).strict()),
  policies: z.array(policySchema.safeExtend({ id }).strict()),
  rules: z.array(ruleSchema.extend({ id }).strict()),
  plugins: z.array(plugin),
  pages: z.array(statusPageSchema.extend({ id }).strict()),
})
export type Snapshot = z.infer<typeof snapshot>

interface Named {
  id: string
  name: string
}
interface Defined extends Named {
  definition: string
}
interface WithConfig {
  id: string
  config: string
}

export async function readSnapshot(db: Database, vault: Vault) {
  return db.tx(async (q) => {
    // Bound the amount read even for a very large instance. Include only configuration columns.
    let remaining = 3_000_000
    async function read<T>(projection: string) {
      const result: T[] = []
      for (;;) {
        const rows = await q.all<T>(projection + ' ORDER BY id LIMIT ? OFFSET ?', [64, result.length])
        remaining -= Buffer.byteLength(JSON.stringify(rows))
        if (remaining < 0) throw new Problem(413, 'backup_too_large')
        result.push(...rows)
        if (rows.length < 64) return result
      }
    }
    const windows = new Map<string, Maintenance[]>()
    for (const row of await read<{
      monitor_id: string
      title: string
      starts_at: number
      ends_at: number
    }>('SELECT monitor_id,title,starts_at,ends_at FROM maintenance_windows')) {
      const group = windows.get(row.monitor_id) ?? []
      group.push({ title: row.title, startsAt: row.starts_at, endsAt: row.ends_at })
      windows.set(row.monitor_id, group)
    }
    const agents = await read<{
      id: string
      name: string
      interval_sec: number
      auto_sync: number
    }>('SELECT id,name,interval_sec,auto_sync FROM agents')
    const monitors = await read<Defined & WithConfig & { provider: string }>(
      'SELECT id,name,provider,config,definition FROM monitors',
    )
    const monitorTemplates = await read<Defined>('SELECT id,name,definition FROM monitor_templates')
    const channels = await read<Named & WithConfig & { provider: string; enabled: number }>(
      'SELECT id,name,provider,config,enabled FROM notification_channels',
    )
    const templates = await read<Named & { title: string; body: string; format: string }>(
      'SELECT id,name,title,body,format FROM notification_templates',
    )
    const policies = await read<Defined>('SELECT id,name,definition FROM notification_policies')
    const rules = await read<Defined & { policy_id: string; enabled: number }>(
      'SELECT id,name,policy_id,enabled,definition FROM alert_rules',
    )
    const plugins = await read<WithConfig & { enabled: number }>(
      'SELECT id,enabled,config FROM plugin_configs',
    )
    const pages = await read<{
      id: string
      slug: string
      title: string
      published: number
      definition: string
    }>('SELECT id,slug,title,published,definition FROM status_pages')
    try {
      return {
        agents: agents.map(({ id, name, interval_sec, auto_sync }) => ({
          id,
          name,
          intervalSec: interval_sec,
          autoSync: !!auto_sync,
        })),
        monitorTemplates: monitorTemplates.map(({ id, name, definition }) => ({
          ...JSON.parse(definition),
          id,
          name,
        })),
        monitors: monitors.map(({ id, name, provider, definition, config }) => ({
          ...JSON.parse(definition),
          id,
          name,
          provider,
          config: vault.open(config, 'monitor:' + id),
          windows: windows.get(id) ?? [],
        })),
        channels: channels.map(({ id, name, provider, enabled, config }) => ({
          id,
          name,
          provider,
          enabled: !!enabled,
          ...openChannel(vault, id, config),
        })),
        templates,
        policies: policies.map(({ id, name, definition }) => ({ ...JSON.parse(definition), id, name })),
        rules: rules.map(({ id, name, definition, enabled, policy_id }) => ({
          ...JSON.parse(definition),
          id,
          name,
          enabled: !!enabled,
          policyId: policy_id,
        })),
        plugins: plugins.map(({ id, enabled, config }) => ({
          id,
          enabled: !!enabled,
          config: vault.open(config, 'plugin:' + id),
        })),
        pages: pages.map(({ id, slug, title, published, definition }) => ({
          ...JSON.parse(definition),
          id,
          slug,
          title,
          published: !!published,
        })),
      }
    } catch {
      throw new Problem(409, 'backup_source_invalid')
    }
  }, 'snapshot')
}

function checkJson(value: unknown, depth = 0) {
  if (depth > 32 || (typeof value === 'number' && !Number.isFinite(value)))
    throw new Problem(400, 'invalid_backup')
  if (!value || typeof value !== 'object') return
  // A short JSON file can still contain hundreds of thousands of empty values.
  // Stop before generating per-item validation errors for an oversized collection.
  if (Array.isArray(value)) {
    if (value.length > 10_000) throw new Problem(413, 'backup_too_large')
    for (const item of value) checkJson(item, depth + 1)
    return
  }
  const entries = Object.entries(value)
  if (entries.length > 10_000) throw new Problem(413, 'backup_too_large')
  for (const [key, item] of entries) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype')
      throw new Problem(400, 'invalid_backup')
    checkJson(item, depth + 1)
  }
}

function ids(rows: { id: string }[]) {
  const result = new Set(rows.map((row) => row.id))
  if (result.size !== rows.length) throw new Problem(400, 'invalid_backup')
  return result
}

function checkReferences(data: Snapshot) {
  const agents = ids(data.agents),
    monitors = ids(data.monitors),
    channels = ids(data.channels),
    templates = ids(data.templates),
    policies = ids(data.policies)
  if (new Set(data.agents.map((a) => a.name)).size !== data.agents.length)
    throw new Problem(400, 'invalid_backup')
  ids(data.rules)
  ids(data.plugins)
  ids(data.monitorTemplates)
  if (new Set(data.monitorTemplates.map((t) => t.name)).size !== data.monitorTemplates.length)
    throw new Problem(400, 'invalid_backup')
  ids(data.pages)
  if (new Set(data.pages.map((p) => p.slug)).size !== data.pages.length)
    throw new Problem(400, 'invalid_backup')
  const invalid = new Problem(400, 'backup_reference_invalid')
  if (dependencyError(new Map(data.monitors.map((m) => [m.id, m.dependsOn ?? []])))) throw invalid
  for (const p of data.policies) {
    const targets = [...p.channelIds, ...p.escalations.flatMap((step) => step.channelIds)]
    if (
      targets.some((id) => !channels.has(id)) ||
      (p.fallbackId && (!channels.has(p.fallbackId) || targets.includes(p.fallbackId))) ||
      (p.templateId && !templates.has(p.templateId))
    )
      throw invalid
  }
  for (const rule of data.rules) {
    if (!policies.has(rule.policyId) || rule.monitorIds.some((id) => !monitors.has(id))) throw invalid
  }
  for (const monitor of data.monitors) {
    if (monitor.policyId && !policies.has(monitor.policyId)) throw invalid
    if (
      monitor.provider === 'agent' &&
      (typeof monitor.config.agentId !== 'string' || !agents.has(monitor.config.agentId))
    )
      throw invalid
  }
  for (const page of data.pages) if (page.services.some((s) => !monitors.has(s.monitorId))) throw invalid
}

// Validate only against code already installed by the operator. Never resolve code from an archive.
export function validateSnapshot(
  input: unknown,
  manager: Manager,
  providers?: ProviderRegistry,
): Snapshot {
  checkJson(input)
  const parsed = snapshot.safeParse(input)
  if (!parsed.success) throw new Problem(400, 'invalid_backup')
  const data = parsed.data
  checkReferences(data)
  const trusted = new Map(
    manager
      .list()
      .filter((plugin) => !plugin.protected)
      .map((plugin) => [plugin.id, plugin]),
  )
  const unavailable = new Problem(409, 'backup_plugin_unavailable')
  try {
    for (const plugin of data.plugins) {
      const entry = trusted.get(plugin.id)
      if (!entry) throw unavailable
      plugin.config = parseFields(entry.fields, plugin.config)
    }
    if (providers) {
      for (const monitor of data.monitors) {
        const provider = providers.monitors.get(monitor.provider)
        if (!provider) throw unavailable
        if (
          (monitor.allowPrivate || monitor.allowReserved) &&
          (provider.push || !provider.fields.some((f) => f.target))
        )
          throw unavailable
        monitor.config = provider.validate(monitor.config)
      }
      for (const channel of data.channels) {
        const provider = providers.notifiers.get(channel.provider)
        if (!provider) throw unavailable
        channel.config = provider.validate(channel.config)
        validateChannelNetwork(provider, channel.config, channel.network)
      }
    }
    for (const page of data.pages) page.logo = publicLogo(page.logo)
    const vars = Object.fromEntries(
      templateVariables.map((key) => [key, key]),
    ) as unknown as TemplateVars
    for (const template of data.templates) render(template, vars)
  } catch (error) {
    if (error === unavailable) throw error
    throw new Problem(400, 'invalid_backup')
  }
  return data
}
