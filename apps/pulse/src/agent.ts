import { setTimeout as delay } from 'node:timers/promises'
import { snapshotSchema } from '@pulse/types'
import { collect } from './collectors'
import { apiOrigin } from './client'

async function main() {
  const once = process.argv.includes('--once')
  const token = process.env.PULSE_AGENT_TOKEN
  if (!token || !/^[-\w]{43}$/.test(token)) throw Error('invalid token')
  const endpoint = apiOrigin() + '/agents/report'
  // Children (docker, kubectl, systemctl) never need the Pulse token.
  delete process.env.PULSE_AGENT_TOKEN
  await delay(200)
  for (;;) {
    const start = Date.now()
    let interval = 30
    try {
      const snapshot = snapshotSchema.parse(await collect())
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ token, ...snapshot }),
      })
      if (response.status === 401) {
        console.error('Agent token was rejected')
        process.exitCode = 1
        return
      }
      if (!response.ok) throw Error('report rejected')
      const receipt = (await response.json()) as {
        intervalSec: number
        accepted: boolean
        created: number
      }
      if (
        !receipt.accepted ||
        !Number.isInteger(receipt.intervalSec) ||
        receipt.intervalSec < 10 ||
        receipt.intervalSec > 3600
      )
        throw Error('invalid response')
      interval = receipt.intervalSec
      if (once || snapshot.errors?.length)
        console.log(
          JSON.stringify({
            accepted: true,
            resources: snapshot.resources.length,
            discovered: receipt.created,
            errors: snapshot.errors,
          }),
        )
    } catch {
      console.error('Agent collection or reporting failed')
      if (once) {
        process.exitCode = 1
        return
      }
    }
    if (once) return
    await delay(Math.max(1000, interval * 1000 - (Date.now() - start)))
  }
}
main().catch(() => {
  console.error('Check PULSE_SERVER and PULSE_AGENT_TOKEN')
  process.exitCode = 1
})
