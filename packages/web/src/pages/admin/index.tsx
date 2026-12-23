import { useState } from 'react'
import { Heading, PageTabs } from '../../components/common'
import { useI18n } from '../../lib/i18n'
import { useUser } from '../../lib/api'
import { Account } from './account'
import { Backups } from './backups'
import { Tokens } from './tokens'
import { Audit, Users } from './users'

export { Plugins } from './plugins'

export function Settings() {
  const { t } = useI18n()
  const user = useUser()
  const [tab, setTab] = useState('account')
  const items: [string, string][] = [
    ['account', t('个人设置', 'Account')],
    ['tokens', t('API 令牌', 'API tokens')],
  ]
  if (user.role === 'admin')
    items.push(
      ['users', t('用户管理', 'Users')],
      ['audit', t('审计日志', 'Audit log')],
      ['backups', t('备份与恢复', 'Backups')],
    )
  const active = items.some(([id]) => id === tab) ? tab : 'account'
  return (
    <>
      <Heading title={t('设置', 'Settings')} />
      <PageTabs value={active} items={items} onChange={setTab} />
      {active === 'account' && <Account />}
      {active === 'tokens' && <Tokens />}
      {active === 'users' && <Users />}
      {active === 'audit' && <Audit />}
      {active === 'backups' && <Backups />}
    </>
  )
}
