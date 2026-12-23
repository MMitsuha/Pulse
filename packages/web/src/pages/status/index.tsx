import { lazy, Suspense, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ExternalLink, EyeOff, Globe, LockKeyhole, Pencil, Plus, Trash2 } from 'lucide-react'
import { allows, type StatusPage } from '@pulse/types'
import {
  CopyValue,
  Empty,
  Failure,
  FormActions,
  Heading,
  IconButton,
  Loading,
  Modal,
} from '../../components/common'
import { Button } from '../../components/ui/button'
import { invalidate, request, useData, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { PageMark, StatusError } from './common'
const PageEditor = lazy(async () => ({ default: (await import('./editor')).PageEditor }))
export { PublicStatus } from './public'

type Action =
  { kind: 'create' } | { kind: 'edit' | 'publish' | 'unpublish' | 'delete'; page: StatusPage }

export function StatusPages() {
  const { t, time } = useI18n()
  const user = useUser()
  const allowed = !!user && allows(user.role, 'status:write')
  const pages = useData<StatusPage[]>('/status-pages', allowed)
  const [action, setAction] = useState<Action | null>(null)
  const close = () => setAction(null)
  if (!allowed)
    return (
      <Empty
        icon={<LockKeyhole />}
        title={t('无管理权限', 'Access restricted')}
        description={t(
          '仅管理员和运维人员可管理状态页。',
          'Only admins and operators can manage status pages.',
        )}
      />
    )
  return (
    <>
      <Heading title={t('状态页', 'Status pages')}>
        <Button onClick={() => setAction({ kind: 'create' })}>
          <Plus />
          {t('新建状态页', 'New status page')}
        </Button>
      </Heading>
      {pages.error ? (
        <div className="stack items-start">
          <Failure error={pages.error} />
          <Button variant="outline" onClick={() => void pages.refetch()}>
            {t('重试', 'Try again')}
          </Button>
        </div>
      ) : !pages.data ? (
        <Loading />
      ) : !pages.data.length ? (
        <section className="panel">
          <Empty icon={<Globe />} title={t('还没有状态页', 'No status pages yet')} />
        </section>
      ) : (
        <div className="grid min-w-0 gap-4 xl:grid-cols-2">
          {pages.data.map((page) => {
            const path = '/status/' + page.slug
            return (
              <article key={page.id} className="panel flex min-w-0 flex-col overflow-hidden">
                <div className="h-1" style={{ backgroundColor: page.themeColor }} />
                <div className="stack flex-1 p-5">
                  <div className="spread items-start">
                    <div className="row min-w-0 flex-1 gap-3">
                      <PageMark page={page} />
                      <div className="min-w-0">
                        <h2 className="title [overflow-wrap:anywhere]">{page.title}</h2>
                        <p className="subtle mt-1">
                          {page.services.length}
                          {t(' 项服务', page.services.length === 1 ? ' service' : ' services')} ·{' '}
                          {page.notices.length}
                          {t(' 条公告', page.notices.length === 1 ? ' announcement' : ' announcements')}
                        </p>
                      </div>
                    </div>
                    {page.published ? (
                      <span className="chip border-transparent bg-[var(--success-bg)] text-[var(--success)]">
                        <Globe size={13} />
                        {t('已发布', 'Published')}
                      </span>
                    ) : (
                      <span className="chip">
                        <EyeOff size={13} />
                        {t('未发布', 'Unpublished')}
                      </span>
                    )}
                  </div>
                  {page.description && (
                    <p className="subtle line-clamp-2 [overflow-wrap:anywhere]">{page.description}</p>
                  )}
                  <div className="mt-auto">
                    {page.published ? (
                      <CopyValue value={location.origin + path} />
                    ) : (
                      <p className="rounded-md bg-muted px-3 py-2.5 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {path}
                      </p>
                    )}
                  </div>
                </div>
                <footer className="spread border-t bg-sidebar px-5 py-3">
                  <p className="text-xs text-muted-foreground">
                    {t('更新于 ', 'Updated ')}
                    {time(page.updatedAt)}
                  </p>
                  <div className="row flex-wrap gap-1">
                    {page.published && (
                      <Button asChild size="sm" variant="ghost">
                        <a href={path} target="_blank" rel="noreferrer">
                          <ExternalLink />
                          {t('打开', 'Open')}
                        </a>
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setAction({ kind: 'edit', page })}>
                      <Pencil />
                      {t('编辑', 'Edit')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAction({ kind: page.published ? 'unpublish' : 'publish', page })}
                    >
                      {page.published ? t('下线', 'Unpublish') : t('发布', 'Publish')}
                    </Button>
                    <IconButton
                      label={t('删除状态页', 'Delete status page') + ' · ' + page.title}
                      className="text-destructive"
                      onClick={() => setAction({ kind: 'delete', page })}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                </footer>
              </article>
            )
          })}
        </div>
      )}
      {action &&
        (action.kind === 'create' || action.kind === 'edit' ? (
          <Suspense fallback={<Loading />}>
            <PageEditor page={action.kind === 'edit' ? action.page : undefined} onClose={close} />
          </Suspense>
        ) : (
          <Confirm page={action.page} kind={action.kind} onClose={close} />
        ))}
    </>
  )
}

function Confirm({
  page,
  kind,
  onClose,
}: {
  page: StatusPage
  kind: 'publish' | 'unpublish' | 'delete'
  onClose: () => void
}) {
  const { t } = useI18n()
  const label = {
    publish: t('发布状态页', 'Publish status page'),
    unpublish: t('下线状态页', 'Unpublish status page'),
    delete: t('删除状态页', 'Delete status page'),
  }[kind]
  const message = {
    publish: t(
      '任何人都能查看服务名称、状态历史、故障及维护时间和全部公告。请确认内容可以公开。',
      'Anyone will be able to see public names, availability history, incident and maintenance times, and all announcements. Confirm these can be shared.',
    ),
    unpublish: t(
      '访客将无法再打开这个页面。页面和配置会保留，可随时重新发布。',
      'Visitors will lose access. You can publish this page again at any time.',
    ),
    delete: t(
      '页面、分组和公告将永久删除。关联的监控不受影响。',
      'This permanently deletes the page, groups and announcements. Linked monitors will remain intact.',
    ),
  }[kind]
  const save = useMutation({
    mutationFn: () =>
      kind === 'delete'
        ? request('/status-pages/' + page.id, 'DELETE')
        : request('/status-pages/' + page.id, 'PUT', { ...page, published: kind === 'publish' }),
    onSuccess: async () => {
      await invalidate('/status-pages', '/public/status/')
      onClose()
    },
  })
  const close = () => {
    if (!save.isPending) onClose()
  }
  return (
    <Modal title={label} onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <div className="rounded-lg border bg-sidebar p-3 [overflow-wrap:anywhere]">
          <p className="font-medium">{page.title}</p>
          <p className="subtle">/status/{page.slug}</p>
        </div>
        <p className="leading-6">{message}</p>
        <StatusError error={save.error} />
        <FormActions onClose={close} pending={save.isPending} label={label} danger={kind === 'delete'} />
      </form>
    </Modal>
  )
}
