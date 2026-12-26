import type { Monitor } from '@pulse/types'

export function downstreamIndex(monitors: Monitor[]) {
  const children = new Map<string, string[]>()
  for (const monitor of monitors) {
    for (const parent of monitor.dependsOn ?? []) {
      const list = children.get(parent) ?? []
      list.push(monitor.id)
      children.set(parent, list)
    }
  }
  return children
}

// Set iteration visits newly added descendants once, including shared children.
export function downstream(children: Map<string, string[]>, roots: string[]) {
  const result = new Set(roots)
  for (const parent of result) for (const id of children.get(parent) ?? []) result.add(id)
  for (const root of roots) result.delete(root)
  return result
}
