import type { Database, Query, Bind } from '@pulse/sdk'
import { databasePlugin } from '@pulse/server'

export async function openSqlite(file: string): Promise<Database> {
  const { DatabaseSync } = await import('node:sqlite')
  const conn = new DatabaseSync(file)
  conn.exec(
    'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;',
  )
  const q: Query = {
    async all<T>(sql: string, args: Bind[] = []) {
      return conn.prepare(sql).all(...args) as T[]
    },
    async one<T>(sql: string, args: Bind[] = []) {
      return conn.prepare(sql).get(...args) as T | undefined
    },
    async run(sql, args = []) {
      return Number(conn.prepare(sql).run(...args).changes)
    },
  }
  // Serialize *all* operations so an unrelated statement cannot enter an async transaction.
  let tail = Promise.resolve()
  function exclusive<T>(work: () => Promise<T>) {
    const result = tail.then(work)
    tail = result.then(
      () => {},
      () => {},
    )
    return result
  }
  return {
    dialect: 'sqlite',
    one: <T>(sql: string, args?: Bind[]) => exclusive(() => q.one<T>(sql, args)),
    all: <T>(sql: string, args?: Bind[]) => exclusive(() => q.all<T>(sql, args)),
    run: (sql, args) => exclusive(() => q.run(sql, args)),
    tx: (work, mode) =>
      exclusive(async () => {
        conn.exec(mode === 'snapshot' ? 'BEGIN' : 'BEGIN IMMEDIATE')
        try {
          const data = await work(q)
          conn.exec('COMMIT')
          return data
        } catch (e) {
          conn.exec('ROLLBACK')
          throw e
        }
      }),
    close: () => exclusive(async () => conn.close()),
  }
}
export const sqlitePlugin = (file: string) => databasePlugin('sqlite', () => openSqlite(file))
