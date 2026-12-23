import { useParams, Link } from '@tanstack/react-router'
import type { Navigation, ExtensionPage } from '@pulse/types'
import { useData, useUser } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Heading, Loading, Failure } from '../components/common'
export function Extension() {
  const { path } = useParams({ strict: false })
  const { t, lang } = useI18n()
  const { data, error } = useData<ExtensionPage & Navigation>('/extensions/' + path, true, 30000)
  const admin = useUser().role === 'admin'
  if (error) return <Failure error={error} />
  if (!data) return <Loading />
  return (
    <>
      <Heading title={data.label[lang]} description={data.description[lang]}>
        {admin && (
          <Link className="link" to="/plugins">
            {t('管理插件', 'Manage plugins')}
          </Link>
        )}
      </Heading>
      <dl className="panel divide-y">
        {data.rows.map(({ label, value }, index) => (
          <div key={index} className="spread px-5 py-3">
            <dt className="text-muted-foreground">{label[lang]}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
