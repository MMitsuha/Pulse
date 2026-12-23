import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { definePlugin, Problem, requireValue, type Query } from '@pulse/sdk'
import { statusPageSchema, type StatusPage, type StatusPageInput } from '@pulse/types'
import { publicLogo } from '@pulse/server'
import { snapshot } from './snapshot'

interface PageRow {
  id: string
  slug: string
  title: string
  published: number
  definition: string
  updated_at: number
}
const columns = 'id, slug, title, published, definition, updated_at'
const writeSchema = statusPageSchema.extend({ updatedAt: z.number().int().nonnegative().optional() })
function readPage(row: PageRow): StatusPage {
  const page = statusPageSchema.parse({
    ...JSON.parse(row.definition),
    slug: row.slug,
    title: row.title,
    published: !!row.published,
  })
  return { ...page, id: row.id, updatedAt: row.updated_at }
}

async function verifyServices(q: Query, page: StatusPageInput, previous?: StatusPage) {
  const ids = page.services.map((s) => s.monitorId)
  if (!ids.length) return
  const rows = await q.all<{ id: string }>(
    `SELECT id FROM monitors WHERE id IN (${ids.map(() => '?').join(',')})`,
    ids,
  )
  const valid = new Set(rows.map((r) => r.id))
  // Deleting a monitor must never prevent taking its old page offline.
  if (!page.published) for (const service of previous?.services ?? []) valid.add(service.monitorId)
  const missing = ids.findIndex((id) => !valid.has(id))
  if (missing !== -1) throw new Problem(400, 'missing_monitor', `services.${missing}.monitorId`)
}

export const statusPagePlugin = definePlugin({
  id: 'status-page',
  name: 'Public status pages',
  kind: 'service',
  version: '1.0.0',
  inject: ['api', 'db', 'bus'],
  fields: [],
  apply(ctx) {
    const { db, bus } = ctx
    const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : ''
    async function save(body: unknown, existingId?: string): Promise<StatusPage> {
      const { updatedAt: expected, ...page } = writeSchema.parse(body)
      page.logo = publicLogo(page.logo)
      const { slug, title, published, ...definition } = page
      const id = existingId ?? randomUUID()
      const updatedAt = await db.tx(async (q) => {
        const previous = existingId
          ? readPage(
              requireValue(
                await q.one<PageRow>(`SELECT ${columns} FROM status_pages WHERE id=?` + lock, [id]),
              ),
            )
          : undefined
        if (previous && expected !== undefined && previous.updatedAt !== expected)
          throw new Problem(409, 'conflict')
        await verifyServices(q, page, previous)
        const now = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
        const values = [slug, title, +published, JSON.stringify(definition), now, id]
        try {
          if (previous) {
            await q.run(
              'UPDATE status_pages SET slug=?, title=?, published=?, definition=?, updated_at=? WHERE id=?',
              values,
            )
          } else {
            await q.run(
              'INSERT INTO status_pages(slug,title,published,definition,updated_at,id) VALUES(?,?,?,?,?,?)',
              values,
            )
          }
        } catch (error) {
          // PostgreSQL unique_violation and SQLITE_CONSTRAINT_UNIQUE.
          if (
            error instanceof Error &&
            (('code' in error && error.code === '23505') ||
              ('errcode' in error && error.errcode === 2067))
          )
            throw new Problem(409, 'slug_taken', 'slug')
          throw error
        }
        return now
      })
      bus.emit('changed', 'status')
      return { ...page, id, updatedAt }
    }

    ctx.api.route(ctx, 'GET', '/status-pages', 'status:write', async () => {
      const rows = await db.all<PageRow>(
        `SELECT ${columns} FROM status_pages ORDER BY updated_at DESC, slug`,
      )
      return rows.map(readPage)
    })
    ctx.api.route(ctx, 'POST', '/status-pages', 'status:write', ({ body }) => save(body))
    ctx.api.route(ctx, 'PUT', '/status-pages/:id', 'status:write', ({ body, params }) =>
      save(body, params.id),
    )
    ctx.api.route(ctx, 'DELETE', '/status-pages/:id', 'status:write', async ({ params }) => {
      if (!(await db.run('DELETE FROM status_pages WHERE id=?', [params.id])))
        throw new Problem(404, 'not_found')
      bus.emit('changed', 'status')
    })
    ctx.api.route(ctx, 'GET', '/public/status/:slug', 'public', ({ params }) =>
      db.tx(async (q) => {
        const row = requireValue(
          await q.one<PageRow>(`SELECT ${columns} FROM status_pages WHERE slug=? AND published=1`, [
            params.slug,
          ]),
        )
        return snapshot(q, readPage(row), Date.now())
      }, 'snapshot'),
    )
  },
})
