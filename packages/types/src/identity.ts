import { z } from 'zod'
import type { Role } from './extensions'
export const scopes = [
  'read',
  'monitors:write',
  'incidents:write',
  'alerts:write',
  'status:write',
] as const
export type Scope = (typeof scopes)[number]
export type Permission = Scope | 'admin' | 'public' | 'account'
export interface User {
  id: string
  username: string
  role: Role
}
export interface Session {
  setup: boolean
  requiresSetupCode: boolean
  user: User | null
}
export const accountSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[\p{L}\p{N}_.@-]+$/u),
  password: z.string().min(12).max(256),
})
export const tokenSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  days: z.number().int().min(1).max(365).default(30),
})
export interface TokenSummary {
  id: string
  name: string
  scopes: Scope[]
  expiresAt: number
  createdAt: number
}
export interface AuditEntry {
  id: string
  actor: string
  action: string
  resource: string
  at: number
}
export const allows = (role: Role, permission: Permission) =>
  role === 'admin' ||
  permission === 'public' ||
  permission === 'read' ||
  permission === 'account' ||
  (role === 'operator' && permission !== 'admin')
