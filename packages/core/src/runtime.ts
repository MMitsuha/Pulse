import { Context, type Fiber } from 'cordis'
import {
  Problem,
  mergeSecrets,
  parseFields,
  publicConfig,
  requireValue,
  type Logger,
  type Manager,
  type PulsePlugin,
} from '@pulse/sdk'
import type { Config, PluginInfo } from '@pulse/types'
import { PulseBus } from './bus'

interface Entry {
  plugin: PulsePlugin
  enabled: boolean
  config: Config
  fiber?: Fiber
  logs: PluginInfo['logs']
}
function note(entry: Entry, message: string) {
  entry.logs.unshift({ at: Date.now(), message })
  entry.logs.length = Math.min(40, entry.logs.length)
}

export function createRuntime(log: Logger) {
  const ctx = new Context()
  const entries = new Map<string, Entry>()
  ctx.provide('log', log)
  new PulseBus(ctx, log)
  let closing = false
  const cleanupErrors: unknown[] = []
  let updating = Promise.resolve()
  const components = ctx[Context.components]
  components.on('error', (fiber, error) => {
    if (closing) cleanupErrors.push(error)
    log('error', 'plugin.failed', { plugin: fiber.name, error })
    const entry = entries.get(fiber.name)
    if (entry) note(entry, 'Execution error')
  })
  components.on('status', (fiber) => {
    const entry = entries.get(fiber.name)
    if (entry) note(entry, String(fiber.state))
  })

  function describe({ plugin, config, enabled, fiber, logs }: Entry): PluginInfo {
    return {
      id: plugin.id,
      kind: plugin.kind,
      version: plugin.version,
      name: plugin.name,
      inject: plugin.inject,
      protected: !!plugin.protected,
      enabled,
      fields: plugin.fields,
      config: publicConfig(plugin.fields, config),
      state: enabled ? (fiber?.state ?? 'FAILED') : 'DISABLED',
      logs: [...logs],
      navigation: plugin.navigation,
    }
  }
  const list = () => [...entries.values()].map(describe)
  async function start(entry: Entry) {
    if (!entry.enabled) return
    const { plugin, config } = entry
    const fiber = ctx.use(
      { name: plugin.id, inject: plugin.inject, apply: plugin.apply },
      structuredClone(config),
    )
    entry.fiber = fiber
    const state = await fiber.settle()
    if (state.state === 'FAILED') throw state.reason
    if (plugin.protected && !fiber.isReady) throw new Error('missing_dependency:' + plugin.id)
  }
  async function unload(entry: Entry) {
    await entry.fiber?.dispose()
    entry.fiber = undefined
  }
  async function install(plugin: PulsePlugin, options: { disabled?: boolean } = {}) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(plugin.id) || entries.has(plugin.id))
      throw new Error('invalid_or_duplicate_plugin')
    if (
      plugin.navigation &&
      (!plugin.page ||
        !/^[a-z][a-z0-9-]{0,63}$/.test(plugin.navigation.path) ||
        list().some((p) => p.navigation?.path === plugin.navigation?.path))
    )
      throw new Error('invalid_extension_page')
    const entry: Entry = { plugin, enabled: !options.disabled, config: {}, logs: [] }
    entries.set(plugin.id, entry)
    try {
      const db = ctx.get('db'),
        vault = ctx.get('vault')
      const saved =
        !plugin.protected && db && vault
          ? await db.one<{ enabled: number; config: string }>(
              'SELECT enabled,config FROM plugin_configs WHERE id=?',
              [plugin.id],
            )
          : undefined
      entry.enabled = saved ? !!saved.enabled : entry.enabled
      if (entry.enabled || saved)
        entry.config = parseFields(
          plugin.fields,
          saved ? vault!.open(saved.config, 'plugin:' + plugin.id) : {},
        )
      await start(entry)
    } catch (error) {
      note(entry, 'Activation failed')
      log('error', 'plugin.activation_failed', { plugin: plugin.id, error })
      if (plugin.protected) throw error
    }
  }
  async function change(id: string, command: Parameters<Manager['configure']>[1]) {
    if (closing) throw new Problem(503, 'shutting_down')
    const entry = requireValue(entries.get(id))
    const { plugin, enabled, config } = entry
    if (plugin.protected) throw new Problem(409, 'protected_plugin')
    // Operators must be able to stop a failed plugin even if a schema change
    // prevents loading its saved settings. Preserve that ciphertext for repair.
    const disableOnly = command.enabled === false && !command.config
    const hadInstance = !!entry.fiber
    const next = disableOnly
      ? config
      : parseFields(
          plugin.fields,
          command.config ? mergeSecrets(plugin.fields, command.config, config) : config,
        )
    try {
      await unload(entry)
      entry.config = next
      entry.enabled = command.enabled ?? enabled
      await start(entry)
      const db = ctx.get('db'),
        vault = ctx.get('vault')
      if (db && vault)
        await db.run(
          `INSERT INTO plugin_configs(id,enabled,config) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled${disableOnly ? '' : ', config=excluded.config'}`,
          [id, +entry.enabled, vault.seal(next, 'plugin:' + id)],
        )
    } catch (error) {
      log('warn', 'plugin.rollback', { plugin: id, error })
      await unload(entry)
      Object.assign(entry, { enabled, config })
      if (hadInstance) await start(entry).catch(() => note(entry, 'Rollback failed'))
      throw new Problem(409, 'plugin_change_failed')
    }
    ctx.get('bus')?.emit('changed', 'plugins', id)
    return describe(entry)
  }
  const configure: Manager['configure'] = (id, cmd) => {
    const result = updating.then(() => change(id, cmd))
    updating = result.then(
      () => {},
      () => {},
    )
    return result
  }
  const page: Manager['page'] = async (id) => {
    const { fiber, plugin, config } = requireValue(entries.get(id))
    if (!fiber?.isReady || !plugin.page || !plugin.navigation) throw new Problem(404, 'not_found')
    const render = plugin.page
    return fiber.task(() => render(fiber.ctx, structuredClone(config)))
  }
  ctx.provide('manager', { list, configure, page })
  async function stop() {
    closing = true
    await updating
    // Keep root error listeners alive until all plugin effects have actually drained.
    await Promise.all([...entries.values()].reverse().map((entry) => entry.fiber?.dispose()))
    await ctx.fiber.dispose()
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'plugin cleanup failed')
  }
  return { ctx, install, stop, list, configure }
}
export type Runtime = ReturnType<typeof createRuntime>
