import { useState } from 'react'
import { History, Trash2, UserPlus } from 'lucide-react'
import { accountSchema, type AuditEntry, type Role, type User } from '@pulse/types'
import { Empty, Failure, Field, FormActions, IconButton, Loading, Modal } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input, SearchBox } from '../../components/ui/input'
import { ApiError, invalidate, request, useData, useUser } from '../../lib/api'
import { roleLabels, useI18n } from '../../lib/i18n'
import { ConfirmRemoval, Refresh, RoleBadge, useSubmission } from './common'

function CreateUser({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const action = useSubmission(onClose)
  const [role, setRole] = useState<Role>('viewer')
  const description = {
    viewer: t('只能查看监控和故障等数据。', 'Can view monitoring and incident data.'),
    operator: t(
      '可以管理监控、故障、告警和状态页。',
      'Can manage monitors, incidents, alerts and status pages.',
    ),
    admin: t(
      '拥有所有权限，包括用户、通知渠道、插件和备份管理。',
      'Full access, including user, channel, plugin and backup management.',
    ),
  }
  const usernameHint = t(
    '2 至 64 个字符，可使用字母、数字和 _ . @ -。',
    'Use 2 to 64 letters, numbers or the characters _ . @ -',
  )
  return (
    <Modal title={t('创建用户', 'Create user')} onClose={action.dismiss}>
      <form
        className="stack"
        onSubmit={action.submit(async (fields) => {
          const username = accountSchema.shape.username.safeParse(fields.get('username'))
          if (!username.success) throw new ApiError(400, usernameHint)
          await request('/users', 'POST', {
            username: username.data,
            role,
            password: fields.get('password'),
          })
          await invalidate('/users', '/audit')
          onClose()
        })}
      >
        <fieldset disabled={action.pending} className="stack">
          <Field label={t('用户名', 'Username')} hint={usernameHint}>
            <Input
              name="username"
              required
              minLength={2}
              maxLength={64}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field
            label={t('初始密码', 'Initial password')}
            hint={t(
              '请使用 12 至 256 个字符，通过安全渠道交给新用户。',
              'Use 12 to 256 characters and share securely with the new user.',
            )}
          >
            <Input
              name="password"
              type="password"
              required
              minLength={12}
              maxLength={256}
              autoComplete="new-password"
            />
          </Field>
          <Field label={t('角色', 'Role')} hint={description[role]}>
            <select className="control" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {Object.entries(roleLabels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label[lang]}
                </option>
              ))}
            </select>
          </Field>
        </fieldset>
        <Failure error={action.error} />
        <FormActions
          onClose={action.dismiss}
          pending={action.pending}
          label={t('创建用户', 'Create user')}
        />
      </form>
    </Modal>
  )
}

export function Users() {
  const { t } = useI18n()
  const current = useUser()
  const { data, error } = useData<User[]>('/users')
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<User>()
  return (
    <section className="panel">
      <div className="spread border-b p-5">
        <div>
          <h2 className="title">{t('用户管理', 'User management')}</h2>
          <p className="subtle mt-1">
            {t('管理可访问此实例的账户。', 'Manage the accounts with access to this instance.')}
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <UserPlus />
          {t('创建用户', 'Create user')}
        </Button>
      </div>
      {error ? (
        <div className="p-5">
          <Failure error={error} />
        </div>
      ) : !data ? (
        <Loading />
      ) : (
        <ul className="divide-y px-5">
          {data.map((user) => (
            <li key={user.id} className="row gap-3 py-4">
              <span
                aria-hidden
                className="grid size-9 shrink-0 place-items-center rounded-full border bg-sidebar font-medium"
              >
                {Array.from(user.username)[0].toUpperCase()}
              </span>
              <div className="row min-w-0 flex-1 flex-wrap">
                <span className="font-medium [overflow-wrap:anywhere]">{user.username}</span>
                {user.id === current.id && <span className="subtle">{t('本人', 'You')}</span>}
              </div>
              <RoleBadge role={user.role} />
              {user.id !== current.id ? (
                <IconButton
                  label={t('删除用户', 'Delete user') + ' · ' + user.username}
                  className="text-destructive"
                  onClick={() => setRemoving(user)}
                >
                  <Trash2 />
                </IconButton>
              ) : (
                <span className="w-8 shrink-0" />
              )}
            </li>
          ))}
        </ul>
      )}
      {creating && <CreateUser onClose={() => setCreating(false)} />}
      {removing && (
        <ConfirmRemoval
          title={t('删除用户', 'Delete user')}
          name={removing.username}
          path={'/users/' + removing.id}
          onClose={() => setRemoving(undefined)}
          description={t(
            '账户及其所有会话和 API 令牌将永久删除。',
            'This permanently deletes the account, all its sessions and all its API tokens.',
          )}
        />
      )}
    </section>
  )
}

export function Audit() {
  const { t, time } = useI18n()
  const log = useData<AuditEntry[]>('/audit', true, 30000)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const actions: Record<string, string> = {
    setup: t('初始化实例', 'Instance setup'),
    login: t('登录', 'Sign in'),
    login_denied: t('登录失败', 'Failed sign-in'),
  }
  const rows = log.data?.filter((row) =>
    [row.actor, row.action, row.resource, actions[row.action]].join(' ').toLowerCase().includes(query),
  )
  return (
    <section className="stack">
      <div className="spread">
        <div>
          <h2 className="title">{t('审计日志', 'Audit log')}</h2>
          <p className="subtle mt-1">
            {t('最近 200 条记录，按时间倒序排列。', 'The 200 most recent entries, newest first.')}
          </p>
        </div>
        <Refresh busy={log.isFetching} onClick={() => void log.refetch()} />
      </div>
      <SearchBox
        label={t('搜索操作人、操作或资源', 'Search actors, actions or resources')}
        value={search}
        set={setSearch}
      />
      {log.error ? (
        <Failure error={log.error} />
      ) : !rows ? (
        <Loading />
      ) : !rows.length ? (
        <Empty
          icon={<History />}
          title={query ? t('没有匹配的记录', 'No matching entries') : t('还没有记录', 'No entries yet')}
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[
                  t('时间', 'Time'),
                  t('操作人', 'Actor'),
                  t('操作', 'Action'),
                  t('资源', 'Resource'),
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="text-[13px] whitespace-nowrap text-muted-foreground">{time(row.at)}</td>
                  <td className="max-w-48 min-w-24 font-medium [overflow-wrap:anywhere]">{row.actor}</td>
                  <td className="min-w-48">
                    <code className="text-xs">{actions[row.action] ?? row.action}</code>
                  </td>
                  <td className="min-w-36">
                    <code className="text-xs text-muted-foreground">{row.resource || '—'}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
