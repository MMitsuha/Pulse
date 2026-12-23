import { once } from 'node:events'
import { WebSocket } from 'ws'
import { expect, it } from 'vitest'
import { fixture, credentials } from './helpers/app'
it('signing out on one device leaves the other live dashboard connected', async () => {
  const f = await fixture()
  const clients: WebSocket[] = []
  try {
    await f.setup()
    async function dashboard() {
      const client = new WebSocket(f.base.replace('http:', 'ws:') + '/api/live', {
        headers: { cookie: f.cookie, origin: f.base },
      })
      clients.push(client)
      await once(client, 'message')
      return client
    }
    const first = await dashboard()
    await f.api('/login', 'POST', credentials)
    const second = await dashboard()
    const closing = once(second, 'close')
    await f.api('/logout', 'POST', {})
    expect((await closing)[0]).toBe(1008)
    expect(first.readyState).toBe(WebSocket.OPEN)
    const message = once(first, 'message')
    f.app.ctx.get('bus')!.emit('changed', 'overview')
    expect(JSON.parse(String((await message)[0]))).toMatchObject({
      type: 'invalidate',
      topic: 'overview',
    })
  } finally {
    for (const client of clients) client.terminate()
    await f.close()
  }
})
