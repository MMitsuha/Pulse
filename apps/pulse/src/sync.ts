import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { apiOrigin } from './client'
import { execute, namespacePattern } from './collectors'
const args = process.argv.slice(2)
async function main() {
  const server = apiOrigin(),
    token = process.env.PULSE_TOKEN
  if (!token) throw Error()
  delete process.env.PULSE_TOKEN
  const apply = args.includes('--apply')
  const watch = args.includes('--watch')
  const namespace = process.env.PULSE_SYNC_NAMESPACE
  const revision = process.env.PULSE_GIT_REVISION
  const request = async (path: string, data?: object) => {
    const r = await fetch(server + '/monitors/' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
    })
    if (!r.ok) {
      console.error('Sync API rejected request', r.status)
      throw Error()
    }
    return r.json() as Promise<{
      yaml: string
      fingerprint: string
      changes: { action: string; name: string; fields: object }[]
      affected: number
    }>
  }
  if (args.includes('--export')) {
    process.stdout.write((await request('export')).yaml)
    return
  }
  const file = args.find((a) => !a.startsWith('--'))
  if (!file && !namespace) throw Error()
  for (;;) {
    try {
      let yaml: string
      if (namespace) {
        if (!namespacePattern.test(namespace)) throw Error()
        const raw = await execute('kubectl', [
          'get',
          'pulsemonitors.pulse.ksora.dev',
          '--namespace',
          namespace,
          '-o',
          'json',
          '--request-timeout=15s',
        ])
        const data = JSON.parse(raw) as { items: { metadata: { name: string }; spec: object }[] }
        yaml = JSON.stringify(
          data.items.map((m) => ({
            apiVersion: 'pulse/v1',
            kind: 'Monitor',
            metadata: { name: m.metadata.name, key: namespace + '/' + m.metadata.name },
            spec: m.spec,
          })),
        )
      } else yaml = await readFile(file!, 'utf8')
      if (yaml !== '[]') {
        const plan = await request('plan', { yaml, revision })
        if (!watch || plan.affected)
          console.log(
            JSON.stringify({ mode: apply ? 'apply' : 'dry-run', revision, changes: plan.changes }),
          )
        if (apply && plan.affected) {
          const result = await request('apply', {
            yaml,
            revision,
            authorized: true,
            fingerprint: plan.fingerprint,
          })
          console.log(JSON.stringify({ applied: result.affected }))
        }
      }
    } catch {
      if (!watch) throw Error()
      console.error('Reconciliation failed. Will retry.')
    }
    if (!watch) break
    await delay(60000)
  }
}
main().catch(() => {
  console.error('Check PULSE_SERVER, PULSE_TOKEN and YAML file or PULSE_SYNC_NAMESPACE.')
  process.exitCode = 1
})
