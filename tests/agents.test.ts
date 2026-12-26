import { expect, it, onTestFinished } from 'vitest'
import { fixture } from './helpers/app'
import { backupPlugin } from '../plugins/backup'
import { dockerResources, kubeResource, kubeResources, units } from '../apps/pulse/src/collectors'
import type { Monitor } from '@pulse/types'
it('authenticates snapshots, discovers selected resources once and detects missing units', async () => {
  const f = await fixture()
  onTestFinished(f.close)
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const { id, token } = await f.api('/agents', 'POST', { name: 'Home', autoSync: true })
  const resource = {
    key: 'systemd:user:sync.service',
    kind: 'systemd',
    name: 'sync',
    status: 'UP',
    detail: 'running',
    discover: true,
  }
  const report = {
    token,
    host: {
      hostname: 'debian',
      platform: 'linux',
      uptimeSec: 30,
      cpu: 92,
      memory: 44,
      disks: [{ mount: '/', used: 50, bytes: 1024 }],
    },
    resources: [resource],
  }
  expect((await f.request('/agents/report', 'POST', { ...report, token: 'b'.repeat(43) })).status).toBe(
    401,
  )
  await f.api('/agents/report', 'POST', report)
  await f.api('/agents/report', 'POST', report)
  const list = await f.api<Monitor[]>('/monitors')
  expect(list).toHaveLength(1)
  expect(list[0].provider).toBe('agent')
  const hostMon = await f.api<{ id: string }>('/monitors', 'POST', {
    name: 'Home Host',
    provider: 'agent',
    config: { agentId: id, resource: 'host', cpu: 85, memory: 90, disk: 90 },
  })
  const jobs = f.app.ctx.get('monitors')!
  const ctx = f.app.ctx
  async function checkAll(now: number) {
    const claimed = await jobs.claim(10, now)
    const out = new Map<string, Awaited<ReturnType<typeof ctx.get>>>()
    for (const job of claimed) {
      const result = await ctx
        .get('providers')!
        .monitors.get(job.provider)!
        .check({ ...job, now, signal: new AbortController().signal, network: ctx.get('network')! })
      await jobs.finish(job, result, 1, now)
      out.set(job.id, result)
    }
    return out
  }
  const start = Date.now()
  const first = await checkAll(start)
  expect(first.get(list[0].id)).toMatchObject({ ok: true, degraded: false })
  expect(first.get(hostMon.id)).toMatchObject({
    ok: true,
    degraded: true,
    message: 'CPU threshold exceeded',
  })
  await f.api('/agents/report', 'POST', { ...report, resources: [] })
  const second = await checkAll(start + 61000)
  expect(second.get(list[0].id)).toMatchObject({ ok: false, message: 'Resource missing' })
  expect(JSON.stringify(await f.api('/agents'))).not.toContain(token)
  await f.api('/agents/' + id + '/rotate', 'POST', {})
  expect((await f.request('/agents/report', 'POST', report)).status).toBe(401)
})
it('collects systemd, docker and kubernetes health states and flags linger/init/endpoint issues', async () => {
  const systemd = await units(['user:syncthing.service', 'system:nginx.service'], async (prog, args) => {
    if (prog === 'loginctl') return 'no\n'
    if (args.includes('--user'))
      return 'LoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\nNRestarts=0\nExecMainStatus=0\nActiveEnterTimestamp=2026-12-24 10:00:00 UTC\nResult=success\nExecMainCode=1\n'
    return 'LoadState=loaded\nActiveState=failed\nSubState=failed\nUnitFileState=enabled\nNRestarts=2\nExecMainStatus=15\nActiveEnterTimestamp=\nResult=signal\nExecMainCode=2\n'
  })
  expect(systemd).toMatchObject([
    {
      key: 'systemd:user:syncthing.service',
      status: 'DEGRADED',
      linger: false,
      enabled: true,
      detail: expect.stringContaining('Linger disabled'),
    },
    {
      key: 'systemd:system:nginx.service',
      status: 'DOWN',
      restarts: 2,
      exitCode: 15,
      detail: expect.stringContaining('signal 15'),
    },
  ])
  await expect(units(['system:bad;rm.service'], async () => '')).rejects.toThrow('invalid_unit')

  const containers = await dockerResources(async (_prog, args) => {
    if (args[0] === 'ps') return 'abcdef012345\nfedcba543210\n'
    if (args[0] === 'inspect')
      return [
        [
          '"/api"',
          '"running"',
          '0',
          'false',
          '1',
          '"2026-12-24T01:00:00Z"',
          '"healthy"',
          '"stack"',
          '"true"',
          '"API"',
          '"Home / Docker"',
          '"30"',
          '""',
        ].join('\t'),
        [
          '"/worker"',
          '"exited"',
          '137',
          'true',
          '5',
          '"0001-01-01T00:00:00Z"',
          '""',
          '"stack"',
          '""',
          '""',
          '""',
          '""',
          '""',
        ].join('\t'),
      ].join('\n')
    return 'api\t12.5%\t64MiB / 1GiB\t1.5kB / 2.5MB\n'
  })
  expect(containers).toMatchObject([
    {
      key: 'docker:api',
      name: 'API',
      status: 'UP',
      group: 'Home / Docker',
      discover: true,
      intervalSec: 30,
      cpu: 12.5,
      memoryBytes: 64 * 1024 * 1024,
    },
    {
      key: 'docker:worker',
      status: 'DOWN',
      restarts: 5,
      exitCode: 137,
      detail: expect.stringContaining('OOMKilled'),
    },
  ])

  const now = Date.parse('2026-12-24T12:00:00Z')
  expect(
    kubeResource(
      {
        kind: 'Certificate',
        metadata: { name: 'tls', namespace: 'default' },
        status: {
          notAfter: '2026-12-20T00:00:00Z',
          conditions: [{ type: 'Ready', status: 'True', reason: 'Ready' }],
        },
      },
      now,
    ),
  ).toMatchObject({ status: 'DOWN', detail: expect.stringContaining('Expired') })
  expect(
    kubeResource(
      {
        kind: 'Pod',
        metadata: { name: 'init-fail', namespace: 'prod' },
        status: {
          phase: 'Pending',
          initContainerStatuses: [
            { restartCount: 3, ready: false, state: { waiting: { reason: 'ImagePullBackOff' } } },
          ],
        },
      },
      now,
    ),
  ).toMatchObject({ status: 'DOWN', restarts: 3, detail: expect.stringContaining('ImagePullBackOff') })
  expect(
    kubeResource(
      {
        kind: 'Deployment',
        metadata: { name: 'web', namespace: 'prod', annotations: { 'pulse.ksora.dev/enabled': 'true' } },
        spec: { replicas: 3 },
        status: { availableReplicas: 1 },
      },
      now,
    ),
  ).toMatchObject({ status: 'DEGRADED', discover: true, detail: expect.stringContaining('1/3 ready') })

  const calls: string[][] = []
  const errors: string[] = []
  const k8s = await kubeResources(
    'apps',
    async (_prog, args) => {
      calls.push(args)
      const type = args[1]
      if (type === 'services')
        return JSON.stringify({
          kind: 'ServiceList',
          items: ['web', 'api'].map((name) => ({
            metadata: { name, namespace: 'apps' },
            spec: { type: 'ClusterIP' },
          })),
        })
      if (type === 'endpointslices.discovery.k8s.io')
        return JSON.stringify({
          kind: 'EndpointSliceList',
          items: [
            ['web', false],
            ['api', true],
            ['api', false],
          ].map(([service, ready], i) => ({
            metadata: {
              name: 'slice-' + i,
              namespace: 'apps',
              labels: { 'kubernetes.io/service-name': service },
            },
            endpoints: [{ conditions: { ready } }],
          })),
        })
      if (type === 'nodes')
        return JSON.stringify({
          kind: 'NodeList',
          items: [
            {
              metadata: { name: 'node-1' },
              status: { conditions: [{ type: 'Ready', status: 'False' }] },
            },
          ],
        })
      return JSON.stringify({ kind: 'List', items: [] })
    },
    true,
    errors,
  )
  expect(calls.find((c) => c[1] === 'nodes')).not.toContain('--namespace')
  expect(k8s).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        key: 'k8s:Service/apps/web',
        status: 'DOWN',
        detail: expect.stringContaining('No ready endpoints'),
      }),
      expect.objectContaining({ key: 'k8s:Node/cluster/node-1', status: 'DOWN' }),
      expect.objectContaining({ key: 'k8s:Service/apps/api', status: 'UP' }),
    ]),
  )
  expect(errors).toEqual([])
})
it('backs up and restores agents and their monitors without exposing tokens', async () => {
  const passphrase = 'agent backup passphrase'
  const source = await fixture()
  onTestFinished(source.close)
  if (!source.app.list().some((p) => p.id === backupPlugin.id)) await source.app.install(backupPlugin)
  await source.setup()
  const { id: agentId, token } = await source.api<{ id: string; token: string }>('/agents', 'POST', {
    name: 'R540',
    intervalSec: 30,
    autoSync: true,
  })
  const { id: monitorId } = await source.api<{ id: string }>('/monitors', 'POST', {
    name: 'R540 Host',
    provider: 'agent',
    config: { agentId, resource: 'host', cpu: 80 },
  })
  const backup = await source.api('/backup/export', 'POST', { passphrase })
  expect(JSON.stringify(backup)).not.toContain(token)
  const target = await fixture()
  onTestFinished(target.close)
  if (!target.app.list().some((p) => p.id === backupPlugin.id)) await target.app.install(backupPlugin)
  await target.setup()
  expect(
    await target.api('/backup/restore', 'POST', {
      passphrase,
      confirm: true,
      authorized: true,
      backup,
    }),
  ).toMatchObject({ agents: 1, monitors: 1 })
  expect(await target.api('/agents')).toMatchObject([
    { id: agentId, name: 'R540', intervalSec: 30, autoSync: true, bindings: { host: monitorId } },
  ])
  expect(
    (await target.request('/agents/report', 'POST', { token, host: {}, resources: [] })).status,
  ).toBe(401)
})
