import type { Context } from 'cordis'
import type { Config, Permission, PluginInfo, Scope, User, ExtensionPage } from '@pulse/types'

export type Bind = string | number | null
export interface Query {
  all<T>(sql: string, params?: Bind[]): Promise<T[]>
  one<T>(sql: string, params?: Bind[]): Promise<T | undefined>
  run(sql: string, params?: Bind[]): Promise<number>
}
export interface Database extends Query {
  dialect: 'sqlite' | 'postgres'
  /** snapshot keeps related reads on the same committed version for the entire callback. */
  tx<T>(work: (query: Query) => Promise<T>, mode?: 'write' | 'snapshot'): Promise<T>
  close(): Promise<void>
}
export interface Vault {
  seal(value: unknown, purpose: string): string
  open<T>(value: string, purpose: string): T
}
export interface Principal extends User {
  scopes?: Scope[]
  sessionId?: string
}
export interface Auth {
  authenticate(cookie?: string, authorization?: string): Promise<Principal | null>
  allowed(user: Principal | null, permission: Permission): boolean
  session(userId: string): Promise<string>
  initialized(): Promise<boolean>
}
export interface ApiRequest {
  telegramSecret?: string
  body: unknown
  params: Record<string, string>
  query: URLSearchParams
  ip: string
  user: Principal | null
  setSession(token: string | null): void
}
export type Handler = (request: ApiRequest) => unknown | Promise<unknown>
export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
export interface Api {
  route(ctx: Context, method: Method, path: string, permission: Permission, handler: Handler): void
  serve(ctx: Context, directory: string): void
  listen(port: number, host: string): Promise<string>
}
export interface Manager {
  list(): PluginInfo[]
  page(id: string): Promise<ExtensionPage>
  configure(
    id: string,
    command: { enabled?: boolean; config?: Config; reload?: boolean },
  ): Promise<PluginInfo>
}
export type Topic =
  'monitors' | 'incidents' | 'alerts' | 'notifications' | 'plugins' | 'status' | 'settings' | 'overview'
export interface Signals {
  changed: (topic: Topic, id?: string) => void
  results: () => void
  incidents: () => void
  deliveries: () => void
  cancel: (monitorId: string) => void
  revoked: (userId: string, sessionId?: string) => void
}
export interface Bus {
  on<K extends keyof Signals>(name: K, listener: Signals[K]): void
  emit<K extends keyof Signals>(name: K, ...args: Parameters<Signals[K]>): void
}
export interface Logger {
  (level: 'info' | 'error' | 'warn', event: string, fields?: Record<string, unknown>): void
}
declare module 'cordis' {
  interface Context {
    db: Database
    references: {
      detachMonitors(q: Query, ids: string[]): Promise<void>
      recheckWindows(q: Query, ids: string[], now: number): Promise<void>
    }
    vault: Vault
    auth: Auth
    api: Api
    manager: Manager
    bus: Bus
    log: Logger
  }
}
