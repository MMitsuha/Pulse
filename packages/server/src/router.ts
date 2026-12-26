import type { Context } from 'cordis'
import { Problem, type Handler, type Method } from '@pulse/sdk'
import type { Permission } from '@pulse/types'

interface Route {
  method: Method
  path: string
  parts: string[]
  parameterCount: number
  permission: Permission
  handler: Handler
}
export class Routes {
  private routes: Route[] = []
  register(owner: Context, method: Method, path: string, permission: Permission, handler: Handler) {
    const parts = path.split('/').slice(1)
    if (!path.startsWith('/') || this.routes.some((r) => r.method === method && r.path === path))
      throw new Error('invalid_route')
    const route: Route = {
      method,
      path,
      parts,
      parameterCount: parts.filter((part) => part.startsWith(':')).length,
      permission,
      handler: (req) => owner.fiber.task<unknown>(() => handler(req)),
    }
    owner.effect(() => {
      this.routes.push(route)
      // Literal endpoints take precedence over an id parameter.
      this.routes.sort((a, b) => a.parameterCount - b.parameterCount)
      return () => {
        this.routes = this.routes.filter((r) => r !== route)
      }
    })
  }
  match(method: string, path: string) {
    const parts = path.split('/').slice(1)
    for (const route of this.routes) {
      if (route.method !== method || parts.length !== route.parts.length) continue
      const params: Record<string, string> = Object.create(null)
      if (
        route.parts.every((pattern, index) => {
          if (!pattern.startsWith(':')) return parts[index] === pattern
          if (!/^[\w.-]{1,200}$/.test(parts[index])) return false
          params[pattern.slice(1)] = parts[index]
          return true
        })
      )
        return { route, params }
    }
    throw new Problem(404, 'not_found')
  }
}
