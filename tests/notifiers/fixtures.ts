import type { Config, Network, SendInput } from '@pulse/sdk'
import { afterAll } from 'vitest'
import { createRuntime, registryPlugin } from '../../packages/core/src'
import { notifierPlugins } from '../../plugins/notifier-providers'

export const runtime = createRuntime(() => {})
afterAll(() => runtime.stop())
await runtime.install(registryPlugin)
for (const plugin of notifierPlugins) await runtime.install(plugin)
export const providers = runtime.ctx.get('providers')!.notifiers

export const configs = {
  telegram: { token: '123456:fake-bot-token-from-test-fixture', chatId: '-100123456' },
  discord: { url: 'https://discord.com/api/webhooks/123456789012345678/test-webhook-token-only' },
  email: {
    host: 'smtp.example.test',
    from: 'pulse@example.test',
    to: 'oncall@example.test',
    user: 'fixture',
    password: 'test-only',
  },
  webhook: { url: 'https://receiver.example.test/hooks?id=private', token: 'test-token' },
  bark: { deviceKey: 'fixture-only-device-key' },
  ntfy: { topic: 'test-only-topic', token: 'test-token' },
  gotify: { server: 'https://gotify.example.test/prefix/', token: 'test-token' },
  feishu: { url: 'https://open.feishu.cn/open-apis/bot/v2/hook/00000000-0000-0000-0000-000000000001' },
  wecom: {
    url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-0000-0000-000000000002',
  },
  dingtalk: { url: 'https://oapi.dingtalk.com/robot/send?access_token=not-a-real-access-token' },
} satisfies Record<string, Config>

export type Channel = keyof typeof configs
export const channels = Object.keys(configs) as Channel[]

export function provider(id: Channel) {
  const notifier = providers.get(id)
  if (!notifier) throw new Error(`Missing notifier ${id}`)
  return notifier
}

export const message: SendInput['message'] = {
  title: '入口服务',
  body: 'Health check failed',
  severity: 'Critical',
  format: 'text',
  idempotencyKey: 'delivery:test-01',
}

export function input(id: Channel, overrides: Partial<SendInput> = {}): SendInput {
  const network: Network = {
    async resolve() {
      throw new Error('Unexpected DNS')
    },
    async request() {
      throw new Error('Unexpected HTTP')
    },
  }
  return {
    config: configs[id],
    message,
    signal: new AbortController().signal,
    network,
    ...overrides,
  }
}
