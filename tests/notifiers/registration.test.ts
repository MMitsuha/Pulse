import { describe, expect, it } from 'vitest'
import { mergeSecrets, parseFields, Problem, publicConfig } from '../../packages/sdk/src'
import { notifierPlugins } from '../../plugins/notifier-providers'
import { channels, configs, input, provider, providers, runtime, type Channel } from './fixtures'

it('registers all ten notifier IDs through independent Cordis plugins', () => {
  expect([...providers.keys()].sort()).toEqual([...channels].sort())
  expect(notifierPlugins.map((p) => p.id).sort()).toEqual(channels.map((id) => 'notifier-' + id).sort())
  for (const plugin of notifierPlugins) {
    expect(plugin.kind).toBe('notifier')
    expect(plugin.inject).toContain('providers')
  }
})

it('unloads only the selected channel, aborts its in-flight delivery and permits reactivation', async () => {
  const data = input('webhook')
  let started!: () => void
  const requested = new Promise<void>((resolve) => {
    started = resolve
  })
  data.network.request = async (_url, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('private-value')), { once: true })
      started()
    })
  const pending = provider('webhook').send(data)
  await requested
  try {
    await Promise.all([
      expect(pending).rejects.toThrow(/cancel|abort/i),
      runtime.configure('notifier-webhook', { enabled: false }),
    ])
    expect(providers.has('webhook')).toBe(false)
    expect(providers.size).toBe(channels.length - 1)
  } finally {
    await runtime.configure('notifier-webhook', { enabled: true })
  }
  expect(providers.has('webhook')).toBe(true)
})

const privateFields: Record<Channel, string[]> = {
  telegram: ['token', 'webhookSecret'],
  discord: ['url'],
  email: ['user', 'password'],
  webhook: ['url', 'token'],
  bark: ['deviceKey'],
  ntfy: ['topic', 'token'],
  gotify: ['token'],
  feishu: ['url', 'secret'],
  wecom: ['url'],
  dingtalk: ['url', 'secret'],
}

describe.each(channels)('%s configuration', (id) => {
  it('declares localized fields, capabilities and sensitive values', () => {
    const notifier = provider(id)
    expect(notifier.capabilities).toContain('text')
    expect(
      notifier.capabilities.every((capability) =>
        (id === 'telegram' ? ['text', 'buttons', 'update'] : ['text', 'markdown']).includes(capability),
      ),
    ).toBe(true)
    const { fields } = notifier
    const keys = fields.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const field of fields) {
      expect(field.label.zh.trim()).toBeTruthy()
      expect(field.label.en.trim()).toBeTruthy()
    }
    for (const key of privateFields[id]) {
      expect(fields.find((field) => field.key === key)).toMatchObject({ type: 'secret', secret: true })
    }
    const normalized = notifier.validate(configs[id])
    expect(Object.keys(normalized).every((key) => keys.includes(key))).toBe(true)
    expect(notifier.validate(normalized)).toEqual(normalized)
    expect(notifier.validate(parseFields(fields, configs[id]))).toEqual(normalized)
    const visible = publicConfig(fields, normalized)
    for (const key of privateFields[id]) expect(visible).not.toHaveProperty(key)
    expect(notifier.validate(mergeSecrets(fields, visible, normalized))).toEqual(normalized)
  })

  it('rejects missing required fields, unexpected settings and malformed values without echoing data', async () => {
    const notifier = provider(id)
    for (const field of notifier.fields.filter((f) => f.required)) {
      expect(() => notifier.validate({ ...configs[id], [field.key]: undefined })).toThrow()
      expect(() => notifier.validate({ ...configs[id], [field.key]: '   ' })).toThrow()
    }
    const config = { ...configs[id], 'private-extra-key': 'private-extra-value' }
    expect(() => notifier.validate(config)).toThrow(Problem)
    expect(() => notifier.validate(config)).toThrow(
      expect.objectContaining({ status: 400, field: undefined }),
    )
    await expect(notifier.send(input(id, { config }))).rejects.toThrow(/config/i)
    await expect(notifier.send(input(id, { config }))).rejects.not.toThrow(/private-extra/)
  })

  it('never leaks a cancellation reason to the delivery log', async () => {
    const signal = AbortSignal.abort(new Error('private-extra-value'))
    const pending = provider(id).send(input(id, { signal }))
    await expect(pending).rejects.toThrow(/cancel|abort/i)
    await expect(pending).rejects.not.toThrow('private-extra-value')
  })
})
