import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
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
import { useI18n } from './lib/i18n'
import type { Navigation, Session } from '@pulse/types'
import { Access } from './pages/access'
import { cn } from './lib/utils'

function Workspace({ sessionError, retry }: { sessionError: unknown; retry: () => void }) {
  const { t } = useI18n()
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
  const active = pages.find((page) => (page.to === '/' ? path === '/' : path.startsWith(page.to)))
  useEffect(() => {
    setOpen(false)
  }, [path])
  useEffect(() => {
    document.title = (active?.text ?? 'Console') + ' · Pulse'
  }, [active?.text])
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  return (
    <div className="min-h-dvh">
      {open && (
        <button
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          aria-label={t('收起菜单', 'Close menu')}
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-[224px] flex-col border-r bg-sidebar px-3 lg:translate-x-0',
          !open && 'invisible -translate-x-full lg:visible',
        )}
      >
        <div className="spread h-16 shrink-0 px-3">
          <Link to="/">
            <Brand />
          </Link>
          <IconButton label={t('关闭', 'Close')} className="lg:hidden" onClick={() => setOpen(false)}>
            <X />
          </IconButton>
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
                {text}
              </Link>
            </div>
          ))}
        </nav>
        <div className="mb-3 border-t pt-3">
          <div className="row gap-2.5 pr-1 pl-3 py-2">
            <div className="grid size-8 shrink-0 place-items-center rounded-full border bg-background font-semibold">
              {user.username[0].toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{user.username}</p>
              <p className="text-xs text-muted-foreground">
                {
                  {
                    admin: t('管理员', 'Admin'),
                    operator: t('运维人员', 'Operator'),
                    viewer: t('只读用户', 'Viewer'),
                  }[user.role]
                }
              </p>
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
      <div className="min-w-0 lg:pl-[224px]">
        <header className="sticky top-0 z-20 border-b bg-background">
          <div className="page-frame flex h-14 items-center justify-between gap-2">
            <div className="row min-w-0">
              <IconButton
                label={t('打开导航', 'Open navigation')}
                className="lg:hidden"
                onClick={() => setOpen(true)}
              >
                <Menu />
              </IconButton>
              {path.startsWith('/monitors/') ? (
                <Link to="/monitors" className="row text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={16} />
                  {t('全部监控', 'All monitors')}
                </Link>
              ) : (
                <span className="row min-w-0 truncate font-medium text-muted-foreground">
                  {active && <active.icon size={16} />}
                  {active?.text}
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
                <span className="hidden sm:inline">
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
