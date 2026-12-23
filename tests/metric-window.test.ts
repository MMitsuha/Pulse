import { it, expect } from 'vitest'
import { openSqlite } from '../plugins/database-sqlite'
import { migrate } from '../packages/server/src'
import { history, ratios } from '../plugins/statistics/window'

it('uses the same rolling 24h for monitor and overall ratios at minute and hour boundaries', async () => {
  const db = await openSqlite(':memory:')
  try {
    await migrate(db)
    const now = Date.UTC(2026, 10, 12, 14, 30),
      hour = 3600000
    await db.run(`INSERT INTO monitors(id,name,provider,definition,config,authorized_by,authorized_at,created_at,status,changed_at,due_at)
   VALUES('id','local','test','{}','','test',0,0,'UP',0,0)`)
    const start = now - hour * 24
    for (const [at, ok] of [
      [start - 1, 1],
      [start, 0],
      [now - 10, 1],
    ]) {
      await db.run("INSERT INTO monitor_results VALUES(?,'id',?,'UP',?,10,'',NULL,NULL,1)", [
        String(at),
        at,
        ok,
      ])
    }
    await db.run("INSERT INTO metrics VALUES('id','hour',?,2,1,20,10)", [start - hour / 2])
    await db.run("INSERT INTO metrics VALUES('id','hour',?,1,1,10,10)", [now - hour / 2])
    expect(await history(db, '24h', undefined, now)).toMatchObject({ samples: 2, uptime: 50 })
    expect((await ratios(db, now)).get('id')).toBe(50)
    expect(await history(db, '24h', 'id', now + 1)).toMatchObject({ samples: 1, uptime: 100 })
    expect(await history(db, '24h', 'id', now + hour / 2)).toMatchObject({ samples: 1, uptime: 100 })
  } finally {
    await db.close()
  }
})
