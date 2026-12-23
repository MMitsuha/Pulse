import pg from 'pg'
import type { Database, Query, Bind } from '@pulse/sdk'
import { databasePlugin } from '@pulse/server'

// SQL authored in this repository uses ? exclusively as a positional placeholder.
function parameters(sql: string) {
  let n = 0
  return sql.replace(/\?/g, () => '$' + ++n)
}
function queryable(conn: pg.Pool | pg.PoolClient): Query {
  const query = (sql: string, args?: Bind[]) => conn.query(parameters(sql), args)
  return {
    async all<T>(sql: string, args?: Bind[]) {
      return (await query(sql, args)).rows as T[]
    },
    async one<T>(sql: string, args?: Bind[]) {
      return (await query(sql, args)).rows[0] as T | undefined
    },
    async run(sql, args) {
      return (await query(sql, args)).rowCount ?? 0
    },
  }
}
export async function openPostgres(connectionString: string): Promise<Database> {
  const pool = new pg.Pool({
    connectionString,
    max: 8,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
    types: {
      getTypeParser(oid, format) {
        if (oid === 20 && format !== 'binary') return (value: string) => Number(value)
        return pg.types.getTypeParser(oid, format)
      },
    },
  })
  pool.on('error', () => console.error(JSON.stringify({ event: 'database.idle_error', level: 'error' })))
  return {
    ...queryable(pool),
    dialect: 'postgres',
    async tx(work, mode) {
      const client = await pool.connect()
      try {
        await client.query(
          mode === 'snapshot' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN',
        )
        const result = await work(queryable(client))
        await client.query('COMMIT')
        return result
      } catch (e) {
        await client.query('ROLLBACK')
        throw e
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}
export const postgresPlugin = (url: string) => databasePlugin('postgres', () => openPostgres(url))
