import { setTimeout as delay } from 'node:timers/promises'
import { createRegionalProbe } from './regional'

async function main() {
  const env = process.env
  const agent = await createRegionalProbe({
    server: env.PULSE_SERVER ?? '',
    token: env.PULSE_PROBE_TOKEN ?? '',
    provider: env.PULSE_PROBE_PROVIDER ?? 'http',
    config: JSON.parse(env.PULSE_PROBE_CONFIG ?? '{}'),
    allowedHosts: env.PULSE_PROBE_ALLOWED_HOSTS?.split(',').filter(Boolean),
  })
  const controller = new AbortController()
  const { signal } = controller
  process.once('SIGTERM', () => controller.abort())
  process.once('SIGINT', () => controller.abort())
  const once = process.argv.includes('--once')
  try {
    while (!signal.aborted) {
      let waitMs = 15000
      try {
        const response = await agent.run(signal)
        waitMs = response.waitMs
        if (once) console.log('accepted' in response ? 'Report accepted' : 'No check due')
      } catch (error) {
        if (signal.aborted) break
        const key =
          error instanceof Error && /^control_http_\d{3}$/.test(error.message)
            ? error.message
            : 'probe_failed'
        console.error(key)
        if (once || key === 'control_http_401') {
          process.exitCode = 1
          break
        }
      }
      if (once) break
      try {
        await delay(Math.max(1000, waitMs), undefined, { signal })
      } catch (error) {
        if (!signal.aborted) throw error
      }
    }
  } finally {
    await agent.close()
  }
}

main().catch(() => {
  console.error('Probe initialization failed. Verify server, provider, token and target settings.')
  process.exitCode = 1
})
