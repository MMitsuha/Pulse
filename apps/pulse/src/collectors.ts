import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cpus, freemem, totalmem, loadavg, uptime, hostname, platform, release } from 'node:os'
import { readFile, statfs, readdir } from 'node:fs/promises'
import type { HostStats, Resource, AgentSnapshot } from '@pulse/types'
import { createNetwork } from '@pulse/server'

const run = promisify(execFile)
type Runner = (program: string, args: string[]) => Promise<string>
export const execute: Runner = async (program, args) =>
  (await run(program, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 12000 })).stdout
const percent = (value: number) => Math.round(Math.min(100, Math.max(0, value)) * 10) / 10
const read = (file: string) => readFile(file, 'utf8').catch(() => '')
const cpuTimes = () =>
  cpus().reduce(
    ([busy, total], { times: t }) => [
      busy + t.user + t.nice + t.sys + t.irq,
      total + Object.values(t).reduce((a, b) => a + b, 0),
    ],
    [0, 0],
  )
let previous = cpuTimes()
export async function hostStats(mounts: string[] = ['/']): Promise<HostStats> {
  const next = cpuTimes()
  const cpu = percent((100 * (next[0] - previous[0])) / Math.max(1, next[1] - previous[1]))
  previous = next
  const mem = await read('/proc/meminfo')
  const value = (name: string) => Number(mem.match(new RegExp(name + ':\\s+(\\d+)'))?.[1] || 0) * 1024
  const memoryBytes = totalmem()
  const stats: HostStats = {
    hostname: hostname(),
    platform: platform(),
    release: release(),
    uptimeSec: Math.floor(uptime()),
    cores: cpus().length,
    load: loadavg(),
    cpu,
    memoryBytes,
    memory: percent(100 * (1 - (value('MemAvailable') || freemem()) / Math.max(1, memoryBytes))),
    disks: [],
  }
  if (mem) {
    const swapTotal = value('SwapTotal')
    stats.swap = swapTotal ? percent(100 * (1 - value('SwapFree') / swapTotal)) : 0
  }
  for (const mount of mounts.slice(0, 32)) {
    const s = await statfs(mount).catch(() => null)
    if (s?.blocks)
      stats.disks!.push({
        mount,
        bytes: s.blocks * s.bsize,
        used: percent(((s.blocks - s.bfree) * 100) / s.blocks),
        inodes: s.files ? percent(100 * (1 - s.ffree / s.files)) : undefined,
      })
  }
  const thermal = await readdir('/sys/class/thermal').catch(() => [])
  for (const zone of thermal.filter((n) => /^thermal_zone\d+$/.test(n))) {
    const t = Number(await read('/sys/class/thermal/' + zone + '/temp')) / 1000
    if (t > 0 && t < 180) stats.temperature = Math.max(stats.temperature ?? 0, t)
  }
  const net = await read('/proc/net/dev')
  if (net) {
    stats.rxBytes = stats.txBytes = 0
    for (const line of net.split('\n')) {
      if (!line.includes(':') || line.trim().startsWith('lo:')) continue
      const fields = line.split(':')[1].trim().split(/\s+/).map(Number)
      stats.rxBytes += fields[0] || 0
      stats.txBytes += fields[8] || 0
    }
  }
  const disks = await read('/proc/diskstats')
  if (disks) {
    stats.diskRead = stats.diskWrite = 0
    for (const row of disks.trim().split('\n')) {
      const f = row.trim().split(/\s+/)
      if (!/^(?:[vs]d[a-z]+|nvme\d+n\d+|xvd[a-z]+|mmcblk\d+)$/.test(f[2])) continue
      stats.diskRead += 512 * Number(f[5])
      stats.diskWrite += 512 * Number(f[9])
    }
  }
  return stats
}

export async function units(names: string[], runner = execute) {
  const resources: Resource[] = []
  const linger = names.some((n) => n.startsWith('user:'))
    ? await runner('loginctl', [
        'show-user',
        String(process.getuid?.()),
        '--property=Linger',
        '--value',
      ]).then(
        (s) => s.trim() === 'yes',
        () => undefined,
      )
    : undefined
  for (const spec of names) {
    const user = spec.startsWith('user:')
    const scope = user ? 'user' : 'system'
    const unit = spec.replace(/^(user|system):/, '')
    if (!/^[a-zA-Z0-9_][\w.@:-]{0,120}\.(?:service|timer|socket)$/.test(unit))
      throw Error('invalid_unit')
    const details = await runner('systemctl', [
      ...(user ? ['--user'] : []),
      'show',
      '--no-pager',
      '--property=LoadState,ActiveState,SubState,UnitFileState,NRestarts,ExecMainStatus,ActiveEnterTimestamp,Result,ExecMainCode',
      '--',
      unit,
    ])
    const fields = Object.fromEntries(
      details
        .trim()
        .split('\n')
        .filter((l) => l.includes('='))
        .map((l) => {
          const i = l.indexOf('=')
          return [l.slice(0, i), l.slice(i + 1)]
        }),
    )
    const started = Date.parse(fields.ActiveEnterTimestamp)
    const warning = user && linger === false
    const missing = fields.LoadState === 'not-found'
    resources.push({
      key: `systemd:${scope}:${unit}`,
      kind: 'systemd',
      name: unit,
      status: missing || fields.ActiveState !== 'active' ? 'DOWN' : warning ? 'DEGRADED' : 'UP',
      enabled: fields.UnitFileState === 'enabled',
      restarts: Number(fields.NRestarts || 0),
      startedAt: Number.isFinite(started) ? started : undefined,
      exitCode: Number(fields.ExecMainStatus || 0),
      linger: user ? linger : undefined,
      discover: true,
      detail: [
        scope,
        missing ? 'not-found' : fields.ActiveState,
        fields.SubState,
        fields.UnitFileState,
        fields.Result,
        fields.ExecMainCode === '2' || fields.ExecMainCode === 'killed'
          ? 'signal ' + fields.ExecMainStatus
          : '',
        warning ? 'Linger disabled' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    })
  }
  return resources
}
function bytes(s: string) {
  const m = s.trim().match(/^([\d.]+)\s*([kmgt]?)i?b/i)
  return m
    ? Math.round(
        Number(m[1]) * (/ib/i.test(s) ? 1024 : 1000) ** ' kmgt'.indexOf(m[2].toLowerCase() || ' '),
      )
    : 0
}
function interval(value?: string) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 5 && n <= 86400 ? n : undefined
}
async function checkPath(item: Resource, origin: string, path: string) {
  try {
    if (!/^\/(?!\/)/.test(path) || /[\\#\s]/.test(path)) throw Error()
    const base = new URL(origin),
      url = new URL(path, base)
    if (url.origin !== base.origin || base.username || base.password) throw Error()
    const response = await createNetwork([base.hostname]).request(url.href, {
      signal: AbortSignal.timeout(5000),
    })
    item.detail += ' · HTTP ' + response.status
    if (response.status < 200 || response.status >= 300) item.status = 'DOWN'
  } catch {
    item.status = 'DOWN'
    item.detail += ' · HTTP unavailable'
  }
}

export async function dockerResources(runner = execute, origins: Record<string, string> = {}) {
  const ids = (await runner('docker', ['ps', '-aq', '--no-trunc']))
    .trim()
    .split(/\s+/)
    .filter((s) => /^[a-f0-9]{12,64}$/.test(s))
  if (!ids.length) return []
  const fields = [
    '.Name',
    '.State.Status',
    '.State.ExitCode',
    '.State.OOMKilled',
    '.RestartCount',
    '.State.StartedAt',
  ]
  // Select specific facts at the Docker CLI boundary. Do not collect environment or arbitrary labels.
  const labels = [
    'com.docker.compose.project',
    'pulse.enabled',
    'pulse.name',
    'pulse.group',
    'pulse.interval',
    'pulse.health-path',
  ]
  const format = [
    ...fields.map((f) => '{{json ' + f + '}}'),
    '{{if .State.Health}}{{json .State.Health.Status}}{{else}}""{{end}}',
    ...labels.map((k) => '{{json (index .Config.Labels "' + k + '")}}'),
  ].join('\t')
  const lines = (
    await runner('docker', ['inspect', '--type', 'container', '--format', format, ...ids.slice(0, 1000)])
  )
    .trim()
    .split('\n')
    .filter(Boolean)
  const stats = new Map<string, string[]>()
  const usage = await runner('docker', [
    'stats',
    '--no-stream',
    '--format',
    '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}',
  ]).catch(() => '')
  for (const line of usage.trim().split('\n').filter(Boolean)) {
    const [name, ...v] = line.split('\t')
    stats.set(name, v)
  }
  const resources: Resource[] = []
  for (const line of lines) {
    const [
      raw,
      state,
      exit,
      oom,
      restarts,
      started,
      health,
      project,
      enabled,
      label,
      group,
      every,
      path,
    ] = line.split('\t').map((s) => JSON.parse(s))
    const name = String(raw).replace(/^\//, '')
    const [cpuUsage, memory, traffic] = stats.get(name) ?? []
    const [rx, tx] = traffic?.split('/') ?? []
    const startedAt = Date.parse(started)
    const cpu = parseFloat(cpuUsage)
    const item: Resource = {
      kind: 'docker',
      key: 'docker:' + name,
      name: (label || name).slice(0, 150),
      status:
        state !== 'running' || oom || health === 'unhealthy'
          ? 'DOWN'
          : health === 'starting'
            ? 'PENDING'
            : 'UP',
      group: (group || project || 'Docker').slice(0, 80),
      restarts,
      exitCode: exit,
      detail: [project, state, health, oom ? 'OOMKilled' : '', 'exit ' + exit]
        .filter(Boolean)
        .join(' · '),
      discover: enabled === 'true',
      intervalSec: interval(every),
      startedAt: startedAt > 0 ? startedAt : undefined,
      cpu: cpu >= 0 ? cpu : undefined,
      memoryBytes: memory ? bytes(memory.split('/')[0]) : undefined,
      rxBytes: rx ? bytes(rx) : undefined,
      txBytes: tx ? bytes(tx) : undefined,
    }
    if (item.discover && path && Object.hasOwn(origins, name)) await checkPath(item, origins[name], path)
    resources.push(item)
  }
  return resources
}

export const namespacePattern = /^[a-z0-9][a-z0-9-]{0,62}$/

interface KubeContainerStatus {
  restartCount: number
  ready: boolean
  state?: { waiting?: { reason: string }; terminated?: { reason: string } }
  lastState?: { terminated?: { reason: string } }
}
interface KubeEndpoint {
  conditions?: { ready?: boolean }
}
function isReadyEndpoint(endpoint: KubeEndpoint) {
  return endpoint.conditions?.ready !== false
}
interface KubeObject {
  kind: string
  metadata: {
    name: string
    namespace?: string
    annotations?: Record<string, string>
    labels?: Record<string, string>
    creationTimestamp?: string
  }
  spec?: {
    replicas?: number
    suspend?: boolean
    type?: string
    ports?: { port: number }[]
    schedule?: string
  }
  status?: {
    phase?: string
    readyReplicas?: number
    availableReplicas?: number
    numberReady?: number
    desiredNumberScheduled?: number
    lastSuccessfulTime?: string
    failed?: number
    succeeded?: number
    notAfter?: string
    conditions?: { type: string; status: string; reason?: string }[]
    containerStatuses?: KubeContainerStatus[]
    initContainerStatuses?: KubeContainerStatus[]
  }
  endpoints?: KubeEndpoint[]
}
export function kubeResource(obj: KubeObject, now = Date.now()): Resource {
  const { metadata: m, kind, spec: b = {}, status: s = {} } = obj
  const a = m.annotations ?? {},
    ns = m.namespace ?? 'cluster'
  const item: Resource = {
    kind: 'k8s',
    key: 'k8s:' + kind + '/' + ns + '/' + m.name,
    name: (a['pulse.ksora.dev/name'] || m.name).slice(0, 150),
    group: (a['pulse.ksora.dev/group'] || 'K8s / ' + ns).slice(0, 80),
    intervalSec: interval(a['pulse.ksora.dev/interval']),
    discover: a['pulse.ksora.dev/enabled'] === 'true',
    status: 'UP',
    detail: kind + ' · ' + ns,
  }
  const ready = s.conditions?.find((c) => c.type === 'Ready')
  function report(status: Resource['status'], message: string) {
    item.status = status
    item.detail += ' · ' + message
  }
  if (kind === 'Node' || kind === 'Certificate') {
    const days = Math.floor((Date.parse(s.notAfter ?? '') - now) / 86400000)
    if (days < 0) report('DOWN', 'Expired')
    else if (ready?.status !== 'True') report('DOWN', ready?.reason ?? 'NotReady')
    else if (days <= 30) report('DEGRADED', days + 'd remaining')
  } else if (kind === 'Pod') {
    const init = s.initContainerStatuses ?? []
    const cs = s.containerStatuses ?? []
    const all = [...init, ...cs]
    item.restarts = all.reduce((sum, c) => sum + c.restartCount, 0)
    const initIssue = init.find((c) => !c.ready && c.state?.terminated?.reason !== 'Completed')
    const issue = initIssue ?? cs.find((c) => !c.ready)
    const reason =
      issue?.state?.waiting?.reason || issue?.state?.terminated?.reason || s.phase || 'NotReady'
    if (s.phase !== 'Succeeded' && (s.phase !== 'Running' || issue || ready?.status === 'False'))
      report('DOWN', reason)
    else if (all.some((c) => c.lastState?.terminated?.reason === 'OOMKilled'))
      report('DEGRADED', 'OOMKilled')
  } else if (['Deployment', 'StatefulSet', 'DaemonSet'].includes(kind)) {
    const expected = b.replicas ?? s.desiredNumberScheduled ?? 1
    const n = s.availableReplicas ?? s.readyReplicas ?? s.numberReady ?? 0
    report(n >= expected ? 'UP' : n ? 'DEGRADED' : 'DOWN', n + '/' + expected + ' ready')
  } else if (kind === 'EndpointSlice') {
    const n = obj.endpoints?.filter(isReadyEndpoint).length ?? 0
    report(n ? 'UP' : 'DOWN', n + ' ready')
  } else if (kind === 'PersistentVolumeClaim')
    report(s.phase === 'Bound' ? 'UP' : 'DEGRADED', s.phase ?? 'Pending')
  else if (kind === 'Job') {
    if (
      s.conditions?.some((c) => c.type === 'Failed' && c.status === 'True') ||
      (s.failed && !s.succeeded)
    )
      report('DOWN', 'Failed')
    else if (s.succeeded) report('UP', 'Complete')
  } else if (kind === 'CronJob') {
    const parsedMax = Number(a['pulse.ksora.dev/max-age-sec'] ?? 86400)
    const maxAge = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 86400
    const last = Date.parse(s.lastSuccessfulTime ?? m.creationTimestamp ?? '')
    if (!b.suspend && now - last > maxAge * 1000) report('DOWN', 'Overdue')
    else report('UP', b.suspend ? 'Suspended' : (s.lastSuccessfulTime ?? 'Waiting'))
  }
  return item
}
export async function kubeResources(
  ns: string,
  runner = execute,
  cluster = false,
  errors: string[] = [],
  probeHttp = false,
) {
  if (!namespacePattern.test(ns)) throw Error('invalid_namespace')
  const objects: KubeObject[] = []
  const endpointSliceType = 'endpointslices.discovery.k8s.io'
  const types = [
    'pods',
    'deployments',
    'statefulsets',
    'daemonsets',
    'services',
    endpointSliceType,
    'ingresses.networking.k8s.io',
    'ingressroutes.traefik.io',
    'cronjobs',
    'jobs',
    'persistentvolumeclaims',
    'certificates.cert-manager.io',
    ...(cluster ? ['nodes'] : []),
  ]
  let endpointsLoaded = false
  for (const type of types) {
    try {
      const output = await runner('kubectl', [
        'get',
        type,
        ...(type === 'nodes' ? [] : ['--namespace', ns]),
        '--request-timeout=8s',
        '-o',
        'json',
      ])
      const list = JSON.parse(output)
      for (const item of list.items ?? [])
        objects.push({ ...item, kind: item.kind ?? list.kind.replace(/List$/, '') })
      if (type === endpointSliceType) endpointsLoaded = true
    } catch {
      errors.push('K8s ' + ns + ' / ' + type)
    }
  }
  const readyServices = new Set<string>()
  for (const slice of objects) {
    if (slice.kind !== 'EndpointSlice') continue
    const name = slice.metadata.labels?.['kubernetes.io/service-name']
    if (name !== undefined && slice.endpoints?.some(isReadyEndpoint)) readyServices.add(name)
  }
  const resources: Resource[] = []
  for (const obj of objects) {
    const item = kubeResource(obj)
    if (obj.kind === 'Service' && obj.spec?.type !== 'ExternalName') {
      const name = obj.metadata.name
      const ready = readyServices.has(name)
      if (!endpointsLoaded) item.status = 'PENDING'
      else if (!ready) {
        item.status = 'DOWN'
        item.detail += ' · No ready endpoints'
      }
      const path = obj.metadata.annotations?.['pulse.ksora.dev/health-path']
      const port = obj.spec?.ports?.[0]?.port
      if (probeHttp && ready && item.discover && path && port && /^[a-z0-9-]+$/.test(name))
        await checkPath(item, 'http://' + name + '.' + ns + '.svc.cluster.local:' + port, path)
    }
    resources.push(item)
  }
  return resources
}
export async function collect(env: NodeJS.ProcessEnv = process.env): Promise<AgentSnapshot> {
  const split = (s?: string) =>
    s
      ?.split(',')
      .map((x) => x.trim())
      .filter(Boolean) ?? []
  const errors: string[] = [],
    resources: Resource[] = []
  const mounts = split(env.PULSE_AGENT_MOUNTS)
  const host = await hostStats(mounts.length ? mounts : undefined)
  if (env.PULSE_AGENT_DOCKER === '1')
    try {
      resources.push(...(await dockerResources(execute, JSON.parse(env.PULSE_DOCKER_ORIGINS ?? '{}'))))
    } catch {
      errors.push('Docker')
    }
  const names = split(env.PULSE_AGENT_UNITS)
  if (names.length)
    try {
      resources.push(...(await units(names)))
    } catch {
      errors.push('systemd')
    }
  const spaces = [...new Set(split(env.PULSE_KUBE_NAMESPACES))]
  for (const ns of spaces)
    resources.push(
      ...(await kubeResources(
        ns,
        execute,
        ns === spaces[0] && env.PULSE_KUBE_NODES === '1',
        errors,
        env.PULSE_KUBE_HTTP === '1',
      )),
    )
  return { host, resources, errors }
}
