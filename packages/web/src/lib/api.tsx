import { QueryClient, useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState } from 'react'
import type { User, ProviderInfo } from '@pulse/types'
export const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 15000, retry: 1, refetchOnWindowFocus: true } },
})
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public field?: string,
  ) {
    super(message)
  }
}
export async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: {
      'X-Pulse-Request': '1',
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) {
    if (response.status === 401 && path !== '/login')
      void client.invalidateQueries({ queryKey: ['/session'] })
    throw new ApiError(response.status, result.error, result.field)
  }
  return result
}
// Cached drafts can survive a temporary network outage. A definitive 4xx
// response still replaces stale data (deleted objects and permission changes).
export function canKeepData(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 429
}
export function useData<T>(path: string, enabled = true, refetchInterval?: number) {
  return useQuery({ queryKey: [path], queryFn: () => request<T>(path), enabled, refetchInterval })
}
export const useProviders = () =>
  useData<{ monitors: ProviderInfo[]; notifiers: ProviderInfo[] }>('/providers')
export function invalidate(...patterns: string[]) {
  return client.invalidateQueries({
    predicate: (query) => patterns.some((path) => String(query.queryKey[0]).startsWith(path)),
  })
}
export const UserContext = createContext<User>(null!)
export const useUser = () => useContext(UserContext)
export function useLive() {
  const [online, setOnline] = useState(false)
  useEffect(() => {
    let socket: WebSocket,
      timer: number,
      stopped = false,
      retries = 0,
      flush: number | undefined
    const pending = new Set<string>()
    const monitors = new Set<string>()
    function refresh() {
      const topics = [...pending]
      const changed = new Set(monitors)
      pending.clear()
      monitors.clear()
      flush = undefined
      void client.invalidateQueries({
        predicate: (query) => {
          const path = String(query.queryKey[0])
          if (topics.some((prefix) => path.startsWith(prefix))) return true
          if (!changed.size) return false
          const [, resource, id] = path.split('?')[0].split('/')
          return (resource === 'monitors' || resource === 'history') && (!id || changed.has(id))
        },
      })
    }
    function connect() {
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/api/live',
      )
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data)
        if (message.type === 'ready') {
          setOnline(true)
          retries = 0
          void client.invalidateQueries()
        } else if (message.type === 'invalidate') {
          if (message.topic === 'monitors') {
            pending.add('/overview')
            pending.add('/certificates')
            if (message.id) monitors.add(message.id)
            else {
              pending.add('/monitors')
              pending.add('/history')
            }
          } else pending.add('/' + message.topic)
          if (message.topic === 'plugins' || message.topic === 'extensions') {
            pending.add('/providers')
            pending.add('/extensions')
          }
          if (message.topic === 'notifications') {
            pending.add('/deliveries')
            pending.add('/channels')
            pending.add('/templates')
          }
          if (message.topic === 'alerts') {
            pending.add('/rules')
            pending.add('/policies')
          }
          if (message.topic === 'settings') {
            pending.add('/users')
            pending.add('/audit')
          }
          if (flush === undefined) flush = window.setTimeout(refresh, 250)
        }
      }
      socket.onclose = () => {
        if (stopped) return
        setOnline(false)
        void invalidate('/session')
        timer = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** retries++))
      }
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(flush)
      socket?.close()
    }
  }, [])
  return online
}
