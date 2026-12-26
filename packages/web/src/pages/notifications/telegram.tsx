import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { X } from 'lucide-react'
import type { User, Config } from '@pulse/types'
import { useData, request } from '../../lib/api'
import { roleLabels, useI18n } from '../../lib/i18n'
import { Failure, IconButton, Field } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'

export function TelegramBindings({ config, set }: { config: Config; set: (c: Config) => void }) {
  const { t, lang } = useI18n()
  const { data, error } = useData<User[]>('/users')
  const [chat, setChat] = useState('')
  const [account, setAccount] = useState('')
  const bindings = (config.bindings ?? {}) as Record<string, string>
  const entries = Object.entries(bindings)
  const usernames = new Map(data?.map((u) => [u.id, u.username]))
  const loading = !data && !error
  const unavailable = loading ? t('加载中', 'Loading') : t('账户不可用', 'Account unavailable')
  return (
    <details className="rounded-lg border p-3">
      <summary className="font-medium">
        {t('Telegram 交互权限', 'Telegram interaction access')} · {entries.length}
      </summary>
      <div className="stack mt-3">
        <p className="subtle">
          {t(
            '配置数字聊天 ID、控制台 HTTPS 来源和校验密钥。绑定后保存渠道，并在渠道卡片注册 Webhook。只读用户只能查询状态。',
            'Set a numeric chat ID, console HTTPS origin and webhook secret. Save bindings, then register the webhook on the channel card. Viewers can only read status.',
          )}
        </p>
        <div className="grid-fields">
          <Field label={t('Telegram 用户 ID', 'Telegram user ID')}>
            <Input value={chat} inputMode="numeric" onChange={(e) => setChat(e.target.value.trim())} />
          </Field>
          <Field label={t('Pulse 账户', 'Pulse account')}>
            <select
              className="control"
              value={account}
              disabled={!data}
              onChange={(e) => setAccount(e.target.value)}
            >
              <option value="">{data ? t('选择用户', 'Choose user') : unavailable}</option>
              {account && !usernames.has(account) && (
                <option value={account} disabled>
                  {unavailable}
                </option>
              )}
              {data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username} · {roleLabels[u.role][lang]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Button
          size="sm"
          type="button"
          variant="outline"
          disabled={
            !usernames.has(account) || !/^[1-9]\d{0,15}$/.test(chat) || Object.hasOwn(bindings, chat)
          }
          onClick={() => {
            set({ ...config, bindings: { ...bindings, [chat]: account } })
            setChat('')
            setAccount('')
          }}
        >
          {t('绑定用户', 'Bind user')}
        </Button>
        {entries.map(([id, value]) => (
          <div key={id} className="spread">
            <span className="break-all">
              {id} → {usernames.get(value) ?? unavailable}
            </span>
            <IconButton
              label={t('移除绑定 ', 'Remove binding ') + id}
              onClick={() => {
                const next = { ...bindings }
                delete next[id]
                set({ ...config, bindings: Object.keys(next).length ? next : undefined })
              }}
            >
              <X />
            </IconButton>
          </div>
        ))}
        <Failure error={error} />
      </div>
    </details>
  )
}

export function WebhookControl({ id }: { id: string }) {
  const { t } = useI18n()
  const op = useMutation({
    mutationFn: (enable: boolean) =>
      request<{ enabled: boolean }>('/channels/' + id + '/telegram-webhook', 'POST', { enable }),
  })
  return (
    <div className="stack gap-1">
      <div className="row flex-wrap">
        {[true, false].map((enable) => (
          <Button
            type="button"
            key={String(enable)}
            aria-describedby={'channel-' + id}
            size="sm"
            variant="outline"
            disabled={op.isPending}
            onClick={() => {
              if (
                window.confirm(
                  enable
                    ? t(
                        'Telegram 机器人仅允许一个 Webhook。将替换此机器人的已有回调，继续吗？',
                        'Replace this bot’s current webhook?',
                      )
                    : t('确定注销此机器人的 Webhook？', 'Remove this bot’s webhook?'),
                )
              )
                op.mutate(enable)
            }}
          >
            {enable ? t('注册 Webhook', 'Register webhook') : t('注销 Webhook', 'Remove webhook')}
          </Button>
        ))}
      </div>
      {op.data && (
        <p role="status" className="subtle">
          {op.data.enabled ? t('已注册', 'Registered') : t('已注销', 'Removed')}
        </p>
      )}
      <Failure error={op.error} />
    </div>
  )
}
