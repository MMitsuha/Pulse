import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import { Dialog } from 'radix-ui'
import {
  LayoutDashboard,
  Activity,
  TriangleAlert,
  Globe2,
  Bell,
  Send,
  Puzzle,
  Settings,
  LogOut,
  Menu,
  X,
  Radio,
  CloudOff,
  ArrowLeft,
  ShieldCheck,
  ChartColumn,
  Network,
  Server,
} from 'lucide-react'
import { Brand, Preferences } from './components/brand'
import { Failure, IconButton, Loading } from './components/common'
import { Button } from './components/ui/button'
import { canKeepData, client, request, useData, UserContext, useLive, useUser } from './lib/api'
import { roleLabels, useI18n } from './lib/i18n'
import type { Navigation, Session } from '@pulse/types'
import { Access } from './pages/access'
import { cn } from './lib/utils'

function Workspace({ sessionError, retry }: { sessionError: unknown; retry: () => void }) {
  const { t, lang } = useI18n()
  const user = useUser()
  const online = useLive()
  const path = useLocation({ select: (location) => location.pathname })
  const [open, setOpen] = useState(false)
  const logout = useMutation({
    mutationFn: () => request('/logout', 'POST', {}),
    onSuccess: () => {
      client.clear()
      window.location.assign('/')
    },
  })
  const extensions = useData<Navigation[]>('/extensions')
  const pages = [
    { to: '/', text: t('概览', 'Overview'), icon: LayoutDashboard },
    { to: '/monitors', text: t('监控', 'Monitors'), icon: Activity },
    { to: '/incidents', text: t('故障事件', 'Incidents'), icon: TriangleAlert },
    { to: '/certificates', text: t('证书到期', 'Certificates'), icon: ShieldCheck },
    ...(user.role !== 'viewer' ? [{ to: '/agents', text: t('服务器', 'Servers'), icon: Server }] : []),
    { to: '/topology', text: t('服务拓扑', 'Topology'), icon: Network },
    { to: '/reports', text: t('SLA 月报', 'SLA reports'), icon: ChartColumn },
    { to: '/alerts', text: t('告警', 'Alerts'), icon: Bell },
    { to: '/notifications', text: t('通知', 'Notifications'), icon: Send },
    ...(user.role !== 'viewer'
      ? [{ to: '/status-pages', text: t('状态页面', 'Status pages'), icon: Globe2 }]
      : []),
    ...(user.role === 'admin' ? [{ to: '/plugins', text: t('插件', 'Plugins'), icon: Puzzle }] : []),
    { to: '/settings', text: t('设置', 'Settings'), icon: Settings },
    ...(extensions.data ?? []).map((n) => ({
      to: '/extensions/' + n.path,
      text: t(n.label.zh, n.label.en),
      icon: Puzzle,
    })),
  ]
  const active = pages.find(({ to }) => path === to || path.startsWith(to + '/'))
  useEffect(() => {
    setOpen(false)
  }, [path])
  useEffect(() => {
    document.title = (active?.text ?? 'Console') + ' · Pulse'
  }, [active?.text])
  useEffect(() => {
    if (!open) return
    const desktop = matchMedia('(min-width: 64rem)')
    const close = () => setOpen(false)
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [open])
  const sidebar = (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-40 w-56 flex-col border-r bg-sidebar px-3',
        open ? 'flex' : 'hidden lg:flex',
      )}
    >
      {open && <Dialog.Title className="sr-only">{t('导航', 'Navigation')}</Dialog.Title>}
      <div className="spread h-16 shrink-0 px-3">
        <Link to="/" onClick={() => setOpen(false)}>
          <Brand />
        </Link>
        {open && (
          <IconButton label={t('关闭', 'Close')} onClick={() => setOpen(false)}>
            <X />
          </IconButton>
        )}
      </div>
      <nav className="mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto">
        {pages.map(({ to, text, icon: Icon }) => (
          <div
            key={to}
            className={cn(
              (to === '/plugins' || (to === '/settings' && user.role !== 'admin')) &&
                'mt-5 border-t pt-4',
            )}
          >
            <Link
              data-active={active?.to === to}
              to={to}
              className="navlink"
              onClick={() => setOpen(false)}
            >
              <Icon size={17} />
              <span className="truncate" title={text}>
                {text}
              </span>
            </Link>
          </div>
        ))}
      </nav>
      <div className="mb-3 border-t pt-3">
        <div className="row gap-2.5 pr-1 pl-3 py-2">
          <div
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-full border bg-background font-semibold"
          >
            {Array.from(user.username)[0].toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{user.username}</p>
            <p className="text-xs text-muted-foreground">{roleLabels[user.role][lang]}</p>
          </div>
          <IconButton
            label={t('退出登录', 'Sign out')}
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogOut />
          </IconButton>
        </div>
        <Failure error={logout.error} />
      </div>
    </aside>
  )
  return (
    <div className="min-h-dvh">
      {!open && sidebar}
      <div className="min-w-0 lg:pl-56">
        <header className="sticky top-0 z-20 border-b bg-background">
          <div className="page-frame flex h-14 items-center justify-between gap-2">
            <div className="row min-w-0">
              <Dialog.Root open={open} onOpenChange={setOpen}>
                <Dialog.Trigger asChild>
                  <IconButton label={t('打开导航', 'Open navigation')} className="lg:hidden">
                    <Menu />
                  </IconButton>
                </Dialog.Trigger>
                <Dialog.Portal>
                  <Dialog.Overlay className="fixed inset-0 z-30 bg-black/30" />
                  <Dialog.Content asChild aria-describedby={undefined}>
                    {sidebar}
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
              {path.startsWith('/monitors/') ? (
                <Link to="/monitors" className="row text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={16} />
                  {t('全部监控', 'All monitors')}
                </Link>
              ) : (
                <span className="row min-w-0 font-medium text-muted-foreground">
                  {active && <active.icon size={16} />}
                  <span className="truncate">{active?.text}</span>
                </span>
              )}
            </div>
            <div className="row gap-2 sm:gap-4">
              <span
                role="status"
                className={cn(
                  'row gap-1.5 text-xs',
                  online ? 'text-[var(--success)]' : 'text-[var(--warn)]',
                )}
              >
                {online ? <Radio size={15} /> : <CloudOff size={15} />}
                <span className="sr-only sm:not-sr-only">
                  {online ? t('实时同步', 'Live') : t('正在重连', 'Reconnecting')}
                </span>
              </span>
              <span className="h-5 border-l" />
              <Preferences />
            </div>
          </div>
        </header>
        <main className="page-frame flex min-w-0 flex-col gap-4 pt-5 pb-10 sm:gap-5 sm:pt-6">
          {sessionError != null && (
            <div className="spread">
              <Failure error={sessionError} />
              <Button size="sm" variant="outline" onClick={retry}>
                {t('重试', 'Try again')}
              </Button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  )
}
export function Root() {
  const { t } = useI18n()
  const isPublic = useLocation({ select: (state) => state.pathname.startsWith('/status/') })
  const { data, error, refetch } = useData<Session>('/session', !isPublic)
  if (isPublic) return <Outlet />
  if (error && (!data?.user || !canKeepData(error)))
    return (
      <div className="stack mx-auto mt-20 max-w-sm">
        <Failure error={error} />
        <Button onClick={() => void refetch()}>{t('重试', 'Try again')}</Button>
      </div>
    )
  if (!data) return <Loading />
  if (!data.user) return <Access session={data} />
  return (
    <UserContext.Provider value={data.user}>
      <Workspace key={data.user.id} sessionError={error} retry={() => void refetch()} />
    </UserContext.Provider>
  )
}
