import { useState } from 'react'
import { Ban, KeyRound, Plus } from 'lucide-react'
import { allows, scopes, type Scope, type TokenSummary } from '@pulse/types'
import {
  CheckBox,
  CopyValue,
  Empty,
  Failure,
  Field,
  FormActions,
  Loading,
  Modal,
} from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { ApiError, invalidate, request, useData, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { ConfirmRemoval, useSubmission } from './common'

function useScopeLabels(): Record<Scope, string> {
  const { t } = useI18n()
  return {
    read: t('读取监控数据', 'Read monitoring data'),
    'monitors:write': t('管理监控', 'Manage monitors'),
    'incidents:write': t('处理故障', 'Manage incidents'),
    'alerts:write': t('管理告警', 'Manage alerts'),
    'status:write': t('管理状态页', 'Manage status pages'),
  }
}

function IssueToken({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const user = useUser()
  const labels = useScopeLabels()
  const [selected, setSelected] = useState<Scope[]>(['read'])
  const [issued, setIssued] = useState<string>()
  const action = useSubmission(onClose)
  if (issued)
    return (
      <Modal
        title={t('令牌已创建', 'Token created')}
        description={t(
          '令牌只在这里显示一次。请复制并妥善保管，关闭后无法再次查看。',
          'This token is shown once. Copy it to a secure location before closing.',
        )}
        onClose={onClose}
      >
        <CopyValue value={issued} />
        <Button onClick={onClose} className="justify-self-end">
          {t('完成', 'Done')}
        </Button>
      </Modal>
    )
  return (
    <Modal title={t('创建 API 令牌', 'Create API token')} onClose={action.dismiss}>
      <form
        className="stack"
        onSubmit={action.submit(async (fields) => {
          if (!selected.length)
            throw new ApiError(400, t('请至少选择一项权限', 'Select at least one scope'))
          const { value } = await request<{ value: string }>('/tokens', 'POST', {
            name: fields.get('name'),
            days: Number(fields.get('days')),
            scopes: selected,
          })
          setIssued(value)
          void invalidate('/tokens', '/audit')
        })}
      >
        <fieldset disabled={action.pending} className="stack">
          <Field label={t('令牌名称', 'Token name')}>
            <Input
              required
              name="name"
              autoComplete="off"
              maxLength={80}
              placeholder={t('例如，值班看板', 'On-call dashboard')}
            />
          </Field>
          <Field
            label={t('有效期（天）', 'Expires in (days)')}
            hint={t('有效期为 1 至 365 天。', 'Choose between 1 and 365 days.')}
          >
            <Input required type="number" name="days" min={1} max={365} step={1} defaultValue={30} />
          </Field>
          <fieldset className="min-w-0">
            <legend className="text-[13px] font-medium">{t('授权范围', 'Scopes')}</legend>
            <p className="subtle mt-1">
              {t(
                '只选择所需权限。写入权限不包含读取权限。',
                'Choose only what you need. Write scopes do not include read access.',
              )}
            </p>
            <div className="mt-3 divide-y rounded-lg border px-3">
              {scopes
                .filter((scope) => allows(user.role, scope))
                .map((scope) => (
                  <div className="py-2.5" key={scope}>
                    <CheckBox
                      checked={selected.includes(scope)}
                      onChange={(checked) =>
                        setSelected((old) =>
                          checked ? [...old, scope] : old.filter((s) => s !== scope),
                        )
                      }
                    >
                      <span className="spread min-w-0 flex-1 gap-x-3 gap-y-0.5">
                        {labels[scope]}
                        <code className="text-xs text-muted-foreground">{scope}</code>
                      </span>
                    </CheckBox>
                  </div>
                ))}
            </div>
          </fieldset>
        </fieldset>
        <Failure error={action.error} />
        <FormActions
          onClose={action.dismiss}
          pending={action.pending}
          label={t('创建令牌', 'Create token')}
        />
      </form>
    </Modal>
  )
}

export function Tokens() {
  const { t, lang } = useI18n()
  const { data, error } = useData<TokenSummary[]>('/tokens', true, 60000)
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<TokenSummary>()
  const labels = useScopeLabels()
  const fmt = new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  return (
    <section className="panel min-w-0">
      <div className="spread border-b p-5">
        <div>
          <h2 className="title">{t('个人 API 令牌', 'Personal API tokens')}</h2>
          <p className="subtle mt-1">
            {t(
              '每项集成使用独立令牌，便于单独吊销。',
              'Use a separate token for each integration so you can revoke access individually.',
            )}
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus />
          {t('创建令牌', 'Create token')}
        </Button>
      </div>
      {error ? (
        <div className="p-5">
          <Failure error={error} />
        </div>
      ) : !data ? (
        <Loading />
      ) : !data.length ? (
        <Empty
          icon={<KeyRound />}
          title={t('还没有 API 令牌', 'No API tokens yet')}
          description={t(
            '创建令牌，将所选权限授予脚本或其他应用。',
            'Create a token to grant specific access to a script or app.',
          )}
        />
      ) : (
        <div className="divide-y">
          {data.map((token) => {
            const expired = token.expiresAt <= Date.now()
            return (
              <article key={token.id} className="spread p-5">
                <div className="min-w-0">
                  <div className="row flex-wrap">
                    <h3 className="font-medium [overflow-wrap:anywhere]" id={'token-' + token.id}>
                      {token.name}
                    </h3>
                    {expired && <span className="chip">{t('已到期', 'Expired')}</span>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {token.scopes.map((scope) => (
                      <code key={scope} title={labels[scope]} className="chip">
                        {scope}
                      </code>
                    ))}
                  </div>
                  <div className="subtle mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      {t('创建于 ', 'Created ')}
                      {fmt.format(token.createdAt)}
                    </span>
                    <span>
                      {t('到期时间 ', expired ? 'Expired ' : 'Expires ')}
                      {fmt.format(token.expiresAt)}
                    </span>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  aria-describedby={'token-' + token.id}
                  onClick={() => setRemoving(token)}
                >
                  <Ban />
                  {t('吊销', 'Revoke')}
                </Button>
              </article>
            )
          })}
        </div>
      )}
      {creating && <IssueToken onClose={() => setCreating(false)} />}
      {removing && (
        <ConfirmRemoval
          title={t('吊销令牌', 'Revoke token')}
          name={removing.name}
          path={'/tokens/' + removing.id}
          description={t(
            '使用此令牌的请求将立即失去授权。吊销后无法恢复。',
            'Requests using this token will lose access immediately. Revocation is permanent.',
          )}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </section>
  )
}
