import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const port = Number(process.env.PULSE_PORT)
if (!Number.isInteger(port) || port < 1024) throw new Error('Set an isolated PULSE_PORT')
const project = process.env.COMPOSE_PROJECT_NAME
if (!project?.startsWith('pulse-acceptance-'))
  throw new Error('Use a fresh pulse-acceptance-* Compose project')
const base = 'http://127.0.0.1:' + port
let cookie = ''
async function api(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + '/api' + path, {
    method,
    headers: { cookie, 'content-type': 'application/json', 'x-pulse-request': '1' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error('Failed ' + path + ' ' + res.status)
  if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
  return res.json()
}
async function ready() {
  for (let i = 0; i < 100; i++) {
    const res = await fetch(base + '/healthz').catch(() => null)
    if (res?.ok) return
    await pause(250)
  }
  throw new Error('unhealthy')
}
await ready()
assert.equal((await api('/session')).setup, true, 'This smoke test requires a fresh, isolated volume')
const landing = await (await fetch(base)).text()
const asset = landing.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
assert.ok(asset)
assert.equal((await fetch(base + asset)).status, 200)
await api('/setup', { username: 'container-admin', password: randomBytes(24).toString('hex') })
const { id, pushKey } = await api('/monitors', {
  name: 'Container test',
  authorized: true,
  provider: 'heartbeat',
  intervalSec: 120,
})
await api('/push/' + pushKey, {}, 'POST')
await api('/plugins/monitor-tcp', { enabled: false }, 'PUT')
for (let i = 0; i < 50; i++) {
  if ((await api('/monitors/' + id)).status === 'UP') break
  await pause(100)
}
assert.equal((await api('/monitors/' + id)).status, 'UP')
const extra = await api('/monitors', { name: 'Release', provider: 'heartbeat', intervalSec: 3600 })
const batch = {
  ids: [extra.id],
  action: 'maintenance',
  window: { title: 'Maintenance smoke', durationSec: 900 },
}
assert.deepEqual(await api('/monitors/bulk', batch), { affected: 1 })
const muted = await api('/monitors/' + extra.id)
assert.equal(muted.status, 'MAINTENANCE')
execFileSync('docker', ['compose', 'restart', 'pulse'], { stdio: 'inherit' })
await ready()
assert.equal((await api('/session')).user.username, 'container-admin')
assert.equal((await api('/monitors/' + id)).status, 'UP')
assert.ok((await api('/monitors/' + id + '/results')).length >= 1)
assert.equal((await api('/plugins')).find((p) => p.id === 'monitor-tcp').enabled, false)
const persisted = await api('/monitors/' + extra.id)
assert.equal(persisted.status, 'MAINTENANCE')
assert.deepEqual(persisted.windows, muted.windows)
assert.deepEqual(await api('/monitors/bulk', { ids: batch.ids, action: 'end-maintenance' }), {
  affected: 1,
})
assert.equal((await api('/monitors/' + extra.id)).status, 'PENDING')
assert.deepEqual(await api('/monitors/' + extra.id + '/results'), [])
const logs = execFileSync('docker', ['compose', 'logs', '--no-color', 'pulse'], { encoding: 'utf8' })
assert.ok(logs.includes('server.stopped'))
assert.ok(!logs.includes(pushKey))
assert.ok(!logs.includes(cookie.split('=')[1]))
console.log(
  'PASS ' +
    (await api('/system')).database +
    ' health, setup, SPA, heartbeat, graceful restart, persisted user/session/monitor/plugin config, maintenance and early resume, log redaction',
)
