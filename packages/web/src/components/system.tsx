import { Clock, Database, Box, Server, Cpu } from 'lucide-react'
import { useData } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Failure, Loading } from './common'
export function System() {
  const { t, duration } = useI18n()
  const { data, error } = useData<{
    version: string
    uptime: number
    database: string
    active: number
    failed: number
    scheduler: string
  }>('/system', true, 30000)
  return (
    <section className="panel">
      <div className="row border-b px-5 py-4">
        <Server size={17} />
        <h2 className="title">{t('系统状态', 'System health')}</h2>
      </div>
      {error ? (
        <Failure error={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <dl className="divide-y px-5">
          {[
            [Clock, t('运行时间', 'Uptime'), duration(data.uptime * 1000)],
            [Database, t('数据库', 'Database'), data.database === 'sqlite' ? 'SQLite' : 'PostgreSQL'],
            [
              Cpu,
              t('调度器', 'Scheduler'),
              data.scheduler === 'ACTIVE' ? t('运行中', 'Running') : t('已停止', 'Stopped'),
            ],
            [
              Box,
              t('运行中的插件', 'Active plugins'),
              String(data.active) + (data.failed ? ' · ' + data.failed + t(' 异常', ' unhealthy') : ''),
            ],
          ].map(([Icon, label, value]) => (
            <div className="spread py-3.5 text-[13px]" key={String(label)}>
              <dt className="row text-muted-foreground">
                <Icon size={15} />
                {String(label)}
              </dt>
              <dd className="font-medium">{String(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
