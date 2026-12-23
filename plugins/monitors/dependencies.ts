import { Problem, type Query } from '@pulse/sdk'
import type { MonitorSettings } from '@pulse/types'

/** Check the entire candidate graph, including forward references in a backup.
 * Removing leaves iteratively also handles deep chains without a recursion limit. */
export function dependencyError(graph: Map<string, string[]>) {
  const incoming = new Map<string, number>()
  for (const [id, parents] of graph) {
    if (parents.includes(id)) return 'dependency_self'
    if (new Set(parents).size !== parents.length) return 'dependency_duplicate'
    for (const parent of parents) {
      if (!graph.has(parent)) return 'dependency_missing'
      incoming.set(parent, (incoming.get(parent) ?? 0) + 1)
    }
  }
  const leaves = [...graph.keys()].filter((id) => !incoming.has(id))
  for (const id of leaves) {
    for (const parent of graph.get(id)!) {
      const count = incoming.get(parent)! - 1
      incoming.set(parent, count)
      if (!count) leaves.push(parent)
    }
  }
  if (leaves.length !== graph.size) return 'dependency_cycle'
}

/** Acquire before locking any monitor rows, including for bulk deletion.
 * SQLite already serializes writers with BEGIN IMMEDIATE. */
export async function lockDependencies(q: Query, dialect: 'sqlite' | 'postgres') {
  if (dialect === 'postgres') await q.one('SELECT pg_advisory_xact_lock(68072002)')
}

export async function validateDependencies(
  q: Query,
  id: string,
  dependsOn: string[],
  dialect: 'sqlite' | 'postgres',
) {
  await lockDependencies(q, dialect)
  if (!dependsOn.length) return
  const rows = await q.all<{ id: string; definition: string }>('SELECT id,definition FROM monitors')
  const graph = new Map(
    rows.map((row) => [row.id, (JSON.parse(row.definition) as MonitorSettings).dependsOn ?? []]),
  )
  graph.set(id, dependsOn)
  const error = dependencyError(graph)
  if (error) throw new Problem(400, error)
}
