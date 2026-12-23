import { expect, it } from 'vitest'
import { createServiceLabels } from '../../packages/web/src/pages/status/service-labels'

const blank = { monitorId: '', name: '', group: '' }
const gateway = { id: 'a', name: 'Gateway', group: 'Main' }
const store = { id: 'b', name: 'Store', group: 'Public' }
const origin = { id: 'c', name: 'Origin', group: 'Network' }

it('keeps manual labels even after a matching suggestion and a second switch', () => {
  const labels = createServiceLabels()
  let row = labels.select(blank, gateway, 'Ungrouped')
  row = labels.edit(row, 'group', 'Public')
  row = labels.select(row, store, 'Ungrouped')
  row = labels.select(row, origin, 'Ungrouped')
  expect(row).toEqual({ monitorId: 'c', name: 'Origin', group: 'Public' })

  row = labels.edit(row, 'group', '')
  row = labels.edit(row, 'name', 'Gateway')
  row = labels.select(row, gateway, 'Ungrouped')
  expect(row.group).toBe('Main')
  row = labels.select(row, store, 'Ungrouped')
  expect(row).toEqual({ monitorId: 'b', name: 'Gateway', group: 'Public' })
})

it('keeps saved labels when replacing a monitor and tracks new suggestions by row', () => {
  const labels = createServiceLabels()
  const saved = { monitorId: 'a', name: 'Gateway', group: 'Main' }
  const row = labels.select(blank, { ...store, group: '' }, '未分组')
  expect(row.group).toBe('未分组')
  expect(labels.select(saved, origin, 'Ungrouped')).toEqual({ ...saved, monitorId: 'c' })
  expect(labels.select(row, origin, 'Ungrouped')).toEqual({
    monitorId: 'c',
    name: 'Origin',
    group: 'Network',
  })
})
