import { useState, useRef } from 'react'
import { Link } from '@tanstack/react-router'
import { Network, Download } from 'lucide-react'
import { maintenanceAt, type Monitor } from '@pulse/types'
import { Heading, Failure, Empty, Loading, CheckBox } from '../components/common'
import { Button } from '../components/ui/button'
import { State, statusInfo } from '../components/monitor-status'
import { useData } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { downloadFile } from '../lib/download'

export function Topology() {
  const { t, lang } = useI18n()
  const { data, error } = useData<Monitor[]>('/monitors', true, 30000)
  const [selected, setSelected] = useState('')
  const [hidden, setHidden] = useState<string[]>([])
  const [isolated, setIsolated] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [exportError, setError] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  if (!data) return error ? <Failure error={error} /> : <Loading />
  const index = new Map(data.map((m) => [m.id, m]))
  const downstream = new Map<string, string[]>()
  const rank = new Map<string, number>()
  const left = new Map<string, number>()
  const queue: string[] = []
  for (const m of data) {
    const deps = m.dependsOn ?? []
    left.set(m.id, deps.length)
    if (!deps.length) queue.push(m.id)
    for (const parent of deps) {
      const list = downstream.get(parent) ?? []
      list.push(m.id)
      downstream.set(parent, list)
    }
  }
  for (const id of queue) {
    for (const child of downstream.get(id) ?? []) {
      rank.set(child, Math.max(rank.get(child) ?? 0, (rank.get(id) ?? 0) + 1))
      left.set(child, left.get(child)! - 1)
      if (!left.get(child)) queue.push(child)
    }
  }
  const now = Date.now()
  const blocked = (m: Monitor) =>
    (m.dependsOn ?? []).filter((id) => {
      const up = index.get(id)
      return up?.status === 'DOWN' && !maintenanceAt(up.windows, now)
    })
  const active = index.get(selected)
  const impact = new Set<string>()
  if (active) for (const child of downstream.get(active.id) ?? []) impact.add(child)
  for (const id of impact) for (const child of downstream.get(id) ?? []) impact.add(child)
  const groups = [...new Set(data.map((m) => m.group))]
  const visible = data.filter(
    (m) => !hidden.includes(m.group) && (isolated || m.dependsOn?.length || downstream.has(m.id)),
  )
  const columns = new Map<number, Monitor[]>()
  for (const m of visible) {
    const n = rank.get(m.id) ?? 0
    const c = columns.get(n) ?? []
    c.push(m)
    columns.set(n, c)
  }
  const positions = new Map<string, { x: number; y: number }>()
  const rows = Math.max(1, ...Array.from(columns.values(), (v) => v.length))
  let width = 260
  for (const [n, items] of columns) {
    items.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
    width = Math.max(width, n * 294 + 260)
    items.forEach((item, i) =>
      positions.set(item.id, { x: 18 + 294 * n, y: 20 + ((rows - items.length) / 2 + i) * 104 }),
    )
  }
  const height = rows * 104 + 16
  async function download(png: boolean) {
    try {
      setError(false)
      const raw = new XMLSerializer().serializeToString(svg.current!)
      if (!png) return downloadFile(new Blob([raw], { type: 'image/svg+xml' }), 'pulse-topology.svg')
      const image = new Image()
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(raw)
      await image.decode()
      const canvas = document.createElement('canvas')
      const scale = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(16000000 / (width * height)))
      canvas.width = width * scale
      canvas.height = height * scale
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((blob) => (blob ? downloadFile(blob, 'pulse-topology.png') : setError(true)))
    } catch {
      setError(true)
    }
  }
  const short = (s: string) => {
    const chars = Array.from(s)
    return chars.length > 21 ? chars.slice(0, 21).join('') + '…' : s
  }
  const links = (ids: string[]) => (
    <div className="row flex-wrap">
      {ids.map(
        (id) =>
          index.has(id) && (
            <button key={id} className="chip break-all" onClick={() => setSelected(id)}>
              {index.get(id)!.name}
            </button>
          ),
      )}
    </div>
  )
  return (
    <>
      <Heading
        title={t('服务拓扑', 'Topology')}
        description={t(
          '从左到右表示上游到下游。点击服务查看影响范围。',
          'Upstream to downstream, left to right. Select a service to inspect its impact.',
        )}
      >
        {['SVG', 'PNG'].map((ext) => (
          <Button
            key={ext}
            size="sm"
            variant="outline"
            disabled={!visible.length}
            onClick={() => void download(ext === 'PNG')}
          >
            <Download />
            {ext}
          </Button>
        ))}
      </Heading>
      <Failure error={error} />
      {exportError && (
        <p role="alert">{t('导出失败，请缩小范围', 'Export failed. Reduce the scope.')}</p>
      )}
      <div className="spread">
        <select
          className="control w-auto max-w-full"
          aria-label={t('定位服务', 'Inspect service')}
          value={active?.id ?? ''}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">{t('选择服务', 'Select service')}</option>
          {data.map((m) => (
            <option key={m.id} value={m.id}>
              {m.group ? m.name + ' · ' + m.group : m.name}
            </option>
          ))}
        </select>
        <CheckBox checked={isolated} onChange={setIsolated}>
          {t('显示孤立节点', 'Show isolated nodes')}
        </CheckBox>
        <label className="row subtle">
          {t('缩放', 'Zoom')}
          <input
            type="range"
            min="0.35"
            max="1.5"
            step="0.05"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </label>
      </div>
      <details className="panel p-3">
        <summary>
          {t('按分组折叠', 'Collapse groups')} · {hidden.length}/{groups.length}
        </summary>
        <div className="row mt-2 flex-wrap">
          {groups.map((g) => (
            <CheckBox
              key={g}
              checked={!hidden.includes(g)}
              onChange={(on) => setHidden(on ? hidden.filter((x) => x !== g) : [...hidden, g])}
            >
              {g || t('未分组', 'Ungrouped')}
            </CheckBox>
          ))}
        </div>
      </details>
      {active && (
        <section className="panel stack gap-2 p-4">
          <div className="spread">
            <Link className="link break-all" to={'/monitors/' + active.id}>
              {active.name} ↗
            </Link>
            <State status={active.status} />
          </div>
          <p className="subtle">
            {t('直接上游', 'Direct upstreams')} · {active.dependsOn?.length ?? 0}
          </p>
          {links(active.dependsOn ?? [])}
          <p className="subtle">
            {t('潜在影响范围（含间接下游）', 'Potential impact including indirect dependencies')} ·{' '}
            {impact.size}
          </p>
          {links([...impact])}
          {!!blocked(active).length && (
            <p className="text-[var(--warn)]">
              {t('上游故障，自动故障通知暂缓', 'Upstream outage. Automatic alerts deferred.')}
            </p>
          )}
        </section>
      )}
      {!visible.length ? (
        <Empty
          icon={<Network />}
          title={t(
            '暂无可见依赖，请在监控编辑器中选择上游',
            'No visible dependencies. Add upstreams in Edit monitor.',
          )}
        />
      ) : (
        <div className="panel max-h-[70vh] overflow-auto">
          <div style={{ width: width * zoom, height: height * zoom }}>
            <div style={{ transform: 'scale(' + zoom + ')', transformOrigin: '0 0' }}>
              <svg
                ref={svg}
                width={width}
                height={height}
                fontFamily="system-ui, -apple-system, sans-serif"
                viewBox={'0 0 ' + width + ' ' + height}
                xmlns="http://www.w3.org/2000/svg"
              >
                <rect width={width} height={height} fill="#151924" />
                <defs>
                  <marker id="pointer" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                    <path d="M0,0 L6,3 L0,6" fill="#94a3b8" />
                  </marker>
                </defs>
                {visible.flatMap((m) =>
                  (m.dependsOn ?? []).map((id) => {
                    const up = positions.get(id),
                      end = positions.get(m.id)!
                    if (!up) return null
                    const x = up.x + 224,
                      y = up.y + 40
                    return (
                      <path
                        key={id + m.id}
                        d={
                          'M' +
                          x +
                          ' ' +
                          y +
                          ' C' +
                          (x + 48) +
                          ' ' +
                          y +
                          ' ' +
                          (end.x - 48) +
                          ' ' +
                          (end.y + 40) +
                          ' ' +
                          (end.x - 3) +
                          ' ' +
                          (end.y + 40)
                        }
                        stroke={
                          blocked(m).includes(id)
                            ? '#fb7185'
                            : id === selected || impact.has(id)
                              ? '#a5b4fc'
                              : '#65738a'
                        }
                        strokeWidth="2"
                        fill="none"
                        markerEnd="url(#pointer)"
                      />
                    )
                  }),
                )}
                {visible.map((m) => {
                  const { x, y } = positions.get(m.id)!
                  const color = statusInfo[m.status].bar
                  return (
                    <g
                      key={m.id}
                      transform={'translate(' + x + ',' + y + ')'}
                      tabIndex={0}
                      role="button"
                      aria-label={m.name}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelected(m.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setSelected(m.id)
                        }
                      }}
                    >
                      <title>{m.group ? m.name + ' · ' + m.group : m.name}</title>
                      <rect
                        width="224"
                        height="80"
                        rx="10"
                        fill={impact.has(m.id) ? '#312e56' : '#222a39'}
                        stroke={selected === m.id ? '#c4b5fd' : m.status === 'DOWN' ? color : '#475569'}
                        strokeWidth={selected === m.id ? 3 : 1}
                      />
                      <circle cx="16" cy="19" r="5" fill={color} />
                      <text x="29" y="24" fill="white" fontSize="13">
                        {short(m.name)}
                      </text>
                      <text x="13" y="46" fill="#b4c1d5" fontSize="12">
                        {short(m.group || m.provider)}
                      </text>
                      <text x="13" y="67" fill={color} fontSize="12">
                        {statusInfo[m.status][lang]}{' '}
                        {blocked(m).length ? t(' · 暂缓告警', ' · Deferred') : ''}
                      </text>
                    </g>
                  )
                })}
              </svg>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
