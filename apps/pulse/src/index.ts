import { resolve } from 'node:path'
import { logJson } from '@pulse/server'
import { createApp, type App } from './app'

async function main() {
  const env = process.env
  const port = Number(env.PORT ?? 3001)
  const origins = env.PULSE_ORIGIN?.split(',')
    .filter((v) => v.trim())
    .map((v) => new URL(v.trim()).origin)
  if (
    origins?.length &&
    (!origins.every((v) => /^https?:\/\//.test(v)) ||
      origins.some((v) => v.split(':')[0] !== origins[0].split(':')[0]))
  )
    throw new Error('invalid_origin')
  const origin = origins?.join(',') || undefined
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid_port')
  let app: App | undefined
  try {
    app = await createApp({
      directory: resolve(env.PULSE_DATA_DIR || 'data'),
      databaseUrl: env.DATABASE_URL,
      webDirectory: env.PULSE_WEB_DIR,
      masterKey: env.PULSE_MASTER_KEY,
      publicOrigin: origin,
      setupCode: env.PULSE_SETUP_CODE,
      allowedHosts: env.PULSE_PRIVATE_HOSTS?.split(','),
      telegramFakeIp: env.PULSE_TELEGRAM_FAKE_IP === 'true',
    })
    await app.listen(port, env.HOST || '127.0.0.1')
    logJson('info', 'server.ready', { port, dialect: app.ctx.get('db')!.dialect })
  } catch (error) {
    await app?.stop()
    throw error
  }
  let closing = false
  async function shutdown() {
    if (closing) return
    closing = true
    logJson('info', 'server.stopping')
    const limit = setTimeout(() => process.exit(1), 30000)
    limit.unref()
    try {
      await app?.stop()
      logJson('info', 'server.stopped')
    } catch (error) {
      logJson('error', 'server.shutdown_failed', { error })
      process.exitCode = 1
    }
    // The unrefed guard only fires if an extension left an active handle behind.
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
main().catch((error) => {
  logJson('error', 'server.start_failed', { error })
  process.exitCode = 1
})
