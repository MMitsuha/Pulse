import { useState } from 'react'
import { useI18n } from '../../lib/i18n'
import { Heading, PageTabs } from '../../components/common'
import { Channels } from './channels'
import { Templates } from './templates'
import { Deliveries } from './deliveries'

export function Notifications() {
  const { t } = useI18n()
  const [tab, setTab] = useState('channels')
  return (
    <>
      <Heading title={t('通知', 'Notifications')} />
      <PageTabs
        value={tab}
        onChange={setTab}
        items={[
          ['channels', t('通知渠道', 'Channels')],
          ['templates', t('消息模板', 'Templates')],
          ['deliveries', t('投递记录', 'Delivery log')],
        ]}
      />
      {tab === 'channels' ? (
        <Channels openLog={() => setTab('deliveries')} />
      ) : tab === 'templates' ? (
        <Templates />
      ) : (
        <Deliveries />
      )}
    </>
  )
}
