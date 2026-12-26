import { expect, it } from 'vitest'
import { configs, input, provider } from './fixtures'

function delivery(mode: 'edit' | 'replace', status: number, description: string) {
  const calls: string[] = []
  const recorded: number[] = []
  const removed: number[] = []
  const data = input('telegram', {
    config: { ...configs.telegram, mode },
    telegram: {
      monitorId: 'monitor',
      incidentId: 'incident',
      messageId: 12,
      closed: true,
      recovered: true,
      record: (id) => recorded.push(id),
      remove: (id) => removed.push(id),
    },
  })
  data.network.request = async (url) => {
    const method = url.split('/').at(-1)!
    calls.push(method)
    if (method === 'sendMessage')
      return { status: 200, headers: {}, body: '{"ok":true,"result":{"message_id":34}}' }
    return { status, headers: {}, body: JSON.stringify({ ok: false, description }) }
  }
  return { calls, recorded, removed, send: () => provider('telegram').send(data) }
}

it('accepts an unchanged edit or already deleted original only on HTTP 400', async () => {
  const unchanged = 'message is not modified'
  const gone = 'message to delete not found'
  const edit = delivery('edit', 400, unchanged)
  await edit.send()
  expect(edit.calls).toEqual(['editMessageText'])
  expect(edit.recorded).toEqual([12])
  const replace = delivery('replace', 400, gone)
  await replace.send()
  expect(replace.calls).toEqual(['deleteMessage', 'sendMessage'])
  expect(replace.removed).toEqual([12])
  expect(replace.recorded).toEqual([34])
  for (const failed of [delivery('edit', 503, unchanged), delivery('replace', 503, gone)]) {
    await expect(failed.send()).rejects.toThrow('Notification rejected by provider (code 503)')
    expect(failed.calls).toHaveLength(1)
    expect(failed.recorded).toEqual([])
    expect(failed.removed).toEqual([])
  }
})
