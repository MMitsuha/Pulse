import { TelegramBindings, WebhookControl } from './telegram'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Cable, CheckCircle, Send, Pencil, Trash2, Plus, PauseCircle, ChevronRight } from 'lucide-react'
import type { NotificationChannel as Channel, ProviderInfo, Config } from '@pulse/types'
import { useI18n } from '../../lib/i18n'
import { canKeepData, useData, request, invalidate, useProviders, useUser } from '../../lib/api'
import {
  Field,
  Modal,
  CheckBox,
  FormActions,
  Failure,
  Loading,
  Empty,
  IconButton,
} from '../../components/common'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { DeleteItem } from '../../components/confirm'
import { SchemaForm, fieldValues, fieldDefaults } from '../../components/schema-form'
import { NetworkSettings, networkDraft, networkValues, validNetwork } from './network'

function ChannelEditor({
  item,
  providers,
  close,
}: {
  item?: Channel
  providers: ProviderInfo[]
  close: () => void
}) {
  const { t } = useI18n()
  const [provider, setProvider] = useState(
    providers.find((p) => p.id === item?.provider) ?? providers[0],
  )
  const [config, setConfig] = useState<Config>(() => fieldDefaults(provider?.fields ?? [], item?.config))
  const [network, setNetwork] = useState(() => networkDraft(item?.network))
  const [clear, setClear] = useState<string[]>([])
  const [enabled, setEnabled] = useState(item?.enabled ?? true)
  const save = useMutation({
    mutationFn: async (name: string) =>
      request(item ? '/channels/' + item.id : '/channels', item ? 'PUT' : 'POST', {
        provider: provider.id,
        name,
        enabled,
        config: fieldValues(provider.fields, config),
        clearSecrets: clear,
        network: provider.networkTarget ? networkValues(network) : undefined,
      }),
    onSuccess: async () => {
      await invalidate('/channels')
      close()
    },
  })
  return (
    <Modal
      title={item ? t('编辑渠道', 'Edit channel') : t('添加通知渠道', 'Add notification channel')}
      onClose={close}
      wide
      fixedActions={!!provider && (!item || provider.id === item.provider)}
    >
      {!provider || (item && provider.id !== item.provider) ? (
        <p>{t('请先启用对应的通知插件。', 'Enable the corresponding notification plugin first.')}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (save.isPending || !validNetwork(network)) return
            save.mutate(String(new FormData(e.currentTarget).get('name')))
          }}
          className="flex min-h-0 flex-col"
        >
          <div className="stack min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-5">
            <div className="grid-fields">
              <Field label={t('渠道名称', 'Channel name')}>
                <Input
                  name="name"
                  required
                  maxLength={120}
                  autoFocus
                  defaultValue={item?.name}
                  placeholder={t('例如，值班组', 'e.g. On-call team')}
                />
              </Field>
              <Field label={t('渠道类型', 'Channel type')}>
                <select
                  disabled={!!item}
                  value={provider.id}
                  className="control"
                  onChange={(e) => {
                    const next = providers.find((p) => p.id === e.target.value)!
                    setNetwork(networkDraft())
                    setClear([])
                    save.reset()
                    setProvider(next)
                    setConfig(fieldDefaults(next.fields))
                  }}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="row flex-wrap">
              {provider.capabilities?.map((c) => (
                <span className="chip" key={c}>
                  {
                    {
                      text: t('纯文本', 'Text'),
                      markdown: 'Markdown',
                      rich: t('富文本', 'Rich text'),
                      buttons: t('交互按钮', 'Buttons'),
                      update: t('消息更新', 'Updates'),
                    }[c]
                  }
                </span>
              ))}
            </div>
            <SchemaForm
              key={provider.id}
              fields={
                provider.id === 'telegram'
                  ? provider.fields.filter((f) => f.key !== 'bindings')
                  : provider.fields
              }
              values={config}
              set={(next) => {
                if (item && provider.fields.some((f) => f.destination && next[f.key] !== config[f.key]))
                  setNetwork(networkDraft())
                setConfig(next)
              }}
              stored={item?.configuredSecrets}
              clear={clear}
              onClear={setClear}
            />
            {provider.id === 'telegram' && <TelegramBindings config={config} set={setConfig} />}
            <CheckBox checked={enabled} onChange={setEnabled}>
              {t('启用此渠道', 'Enable this channel')}
            </CheckBox>
            {item && (
              <p className="subtle">
                {t(
                  '密钥留空保留原值。更换服务器后，请重新核对密钥和网络设置。',
                  'Leave secrets blank to keep them. Review credentials and network settings after changing servers.',
                )}
              </p>
            )}
            {provider.networkTarget && (
              <NetworkSettings key={'network-' + provider.id} draft={network} set={setNetwork} />
            )}
          </div>
          {save.error && (
            <div className="px-4 pb-3 sm:px-5">
              <Failure error={save.error} />
            </div>
          )}
          <FormActions
            className="mt-0 shrink-0 px-4 py-3 sm:px-5"
            onClose={close}
            pending={save.isPending}
            disabled={!validNetwork(network)}
          />
        </form>
      )}
    </Modal>
  )
}
export function Channels({ openLog }: { openLog: () => void }) {
  const { t } = useI18n()
  const user = useUser()
  const admin = user.role === 'admin'
  const { data, error } = useData<Channel[]>('/channels')
  const providers = useProviders()
  const [editor, setEditor] = useState<Channel | null>()
  const [remove, setRemove] = useState<Channel>()
  const test = useMutation({
    mutationFn: (id: string) => request('/channels/' + id + '/test', 'POST', {}),
    onSuccess: () => invalidate('/deliveries'),
  })
  const failure = error ?? providers.error
  if (!data || !providers.data || !canKeepData(failure))
    return failure ? <Failure error={failure} /> : <Loading />
  return (
    <div className="stack">
      <div className="spread">
        <p className="subtle">{t('共 ' + data.length + ' 个渠道', data.length + ' channels')}</p>
        {admin && (
          <Button onClick={() => setEditor(null)}>
            <Plus />
            {t('添加渠道', 'Add channel')}
          </Button>
        )}
      </div>
      <Failure error={failure ?? test.error} />
      {test.isSuccess && (
        <div className="spread rounded-lg border bg-muted px-4 py-2 text-[13px]" role="status">
          <span>{t('测试消息已入队。', 'Test queued.')}</span>
          <Button size="sm" variant="ghost" onClick={openLog}>
            {t('查看投递记录', 'View delivery log')}
            <ChevronRight />
          </Button>
        </div>
      )}
      {!data.length ? (
        <section className="panel">
          <Empty icon={<Cable />} title={t('尚未添加通知渠道', 'No notification channels')} />
        </section>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {data.map((item) => {
            const provider = providers.data.notifiers.find((p) => p.id === item.provider)
            const available = item.enabled && (!admin || !!provider)
            return (
              <section key={item.id} className="panel stack p-5">
                <div className="spread">
                  <div className="row min-w-0 gap-3">
                    <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-tint text-[var(--chart)]">
                      <Cable size={17} />
                    </div>
                    <div className="min-w-0">
                      <h2 className="truncate font-semibold">{item.name}</h2>
                      <div className="subtle">{provider?.name ?? item.provider}</div>
                    </div>
                  </div>
                  <span
                    className="row text-xs"
                    style={{ color: available ? 'var(--success)' : 'var(--muted-foreground)' }}
                  >
                    {available ? <CheckCircle size={14} /> : <PauseCircle size={14} />}
                    {available
                      ? t('已启用', 'Enabled')
                      : !item.enabled
                        ? t('已禁用', 'Disabled')
                        : t('插件未启用', 'Plugin off')}
                  </span>
                </div>
                {admin &&
                  item.provider === 'telegram' &&
                  available &&
                  item.configuredSecrets.includes('webhookSecret') && <WebhookControl id={item.id} />}
                {admin && (
                  <div className="spread border-t pt-3">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!available || test.isPending}
                      onClick={() => test.mutate(item.id)}
                    >
                      <Send />
                      {t('测试发送', 'Send test')}
                    </Button>
                    <div className="row">
                      <IconButton label={t('编辑渠道', 'Edit channel')} onClick={() => setEditor(item)}>
                        <Pencil />
                      </IconButton>
                      <IconButton
                        label={t('删除渠道', 'Delete channel')}
                        onClick={() => setRemove(item)}
                      >
                        <Trash2 />
                      </IconButton>
                    </div>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
      {editor !== undefined && (
        <ChannelEditor
          providers={providers.data.notifiers}
          item={editor ?? undefined}
          close={() => setEditor(undefined)}
        />
      )}
      {remove && (
        <DeleteItem
          path={'/channels/' + remove.id}
          name={remove.name}
          onClose={() => setRemove(undefined)}
        />
      )}
    </div>
  )
}
