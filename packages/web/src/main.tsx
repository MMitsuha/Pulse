import { lazy, Suspense, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { createRootRoute, createRoute, createRouter, RouterProvider, Link } from '@tanstack/react-router'
import { client } from './lib/api'
import { PreferencesProvider, useI18n } from './lib/i18n'
import { Loading } from './components/common'
import { Root } from './shell'
import './styles.css'

function NotFound() {
  const { t } = useI18n()
  return (
    <div className="grid place-items-center gap-4 py-20">
      <h1 className="text-2xl font-semibold">404</h1>
      <Link className="link" to="/">
        {t('返回概览', 'Back to overview')}
      </Link>
    </div>
  )
}
const root = createRootRoute({ component: Root, notFoundComponent: NotFound })
function page(path: string, load: () => Promise<ComponentType>) {
  const Page = lazy(async () => ({ default: await load() }))
  return createRoute({
    getParentRoute: () => root,
    path,
    component: () => (
      <Suspense fallback={<Loading />}>
        <Page />
      </Suspense>
    ),
  })
}
const router = createRouter({
  routeTree: root.addChildren([
    page('/', async () => (await import('./pages/overview')).Overview),
    page('/monitors', async () => (await import('./pages/monitors/list')).Monitors),
    page('/monitors/$id', async () => (await import('./pages/monitors/detail')).MonitorDetail),
    page('/certificates', async () => (await import('./pages/certificates')).Certificates),
    page('/agents', async () => (await import('./pages/agents')).Agents),
    page('/topology', async () => (await import('./pages/topology')).Topology),
    page('/reports', async () => (await import('./pages/reports')).Reports),
    page('/incidents', async () => (await import('./pages/incidents')).Incidents),
    page('/alerts', async () => (await import('./pages/alerts')).Alerts),
    page('/notifications', async () => (await import('./pages/notifications')).Notifications),
    page('/status-pages', async () => (await import('./pages/status')).StatusPages),
    page('/status/$slug', async () => (await import('./pages/status/public')).PublicStatus),
    page('/plugins', async () => (await import('./pages/admin/plugins')).Plugins),
    page('/settings', async () => (await import('./pages/admin')).Settings),
    page('/extensions/$path', async () => (await import('./pages/extension')).Extension),
  ]),
})
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <PreferencesProvider>
      <RouterProvider router={router} />
    </PreferencesProvider>
  </QueryClientProvider>,
)
