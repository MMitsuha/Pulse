import { expect, it } from 'vitest'
import { statusServiceLimit } from '../packages/types/src'
import { serviceAdditions } from '../packages/web/src/pages/status/service-additions'
import { createServiceLabels } from '../packages/web/src/pages/status/service-labels'

const a = { id: 'a', name: 'Gateway', group: 'Core' }
const b = { id: 'b', name: 'Jobs', group: '' }
const c = { id: 'c', name: 'Replica', group: 'Core' }
const d = { id: 'd', name: 'Queue', group: 'Ungrouped' }

it('appends in monitor order without changing saved, edited or missing services', () => {
  const labels = createServiceLabels()
  const saved = { monitorId: 'c', name: 'Public replica', group: 'Database' }
  const missing = { monitorId: 'deleted', name: 'Retired', group: 'Legacy' }
  const edited = labels.edit({ monitorId: 'b', name: 'Jobs', group: 'Other' }, 'name', 'Background')
  const services = [saved, missing, edited]
  const monitors = [a, b, c, d, a]
  const options = serviceAdditions(services, monitors, labels, 'Ungrouped')
  expect(options.groups.get('Core')?.count).toBe(1)
  expect(options.groups.get('')?.disabled).toBe(true)
  expect(options.all.count).toBe(2)
  const next = options.all.append()
  expect(next.map((s) => s.monitorId)).toEqual(['c', 'deleted', 'b', 'a', 'd'])
  expect(services).toHaveLength(3)
  services.forEach((row, index) => expect(next[index]).toBe(row))
  expect(next[2].name).toBe('Background')
  const repeated = serviceAdditions(next, monitors, labels, 'Ungrouped')
  expect(repeated.all).toMatchObject({ count: 0, disabled: true })
  expect(repeated.all.append()).toBe(next)
})

it('distinguishes the empty group, literal localized names and special characters', () => {
  const monitors = [b, d, { ...a, group: '未分组' }, { ...c, group: 'group:East  Zone' }]
  for (const locale of ['未分组', 'Ungrouped']) {
    const options = serviceAdditions([], monitors, createServiceLabels(), locale)
    for (const { group, id, name } of monitors) {
      expect(options.groups.get(group)?.append()).toEqual([
        { monitorId: id, name, group: group || locale },
      ])
    }
  }
})

it('keeps public suggestions linked by row, filters endpoints and copies no private metadata', () => {
  const labels = createServiceLabels()
  const monitors = [
    { ...a, name: 'https://private.test/api', group: '10.0.0.1', config: { url: 'private' } },
    { ...b, name: '::1', group: 'HTTPS://private.test' },
    { ...c, name: 'A'.repeat(99) + '🟢', group: '[2001:db8::1]' },
  ]
  const rows = serviceAdditions([], monitors, labels, '未分组').all.append()
  expect(rows).toEqual([
    { monitorId: 'a', name: '', group: '未分组' },
    { monitorId: 'b', name: '', group: '未分组' },
    { monitorId: 'c', name: 'A'.repeat(99), group: '未分组' },
  ])
  expect(labels.select(rows[2], a, '未分组')).toEqual({ monitorId: 'a', name: 'Gateway', group: 'Core' })
  expect(labels.select(labels.edit(rows[0], 'name', 'API'), d, '未分组')).toEqual({
    monitorId: 'd',
    name: 'API',
    group: 'Ungrouped',
  })
})

it('does not overwrite or strand a row that still needs a monitor', () => {
  const draft = [{ monitorId: '', name: 'Custom name', group: 'Custom group' }]
  const options = serviceAdditions(draft, [b], createServiceLabels(), 'Ungrouped')
  expect(options.unfinished).toBe(0)
  expect(options.all.disabled).toBe(true)
  expect(options.groups.get('')?.append()).toBe(draft)
  expect(options.all.append()).toBe(draft)
})

it('rejects oversized batches as a whole and accepts an exact fit after deduplication', () => {
  const labels = createServiceLabels()
  const rows = Array.from({ length: statusServiceLimit - 1 }, (_, index) => ({
    monitorId: index === 0 ? a.id : String(index),
    name: 'Service',
    group: 'Public',
  }))
  const monitors = [a, b, c, { ...d, group: 'Core' }]
  const options = serviceAdditions(rows, monitors, labels, 'Ungrouped')
  expect(options.remaining).toBe(1)
  expect(options.all).toMatchObject({ count: 3, disabled: true })
  expect(options.groups.get('Core')?.append()).toBe(rows)
  expect(options.all.append()).toBe(rows)
  const full = options.groups.get('')!.append()
  expect(full).toHaveLength(statusServiceLimit)
  expect(serviceAdditions(full, monitors, labels, 'Ungrouped').all.append()).toBe(full)
  expect(serviceAdditions(rows, [a, b, b], labels, 'Ungrouped').all.append()).toEqual(full)
})
