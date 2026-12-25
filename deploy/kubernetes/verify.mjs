import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

async function fetchWithTimeout(url, timeoutMs = 5000) {
  return fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
}

export async function verifyLive(lanHost, { timeoutMs = 120_000, pause = () => wait(3000) } = {}) {
  if (!lanHost) throw new Error('Missing PULSE_LAN_HOST for live verification')
  const baseUrl = `https://${lanHost}`
  const deadline = Date.now() + timeoutMs
  let lastError

  while (Date.now() < deadline) {
    try {
      const health = await fetchWithTimeout(`${baseUrl}/healthz`)
      if (!health.ok) throw new Error(`/healthz returned HTTP ${health.status}`)
      const body = await health.json()
      if (body?.status !== 'ok') throw new Error(`Unexpected /healthz payload: ${JSON.stringify(body)}`)

      const index = await fetchWithTimeout(`${baseUrl}/`)
      if (!index.ok) throw new Error(`/ returned HTTP ${index.status}`)
      const html = await index.text()
      const assetMatch = html.match(/\/assets\/[A-Za-z0-9_.-]+\.js/)
      if (!assetMatch) throw new Error('Expected built JS asset reference in index.html')

      const asset = await fetchWithTimeout(`${baseUrl}${assetMatch[0]}`)
      if (!asset.ok) throw new Error(`Asset ${assetMatch[0]} returned HTTP ${asset.status}`)
      return { baseUrl, asset: assetMatch[0] }
    } catch (error) {
      lastError = error
    }
    await pause()
  }
  throw lastError ?? new Error('Live verification timed out')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const targetFile = process.argv[2]
  const target = targetFile ? JSON.parse(readFileSync(targetFile, 'utf8')) : {}
  const lanHost = target.lanHost || process.env.PULSE_LAN_HOST?.trim()
  const result = await verifyLive(lanHost)
  console.log(`Verified HTTPS healthz and web bundle on ${result.baseUrl} (${result.asset})`)
}
