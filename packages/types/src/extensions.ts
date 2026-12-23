export type Localized = { en: string; zh: string }
export type Config = Record<string, unknown>
export interface Field {
  key: string
  label: Localized
  type: 'text' | 'secret' | 'number' | 'boolean' | 'select' | 'textarea' | 'json'
  required?: boolean
  advanced?: boolean
  secret?: boolean
  destination?: boolean
  /** Declares the single target eligible for a monitor-scoped internal network grant. */
  target?: 'host' | 'url'
  /** Optional exact HTTPS destination. Never inherits a private network grant. */
  redirectTarget?: boolean
  placeholder?: string
  description?: Localized
  default?: string | number | boolean | Config
  /** Conditional suggestion from another field, overridden by explicit user input. */
  defaultWhen?: { key: string; equals: string | boolean | number; value: string | boolean | number }
  integer?: boolean
  min?: number
  max?: number
  options?: Array<{ value: string; label: Localized }>
  when?: { key: string; value: string | boolean }
}
export function fieldDefault(field: Field, values: Config) {
  const rule = field.defaultWhen
  if (!rule) return field.default
  const input = values[rule.key]
  const value =
    typeof rule.equals === 'number' && typeof input === 'string' && input !== '' ? Number(input) : input
  return value === rule.equals ? rule.value : field.default
}
export type Capability = 'text' | 'markdown' | 'rich' | 'buttons' | 'update'
export type NotificationTarget =
  { type: 'origin'; origin: string } | { type: 'url' | 'smtp'; field: string }
export interface ProviderInfo {
  networkTarget?: NotificationTarget
  id: string
  name: string
  fields: Field[]
  capabilities?: Capability[]
  push?: boolean
}
export type PluginKind = 'infrastructure' | 'monitor' | 'notifier' | 'service' | 'web'
export type Role = 'admin' | 'operator' | 'viewer'
export interface Navigation {
  path: string
  label: Localized
  role: Role
}
export interface ExtensionPage {
  description: Localized
  rows: Array<{ label: Localized; value: string }>
}
export interface PluginInfo {
  id: string
  name: string
  version: string
  kind: PluginKind
  inject: string[]
  fields: Field[]
  protected: boolean
  enabled: boolean
  state: string
  config: Config
  logs: { at: number; message: string }[]
  navigation?: Navigation
}
