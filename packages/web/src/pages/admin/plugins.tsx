import { useState } from 'react'
import { LockKeyhole, Play, Power, Puzzle, RotateCw, ScrollText, SlidersHorizontal } from 'lucide-react'
import type { Config, PluginInfo } from '@pulse/types'
import {
  Empty,
  Failure,
  FormActions,
  Heading,
  IconButton,
  Loading,
  Modal,
} from '../../components/common'
import { fieldDefaults, fieldValues, SchemaForm } from '../../components/schema-form'
import { Button } from '../../components/ui/button'
import { invalidate, request, useData, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { SearchBox } from '../../components/ui/input'
import { Refresh, Success, useSubmission } from './common'
import { PluginDetails, RuntimeState, usePluginLabels } from './plugin-info'

type Operation = 'enable' | 'disable' | 'reload' | 'configure'
type Selection = { id: string; operation: Operation | 'logs' }

function ChangePlugin({
  plugin,
  operation,
  close,
  done,
}: {
  plugin: PluginInfo
  operation: Operation
  close: () => void
  done: (plugin: PluginInfo) => void
}) {
  const { t } = useI18n()
  const { name } = usePluginLabels()
  const action = useSubmission(close)
  const editable = operation === 'configure' || operation === 'enable'
  const [values, setValues] = useState<Config>(() =>
    fieldDefaults(
      plugin.fields.filter((field) => !field.secret && field.type !== 'secret'),
      plugin.config,
    ),
  )
  // The manager redacts secrets and merges omitted values. Let it validate new required secrets.
  const fields = plugin.fields.map((field) =>
    field.secret || field.type === 'secret'
      ? {
          ...field,
          required: false,
          placeholder: t('留空保留现有值', 'Leave blank to keep an existing value'),
        }
      : field,
  )
  const label = {
    configure: t('保存配置', 'Save configuration'),
    enable: t('启用插件', 'Enable plugin'),
    disable: t('停用插件', 'Disable plugin'),
    reload: t('重载插件', 'Reload plugin'),
  }[operation]
  const message = {
    configure: plugin.enabled
      ? t(
          '保存时将重新加载此插件，相关服务可能短暂中断。',
          'Saving reloads this plugin and may briefly interrupt dependent services.',
        )
      : t(
          '配置将保存到下一次启用时使用。',
          'Your changes will apply the next time the plugin is enabled.',
        ),
    enable: t(
      '启用后，插件将在所需依赖可用时运行。',
      'The plugin will run once its required services are available.',
    ),
    disable: t(
      '此插件将停止运行，依赖它的服务可能暂停。已保存的配置会保留。',
      'This plugin will stop. Dependent services may pause. Saved settings will be kept.',
    ),
    reload: t(
      '使用当前配置停止并重新启动此插件。相关服务可能短暂中断。',
      'Stop and restart this plugin with its current configuration. Dependent services may be briefly interrupted.',
    ),
  }[operation]
  return (
    <Modal
      title={operation === 'configure' ? t('插件配置', 'Plugin configuration') : label}
      onClose={action.dismiss}
      wide={editable && fields.length > 1}
    >
      <form
        className="stack"
        onSubmit={action.submit(async () => {
          const command =
            operation === 'reload'
              ? { reload: true }
              : operation === 'disable'
                ? { enabled: false }
                : {
                    ...(operation === 'enable' && { enabled: true }),
                    ...(fields.length > 0 && { config: fieldValues(plugin.fields, values) }),
                  }
          const saved = await request<PluginInfo>('/plugins/' + plugin.id, 'PUT', command)
          await invalidate('/plugins', '/providers', '/extensions', '/system', '/audit')
          done(saved)
        })}
      >
        <div className="spread rounded-lg border bg-sidebar p-3">
          <div className="min-w-0">
            <p className="font-medium [overflow-wrap:anywhere]">{name(plugin)}</p>
            <code className="text-xs text-muted-foreground">
              {plugin.id} · v{plugin.version}
            </code>
          </div>
          <RuntimeState plugin={plugin} />
        </div>
        <p className="subtle">{message}</p>
        {editable && fields.length > 0 && (
          <fieldset className="min-w-0" disabled={action.pending}>
            <SchemaForm fields={fields} values={values} set={setValues} />
          </fieldset>
        )}
        <Failure error={action.error} />
        <FormActions
          onClose={action.dismiss}
          pending={action.pending}
          label={label}
          danger={operation === 'disable'}
        />
      </form>
    </Modal>
  )
}

function PluginRow({ plugin, open }: { plugin: PluginInfo; open: (selection: Selection) => void }) {
  const { t } = useI18n()
  const { name, kinds } = usePluginLabels()
  const title = name(plugin)
  const titleId = 'plugin-name-' + plugin.id
  const select = (operation: Selection['operation']) => open({ id: plugin.id, operation })
  return (
    <li
      aria-labelledby={titleId}
      className="grid min-w-0 grid-cols-1 items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto] md:gap-y-1.5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]"
    >
      <div className="min-w-0">
        <div className="row flex-wrap">
          <h2 id={titleId} className="font-semibold [overflow-wrap:anywhere]">
            {title}
          </h2>
          <RuntimeState plugin={plugin} />
        </div>
        <div className="subtle mt-1 flex flex-wrap gap-x-2 text-xs">
          <span>{t(...kinds[plugin.kind])}</span>
          <code>{plugin.id}</code>
          <span>v{plugin.version}</span>
        </div>
      </div>
      <div className="subtle min-w-0 text-xs [overflow-wrap:anywhere] md:col-start-1 md:row-start-2 xl:col-start-2 xl:row-start-1">
        {plugin.inject.length ? (
          <>
            <span className="mr-2 font-medium">{t('依赖', 'Requires')}</span>
            <code>{plugin.inject.join(', ')}</code>
          </>
        ) : (
          t('无依赖', 'No dependencies')
        )}
      </div>
      <div className="row min-w-0 flex-wrap gap-1.5 md:col-start-2 md:row-span-2 md:row-start-1 md:justify-end xl:col-start-3 xl:row-span-1 xl:min-w-64">
        {plugin.protected && (
          <span className="row mr-1 gap-1.5 text-xs text-muted-foreground">
            <LockKeyhole size={14} />
            {t('受保护', 'Protected')}
          </span>
        )}
        <Button variant="ghost" size="sm" aria-describedby={titleId} onClick={() => select('logs')}>
          <ScrollText />
          {t('日志', 'Logs')}
        </Button>
        {!plugin.protected && (
          <>
            {plugin.fields.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                aria-describedby={titleId}
                onClick={() => select('configure')}
              >
                <SlidersHorizontal />
                {t('配置', 'Configure')}
              </Button>
            )}
            {plugin.enabled && (
              <IconButton
                label={t('重载插件', 'Reload plugin') + ' · ' + title}
                onClick={() => select('reload')}
              >
                <RotateCw />
              </IconButton>
            )}
            <Button
              variant="outline"
              size="sm"
              aria-describedby={titleId}
              onClick={() => select(plugin.enabled ? 'disable' : 'enable')}
            >
              {plugin.enabled ? <Power /> : <Play />}
              {plugin.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}
            </Button>
          </>
        )}
      </div>
    </li>
  )
}

function Catalog() {
  const { t } = useI18n()
  const { name, kinds, state } = usePluginLabels()
  const query = useData<PluginInfo[]>('/plugins', true, 30000)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [selection, setSelection] = useState<Selection>()
  const [saved, setSaved] = useState<PluginInfo>()
  const plugins = query.data ?? []
  const selected = plugins.find((plugin) => plugin.id === selection?.id)
  const needle = search.trim().toLowerCase()
  const matches = plugins.filter((plugin) => {
    if (kind && plugin.kind !== kind) return false
    if (status === 'configurable' && (plugin.protected || !plugin.fields.length)) return false
    if (status === 'inactive' && (!plugin.enabled || plugin.state === 'ACTIVE')) return false
    if (status === 'protected' && !plugin.protected) return false
    if ((status === 'ACTIVE' || status === 'DISABLED') && plugin.state !== status) return false
    return [plugin.id, plugin.name, name(plugin), ...plugin.inject]
      .join(' ')
      .toLowerCase()
      .includes(needle)
  })
  const priority = (plugin: PluginInfo) =>
    plugin.enabled && plugin.state !== 'ACTIVE' ? 0 : plugin.protected ? 3 : plugin.fields.length ? 1 : 2
  matches.sort((a, b) => priority(a) - priority(b))
  const close = () => setSelection(undefined)
  return (
    <>
      <Heading title={t('插件管理', 'Plugins')}>
        <Refresh busy={query.isFetching} onClick={() => void query.refetch()} />
      </Heading>
      {saved && (
        <Success>
          {name(saved)}
          {t(' 已更新', ' updated')} · {state(saved.state)}
        </Success>
      )}
      <Failure error={query.error} />
      {!query.data ? (
        !query.error && <Loading />
      ) : (
        <section className="panel min-w-0">
          <div className="stack border-b bg-sidebar/50 p-4 sm:p-5">
            <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
              <SearchBox
                className="col-span-2 sm:col-span-1"
                label={t('搜索插件名称、ID 或依赖', 'Search names, IDs or dependencies')}
                placeholder={t('搜索插件名称、ID 或依赖', 'Name, ID or dependency')}
                value={search}
                set={setSearch}
              />
              <select
                className="control"
                aria-label={t('插件类型', 'Plugin type')}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="">{t('全部类型', 'All types')}</option>
                {Object.entries(kinds).map(([id, label]) => (
                  <option key={id} value={id}>
                    {t(...label)}
                  </option>
                ))}
              </select>
              <select
                className="control"
                aria-label={t('筛选插件', 'Filter plugins')}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">{t('全部插件', 'All plugins')}</option>
                <option value="ACTIVE">{state('ACTIVE')}</option>
                <option value="DISABLED">{state('DISABLED')}</option>
                <option value="inactive">{t('需要关注', 'Needs attention')}</option>
                <option value="configurable">{t('可配置', 'Configurable')}</option>
                <option value="protected">{t('受保护', 'Protected')}</option>
              </select>
            </div>
            <p className="subtle" role="status">
              {t(
                '显示 ' + matches.length + ' / ' + plugins.length + ' 个插件',
                'Showing ' + matches.length + ' of ' + plugins.length + ' plugins',
              )}{' '}
              · {plugins.filter((p) => p.state === 'ACTIVE').length} {t('个运行中', 'active')}
            </p>
          </div>
          {matches.length ? (
            <ul className="divide-y">
              {matches.map((plugin) => (
                <PluginRow
                  key={plugin.id}
                  plugin={plugin}
                  open={(value) => {
                    setSaved(undefined)
                    setSelection(value)
                  }}
                />
              ))}
            </ul>
          ) : (
            <Empty icon={<Puzzle />} title={t('没有匹配的插件', 'No matching plugins')}>
              {(search || kind || status) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch('')
                    setKind('')
                    setStatus('')
                  }}
                >
                  {t('清除筛选', 'Clear filters')}
                </Button>
              )}
            </Empty>
          )}
        </section>
      )}
      {selection &&
        selected &&
        (selection.operation === 'logs' ? (
          <Modal title={name(selected)} onClose={close}>
            <PluginDetails plugin={selected} />
          </Modal>
        ) : (
          <ChangePlugin
            plugin={selected}
            operation={selection.operation}
            close={close}
            done={(plugin) => {
              setSaved(plugin)
              close()
            }}
          />
        ))}
    </>
  )
}

export function Plugins() {
  const user = useUser()
  const { t } = useI18n()
  if (user?.role !== 'admin')
    return (
      <Empty
        icon={<LockKeyhole />}
        title={t('无管理权限', 'Access restricted')}
        description={t('仅管理员可查看和管理插件。', 'Only administrators can view and manage plugins.')}
      />
    )
  return <Catalog />
}
