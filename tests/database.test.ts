import { describe, it, expect } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openSqlite } from '../plugins/database-sqlite'
import { openPostgres } from '../plugins/database-postgres'
import { migrate } from '../packages/server/src/migrations'
import type { Database } from '../packages/sdk/src'

async function check(db: Database) {
  await migrate(db)
  await migrate(db)
  await db.run('CREATE TABLE test_tx (n INTEGER PRIMARY KEY)')
  try {
    const rollback = db.tx(async (q) => {
      await q.run('INSERT INTO test_tx VALUES(?)', [1])
      await new Promise((resolve) => setTimeout(resolve, 20))
      throw new Error('rollback')
    })
    const other = db.run('INSERT INTO test_tx VALUES(?)', [2])
    await expect(rollback).rejects.toThrow('rollback')
    expect(await other).toBe(1)
    expect(await db.all('SELECT n FROM test_tx')).toEqual([{ n: 2 }])
    const at = Date.now()
    await db.run('INSERT INTO audit_log(id,actor,action,resource,at) VALUES(?,?,?,?,?)', [
      'test',
      'person',
      'read',
      'resource',
      at,
    ])
    expect(await db.one('SELECT at FROM audit_log WHERE id=?', ['test'])).toEqual({ at })
    await db.run('DELETE FROM audit_log WHERE id=?', ['test'])
  } finally {
    await db.run('DROP TABLE test_tx')
  }
}
describe('database contracts', () => {
  it('serializes sqlite transactions, rolls back and persists across reopen', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pulse-sql-'))
    const filename = join(dir, 'pulse.db')
    let db = await openSqlite(filename)
    try {
      await check(db)
      await db.run('INSERT INTO settings(key,value) VALUES(?,?)', ['x', 'persisted'])
      await db.close()
      db = await openSqlite(filename)
      await migrate(db)
      expect(await db.one('SELECT value FROM settings WHERE key=?', ['x'])).toEqual({
        value: 'persisted',
      })
    } finally {
      await db.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('upgrades an existing v6 incident timeline without assigning old notes to current users', async () => {
    const db = await openSqlite(':memory:')
    try {
      await migrate(db)
      await db.tx(async (q) => {
        // Recreate the v6 schema in this empty, isolated fixture before seeding history.
        for (const t of [
          'sample_diagnostics',
          'agent_monitors',
          'agents',
          'telegram_messages',
          'telegram_updates',
          'monitor_manifests',
        ])
          await q.run('DROP TABLE ' + t)
        for (const col of ['first_failure_at', 'flips', 'flapping_since'])
          await q.run('ALTER TABLE monitors DROP COLUMN ' + col)
        for (const col of ['first_failure_at', 'notified_at', 'muted_until'])
          await q.run('ALTER TABLE incidents DROP COLUMN ' + col)
        await q.run('ALTER TABLE incident_history DROP COLUMN author')
        for (const index of [
          'incidents_by_status_date',
          'deliveries_by_status_date',
          'results_by_failure',
        ])
          await q.run('DROP INDEX ' + index)
        await q.run('DROP TABLE monitor_probes')
        await q.run('DROP TABLE monitor_templates')
        await q.run('DELETE FROM schema_migrations WHERE version>=7')
        await q.run(
          "INSERT INTO monitors(id,name,provider,definition,config,authorized_by,authorized_at,created_at,status,changed_at,due_at) VALUES('m','API','http','{}','{}','owner',1,1,'DOWN',2,3)",
        )
        await q.run(
          "INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,failures,message,last_status) VALUES('i','m','open','Warning',2,2,1,'timeout','DOWN')",
        )
        await q.run(
          "INSERT INTO incident_history(id,incident_id,at,kind,detail) VALUES('h','i',2,'opened','timeout')",
        )
      })
      await migrate(db)
      await migrate(db)
      expect(await db.one('SELECT MAX(version) AS version FROM schema_migrations')).toEqual({
        version: 9,
      })
      expect(await db.one('SELECT * FROM incident_history')).toEqual({
        id: 'h',
        incident_id: 'i',
        at: 2,
        kind: 'opened',
        detail: 'timeout',
        author: null,
      })
      expect(await db.all('PRAGMA foreign_key_check')).toEqual([])
      expect(
        await db.run("INSERT INTO incident_history VALUES('n','i',3,'note','investigating','operator')"),
      ).toBe(1)
    } finally {
      await db.close()
    }
  })
  it.runIf(process.env.PULSE_TEST_POSTGRES)(
    'uses the same migrations and semantics with PostgreSQL',
    async () => {
      const db = await openPostgres(process.env.PULSE_TEST_POSTGRES!)
      try {
        await check(db)
      } finally {
        await db.close()
      }
    },
  )
})
