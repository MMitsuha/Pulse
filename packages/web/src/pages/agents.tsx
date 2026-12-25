import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import { Server, Plus, RefreshCw } from 'lucide-react'
import type { Agent, Resource, MonitorSaved } from '@pulse/types'
import { useData, request, invalidate, useUser } from '../lib/api'
import { useI18n } from '../lib/i18n'
import {
  Heading,
  Modal,
  Loading,
  Empty,
  Failure,
  Field,
  FormActions,
  CheckBox,
  CopyValue,
} from '../components/common'
import { DeleteItem } from '../components/confirm'
import { State } from '../components/monitor-status'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'

function Registration({ item, close }: { item?: Agent; close: () => void }) {
  const { t } = useI18n()
  const [auto, setAuto] = useState(item?.autoSync ?? false)
  const save = useMutation({
    mutationFn: (data: FormData | null) =>
      request<{ token?: string }>(
        !item ? '/agents' : '/agents/' + item.id + (data ? '' : '/rotate'),
        item && data ? 'PUT' : 'POST',
        data
          ? { name: data.get('name'), intervalSec: Number(data.get('interval')), autoSync: auto }
          : {},
      ),
    onSuccess: (r) => {
      void invalidate('/agents')
      if (!r.token) close()
    },
  })
  return (
    <Modal
      title={t('服务器连接', 'Agent connection')}
      onClose={() => {
        if (!save.isPending) close()
      }}
    >
      {save.data?.token ? (
        <>
          <p>
            {t(
              '保存一次性令牌，在服务器上配置以下环境变量。',
              'Save the one-time token and configure the host environment.',
            )}
          </p>
          <CopyValue value={save.data.token} />
          <code className="rounded-lg bg-muted p-3 text-xs">
            {'PULSE_SERVER=' + location.origin + '\nPULSE_AGENT_TOKEN=<token>\nnode dist/agent.mjs'}
          </code>
          <Button onClick={close}>{t('我已保存', 'Done')}</Button>
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate(new FormData(e.currentTarget))
          }}
        >
          <Field label={t('服务器名称', 'Host name')}>
            <Input name="name" maxLength={80} required defaultValue={item?.name} />
          </Field>
          <Field label={t('上报间隔（秒）', 'Report interval (s)')}>
            <Input
              name="interval"
              type="number"
              min={10}
              max={3600}
              required
              defaultValue={item?.intervalSec ?? 60}
            />
          </Field>
          <CheckBox checked={auto} onChange={setAuto}>
            {t('为标记的资源自动创建监控', 'Automatically monitor opted-in resources')}
          </CheckBox>
          <p className="subtle">
            {t(
              '自动创建的监控会匹配现有告警规则。关闭后保留原有监控。',
              'Discovered monitors match global rules. Existing monitors are retained when disabled.',
            )}
          </p>
          {item && (
            <Button
              variant="outline"
              type="button"
              disabled={save.isPending}
              onClick={() => {
                if (window.confirm(t('立即作废旧令牌并生成新令牌？', 'Invalidate the old token now?')))
                  save.mutate(null)
              }}
            >
              {t('轮换令牌', 'Rotate token')}
            </Button>
          )}
          <Failure error={save.error} />
          <FormActions onClose={close} pending={save.isPending} />
        </form>
      )}
    </Modal>
  )
}

function bytes(n?: number) {
  if (n == null) return '—'
  const k = Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10))
  return (n / 1024 ** k).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][k]
}
function Usage({ label, pct, value }: { label: string; pct?: number; value?: string }) {
  return (
    <div className="min-w-0 rounded-lg border p-3">
      <div className="spread text-xs">
        <span className="truncate">{label}</span>
        <strong>{pct == null ? '—' : pct + '%'}</strong>
      </div>
      <div className="my-2 h-1.5 overflow-hidden rounded bg-muted">
        <div
          className="h-full rounded"
          style={{
            width: Math.min(100, pct ?? 0) + '%',
            background: (pct ?? 0) >= 90 ? 'var(--danger)' : 'var(--chart)',
          }}
        />
      </div>
      <p className="subtle truncate">{value}</p>
    </div>
  )
}
function Host({ agent: a, edit, remove }: { agent: Agent; edit: () => void; remove: () => void }) {
  const { t, time, duration } = useI18n(),
    admin = useUser().role === 'admin'
  const [q, setQ] = useState(''),
    [kind, setKind] = useState('')
  const [limit, setLimit] = useState(50)
  const add = useMutation({
    mutationFn: (r?: Resource) =>
      request<MonitorSaved>('/monitors', 'POST', {
        provider: 'agent',
        config: { agentId: a.id, resource: r?.key ?? 'host' },
        name: (r?.name ?? a.name).slice(0, 120),
        group: r?.group ?? a.name,
        tags: [r?.kind ?? 'agent'],
        intervalSec: r?.intervalSec ?? a.intervalSec,
        retries: 0,
      }),
    onSuccess: () => invalidate('/agents', '/monitors'),
  })
  const h = a.snapshot?.host
  const resources =
    a.snapshot?.resources.filter(
      (r) =>
        (!kind || kind === r.kind) &&
        [r.name, r.key, r.detail, r.group].join(' ').toLowerCase().includes(q.toLowerCase()),
    ) ?? []
  function action(r?: Resource) {
    const id = a.bindings[r?.key ?? 'host']
    return id ? (
      <Link className="link text-xs" to={'/monitors/' + id}>
        {t('查看监控', 'View monitor')} ↗
      </Link>
    ) : (
      <Button size="sm" variant="outline" disabled={add.isPending} onClick={() => add.mutate(r)}>
        {r ? t('加入监控', 'Monitor') : t('监控主机', 'Monitor host')}
      </Button>
    )
  }
  return (
    <section className="stack panel p-4 sm:p-5">
      <div className="spread">
        <div className="row min-w-0">
          <Server size={19} />
          <h2 className="title truncate">{a.name}</h2>
          <State status={!a.reportedAt ? 'PENDING' : a.online ? 'UP' : 'DOWN'} />
        </div>
        <div className="row flex-wrap">
          {action()}
          {admin && (
            <>
              <Button variant="ghost" size="sm" onClick={edit}>
                {t('设置连接', 'Connection')}
              </Button>
              <Button variant="ghost" size="sm" className="text-destructive" onClick={remove}>
                {t('移除', 'Remove')}
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="subtle break-all">
        ID · {a.id} · {time(a.reportedAt)} · {a.intervalSec}s{' '}
        {a.autoSync && t(' · 自动发现', ' · Auto-sync')}
      </div>
      <Failure error={add.error} />
      {!h ? (
        <p className="subtle">{t('等待首次上报', 'Waiting for first report')}</p>
      ) : (
        <>
          <p className="break-all">
            {h.hostname} · {h.platform}
            {h.release ? ' ' + h.release : ''} ·{' '}
            {t('启动于 ', 'Booted ') + time(a.reportedAt! - h.uptimeSec * 1000)} ·{' '}
            {duration(h.uptimeSec * 1000)}
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Usage
              label="CPU"
              pct={h.cpu}
              value={
                [
                  h.cores != null ? h.cores + ' cores' : '',
                  h.temperature != null ? h.temperature + ' °C' : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || '—'
              }
            />
            <Usage label={t('内存', 'Memory')} pct={h.memory} value={bytes(h.memoryBytes)} />
            {h.swap != null && <Usage label="Swap" pct={h.swap} />}
            {h.disks?.map((d) => (
              <Usage
                key={d.mount}
                label={d.mount}
                pct={d.used}
                value={bytes(d.bytes) + (d.inodes != null ? ' · inode ' + d.inodes + '%' : '')}
              />
            ))}
          </div>
          <p className="subtle">
            {t('负载', 'Load')} {h.load?.length ? h.load.map((x) => x.toFixed(2)).join(' / ') : '—'} ·{' '}
            {t('收 / 发', 'RX / TX')} {bytes(h.rxBytes)} / {bytes(h.txBytes)} ·{' '}
            {t('磁盘读 / 写', 'Disk read / write')} {bytes(h.diskRead)} / {bytes(h.diskWrite)}
          </p>
          {!!a.snapshot?.errors?.length && (
            <p className="text-[var(--warn)]">
              {t('部分采集失败', 'Partial collection')} · {a.snapshot.errors.join(', ')}
            </p>
          )}
          <div className="spread">
            <div className="row flex-wrap">
              <Input
                type="search"
                placeholder={t('搜索资源', 'Search resources')}
                className="max-w-52"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <select
                className="control w-auto"
                aria-label={t('资源类型', 'Resource type')}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="">{t('全部资源', 'All resources')}</option>
                <option value="docker">Docker</option>
                <option value="k8s">Kubernetes</option>
                <option value="systemd">systemd</option>
              </select>
            </div>
            <span className="subtle">{resources.length}</span>
          </div>
          <div className="divide-y">
            {resources.slice(0, limit).map((r) => (
              <div key={r.key} className="spread py-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="row">
                    <State status={r.status} />
                    <strong className="truncate">{r.name}</strong>
                  </p>
                  <p className="subtle mt-1 break-all">
                    {r.key} · {r.detail}
                  </p>
                  <p className="subtle">
                    {[
                      r.restarts != null ? t('重启 ', 'Restarts ') + r.restarts : null,
                      r.linger != null ? 'Linger ' + (r.linger ? '✓' : '×') : null,
                      r.startedAt ? time(r.startedAt) : null,
                      r.cpu != null ? 'CPU ' + r.cpu + '%' : null,
                      r.memoryBytes != null ? bytes(r.memoryBytes) : null,
                      r.rxBytes != null || r.txBytes != null
                        ? '↓ ' + bytes(r.rxBytes) + ' ↑ ' + bytes(r.txBytes)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {action(r)}
              </div>
            ))}
          </div>
          {resources.length > limit && (
            <Button variant="outline" onClick={() => setLimit(limit + 50)}>
              {t('显示更多', 'Show more')}
            </Button>
          )}
          {!!a.events.length && (
            <details>
              <summary>
                {t('资源变化', 'Resource changes')} ({a.events.length})
              </summary>
              {a.events.map((e, i) => (
                <p className="subtle break-all" key={i}>
                  {time(e.at)} · {e.name} · {e.change}
                </p>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  )
}
export function Agents() {
  const { t } = useI18n(),
    user = useUser()
  const [editing, setEditing] = useState<Agent | null>()
  const [deleting, setDeleting] = useState<Agent>()
  const { data, error, refetch } = useData<Agent[]>('/agents', user.role !== 'viewer', 15000)
  if (user.role === 'viewer') return <p>{t('没有权限', 'Permission denied')}</p>
  return (
    <>
      <Heading
        title={t('服务器', 'Servers')}
        description={t(
          '主机和已授权资源的只读采集',
          'Read-only inventory of hosts and authorized resources',
        )}
      >
        <Button variant="outline" onClick={() => void refetch()}>
          <RefreshCw />
          {t('刷新', 'Refresh')}
        </Button>
        {user.role === 'admin' && (
          <Button onClick={() => setEditing(null)}>
            <Plus />
            {t('添加服务器', 'Add server')}
          </Button>
        )}
      </Heading>
      <Failure error={error} />
      {!data ? (
        !error && <Loading />
      ) : data.length ? (
        data.map((a) => (
          <Host key={a.id} agent={a} edit={() => setEditing(a)} remove={() => setDeleting(a)} />
        ))
      ) : (
        <Empty
          icon={<Server />}
          title={t('尚未连接服务器', 'No connected servers')}
          description={t(
            '添加服务器并在对应主机上运行 Pulse Agent。',
            'Add a server and run Pulse Agent on that host.',
          )}
        />
      )}
      {editing !== undefined && (
        <Registration item={editing ?? undefined} close={() => setEditing(undefined)} />
      )}
      {deleting && (
        <DeleteItem
          name={deleting.name}
          path={'/agents/' + deleting.id}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </>
  )
}
