import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Activity, Search, LayoutGrid, List, Folder, MonitorCheck } from 'lucide-react'
import { states, type Monitor } from '@pulse/types'
import { canKeepData, useData, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { number, cn } from '../../lib/utils'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { Failure, Heading, Loading, Empty, CheckBox } from '../../components/common'
import { State, Strip, statusInfo } from '../../components/monitor-status'
import { MonitorActions, BulkActions } from './actions'
import { AddMonitor, MonitorEditor } from './editor'

function Tags({ monitor: m }: { monitor: Monitor }) {
  return (
    <div className="row mt-1 flex-wrap gap-1.5 text-xs text-muted-foreground">
      <span className="uppercase">{m.provider}</span>
      {m.group && <span className="truncate">· {m.group}</span>}
      {m.tags.map((tag) => (
        <span key={tag} className="chip truncate">
          {tag}
        </span>
      ))}
    </div>
  )
}
export function MonitorLink({ monitor: m }: { monitor: Monitor }) {
  return (
    <Link
      className="block min-w-0 truncate font-medium underline-offset-4 hover:text-[var(--chart)] hover:underline"
      to={'/monitors/' + m.id}
    >
      {m.name}
    </Link>
  )
}
export function Monitors() {
  const { t, lang, time } = useI18n()
  const admin = useUser().role !== 'viewer'
  const { data, error } = useData<Monitor[]>('/monitors', true, 30000)
  const [search, setSearch] = useState(''),
    [tag, setTag] = useState(''),
    [group, setGroup] = useState(''),
    [state, setState] = useState(''),
    [sort, setSort] = useState('name')
  const [cards, setCards] = useState(() => localStorage.getItem('pulse-monitor-view') === 'cards')
  const [editing, setEditing] = useState<Monitor>()
  const [selected, setSelected] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const [grouped, setGrouped] = useState(false)
  if (!data || !canKeepData(error)) return error ? <Failure error={error} /> : <Loading />
  const q = search.trim().toLowerCase()
  const list = data
    .filter(
      (m) =>
        (!state || m.status === state) &&
        (!tag || m.tags.includes(tag)) &&
        (!group || m.group === group) &&
        [m.name, m.provider, m.group, ...m.tags].join(' ').toLowerCase().includes(q),
    )
    .sort((a, b) =>
      sort === 'status'
        ? a.status.localeCompare(b.status)
        : sort === 'latest'
          ? b.createdAt - a.createdAt
          : sort === 'uptime'
            ? (a.uptime ?? 101) - (b.uptime ?? 101)
            : sort === 'latency'
              ? (b.latencyMs ?? -1) - (a.latencyMs ?? -1)
              : a.name.localeCompare(b.name, lang),
    )
  const tags = [...new Set(data.flatMap((m) => m.tags))].sort()
  const groups = [...new Set(data.map((m) => m.group).filter(Boolean))].sort()
  const pageSize = 40
  const pages = Math.ceil(list.length / pageSize)
  const current = Math.max(0, Math.min(pages - 1, page))
  const visible = list.slice(current * pageSize, (current + 1) * pageSize)
  const changePage = (next: number) => {
    setPage(next)
    setSelected([])
  }
  const selection = visible.filter((m) => selected.includes(m.id))
  const ids = selection.map((m) => m.id)
  // A live update can remove rows without a filter click. A returning row
  // must be selected explicitly again, including during a confirmation.
  if (ids.length !== selected.length) setSelected(ids)
  if (page !== current) setPage(current)
  const sections = new Map<string, Monitor[]>()
  for (const m of visible) {
    const key = grouped ? m.group || t('未分组', 'Ungrouped') : ''
    const items = sections.get(key) ?? []
    items.push(m)
    sections.set(key, items)
  }
  const check = (m: Monitor) =>
    admin ? (
      <input
        aria-label={t('选择 ', 'Select ') + m.name}
        type="checkbox"
        checked={selected.includes(m.id)}
        onChange={(e) =>
          setSelected(e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id))
        }
      />
    ) : null
  function view(value: boolean) {
    setCards(value)
    localStorage.setItem('pulse-monitor-view', value ? 'cards' : 'list')
  }
  return (
    <>
      <Heading
        title={t('监控', 'Monitors')}
        description={t(
          '共 ' + data.length + ' 个服务，' + data.filter((m) => m.status === 'UP').length + ' 个正常',
          data.filter((m) => m.status === 'UP').length + ' of ' + data.length + ' services up',
        )}
      >
        {admin && <AddMonitor />}
      </Heading>
      <Failure error={error} />
      {admin && editing && <MonitorEditor monitor={editing} onClose={() => setEditing(undefined)} />}
      {!!data.length && (
        <>
          <section className="spread">
            <div className="row min-w-0 flex-1 flex-wrap">
              <div className="relative min-w-40 flex-1 sm:max-w-xs">
                <Search className="absolute top-2.5 left-3 text-muted-foreground" size={16} />
                <Input
                  type="search"
                  aria-label={t('搜索监控', 'Search monitors')}
                  placeholder={t('搜索监控、分组或标签', 'Search monitors, groups or tags')}
                  className="pl-9"
                  value={search}
                  onChange={(e) => {
                    changePage(0)
                    setSearch(e.target.value)
                  }}
                />
              </div>
              <select
                className="control w-auto max-w-full"
                aria-label={t('状态', 'Status')}
                value={state}
                onChange={(e) => {
                  changePage(0)
                  setState(e.target.value)
                }}
              >
                <option value="">{t('全部状态', 'All statuses')}</option>
                {states.map((x) => (
                  <option value={x} key={x}>
                    {statusInfo[x][lang]}
                  </option>
                ))}
              </select>
              {!!groups.length && (
                <select
                  className="control w-auto max-w-44"
                  aria-label={t('分组', 'Group')}
                  value={group}
                  onChange={(e) => {
                    changePage(0)
                    setGroup(e.target.value)
                  }}
                >
                  <option value="">{t('全部分组', 'All groups')}</option>
                  {groups.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
              )}
              {!!tags.length && (
                <select
                  className="control w-auto max-w-44"
                  aria-label={t('标签', 'Tag')}
                  value={tag}
                  onChange={(e) => {
                    changePage(0)
                    setTag(e.target.value)
                  }}
                >
                  <option value="">{t('全部标签', 'All tags')}</option>
                  {tags.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="row flex-wrap">
              <select
                aria-label={t('排序', 'Sort by')}
                value={sort}
                onChange={(e) => {
                  changePage(0)
                  setSort(e.target.value)
                }}
                className="control w-auto"
              >
                <option value="name">{t('名称 A–Z', 'Name A–Z')}</option>
                <option value="latest">{t('最新创建', 'Newest first')}</option>
                <option value="status">{t('按状态', 'By status')}</option>
                <option value="uptime">{t('可用率升序', 'Lowest uptime')}</option>
                <option value="latency">{t('响应最慢', 'Slowest first')}</option>
              </select>
              <div className="segmented">
                <button
                  aria-label={t('列表视图', 'List view')}
                  aria-pressed={!cards}
                  onClick={() => view(false)}
                >
                  <List size={16} />
                </button>
                <button
                  aria-label={t('卡片视图', 'Card view')}
                  aria-pressed={cards}
                  onClick={() => view(true)}
                >
                  <LayoutGrid size={16} />
                </button>
              </div>
            </div>
          </section>
          {pages > 1 && (
            <div className="spread">
              <span className="subtle">
                {current * pageSize + 1}–{current * pageSize + visible.length} / {list.length}
              </span>
              <div className="row">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current === 0}
                  onClick={() => changePage(current - 1)}
                >
                  {t('上一页', 'Previous')}
                </Button>
                <span className="subtle">
                  {current + 1} / {pages}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={current >= pages - 1}
                  onClick={() => changePage(current + 1)}
                >
                  {t('下一页', 'Next')}
                </Button>
              </div>
            </div>
          )}
          {!!list.length && (
            <div className="spread">
              <div className="row gap-4">
                {admin && (
                  <CheckBox
                    checked={ids.length === visible.length}
                    onChange={(v) => setSelected(v ? visible.map((m) => m.id) : [])}
                  >
                    {pages > 1 ? t('选择本页', 'Select page') : t('全选', 'Select all')} (
                    {visible.length})
                  </CheckBox>
                )}
                {!!groups.length && (
                  <CheckBox checked={grouped} onChange={setGrouped}>
                    {t('按分组展示', 'Group services')}
                  </CheckBox>
                )}
              </div>
              {!!ids.length && (
                <BulkActions
                  key={[...ids].sort().join(',')}
                  ids={ids}
                  monitors={selection}
                  clear={() => setSelected([])}
                />
              )}
            </div>
          )}
        </>
      )}
      {!list.length && (
        <div className="panel">
          <Empty
            icon={<MonitorCheck />}
            title={
              data.length
                ? t('未找到匹配的监控', 'No matching monitors')
                : t('添加你的第一个监控', 'Add your first monitor')
            }
          >
            {data.length > 0 && (
              <Button
                variant="outline"
                onClick={() => {
                  setSearch('')
                  setState('')
                  setGroup('')
                  setTag('')
                }}
              >
                {t('清空筛选', 'Clear filters')}
              </Button>
            )}
          </Empty>
        </div>
      )}
      {[...sections.entries()].map(([section, items]) => (
        <section className="stack" key={section}>
          {section && (
            <h2 className="title row">
              <Folder size={17} />
              {section} <span className="subtle">{items.length}</span>
            </h2>
          )}
          <div className={cn('grid gap-4', cards ? 'md:grid-cols-2 xl:grid-cols-3' : 'md:hidden')}>
            {items.map((m) => (
              <article key={m.id} className="panel stack p-4">
                <div className="row justify-between">
                  <div className="row min-w-0">
                    {check(m)}
                    <MonitorLink monitor={m} />
                  </div>
                  <State status={m.status} failures={m.failures} threshold={m.failureThreshold} />
                </div>
                <Tags monitor={m} />
                <Strip recent={m.recent} />
                <div className="spread">
                  <span className="row text-[13px]">
                    <Activity size={14} />
                    {number(m.uptime, '%', 2)} · {number(m.latencyMs, ' ms')}
                  </span>
                  <MonitorActions monitor={m} onEdit={setEditing} />
                </div>
              </article>
            ))}
          </div>
          {!cards && (
            <div className="table-wrap hidden md:block">
              <table>
                <thead>
                  <tr>
                    <th>{t('服务', 'Service')}</th>
                    <th>{t('状态', 'Status')}</th>
                    <th>{t('最近 36 次检测', 'Last 36 checks')}</th>
                    <th>{t('可用率 · 24 小时', 'Uptime · 24h')}</th>
                    <th>{t('响应时间', 'Latency')}</th>
                    <th className="hidden xl:table-cell">{t('最后检测', 'Last check')}</th>
                    {admin && <th>{t('操作', 'Actions')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <div className="row gap-3">
                          {check(m)}
                          <div className="max-w-48 min-w-32">
                            <MonitorLink monitor={m} />
                            <Tags monitor={m} />
                          </div>
                        </div>
                      </td>
                      <td>
                        <State status={m.status} failures={m.failures} threshold={m.failureThreshold} />
                      </td>
                      <td className="w-[23%]">
                        <Strip recent={m.recent} />
                      </td>
                      <td>{number(m.uptime, '%', 2)}</td>
                      <td className="whitespace-nowrap">{number(m.latencyMs, ' ms')}</td>
                      <td className="subtle hidden whitespace-nowrap xl:table-cell">
                        {time(m.checkedAt, true)}
                      </td>
                      {admin && (
                        <td>
                          <MonitorActions monitor={m} onEdit={setEditing} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </>
  )
}
