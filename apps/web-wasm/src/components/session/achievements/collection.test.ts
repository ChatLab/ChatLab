import assert from 'node:assert/strict'
import { it } from 'node:test'
import { groupAwards } from './collection'

it('shows the highest level once and preserves both recipients and earlier years in the collection', () => {
  const awards = ['C001', 'C002', 'P023', 'P024', 'P114', 'M081', 'M082', 'H060', 'H043', 'Y001', 'X097', 'X098'].map(
    (id, i) => ({ id, day: 20000 + i, person: id.startsWith('P') ? i % 2 : -1, value: i + 1 })
  )
  const older = { ...awards[9], day: 19000, year: 2022 }
  const all = groupAwards([...awards, older])
  assert.deepEqual(
    all.map((a) => a[0].id),
    ['C002', 'P024', 'M081', 'H043', 'Y001', 'X097', 'X098']
  )
  assert.deepEqual(new Set(all[1].map((a) => a.person)), new Set([0, 1]))
  assert.equal(all.flat().length, 13)
  const recap = groupAwards([...awards, older], 2024)
  assert.equal(recap.length, 5)
  assert.ok(!recap.flat().includes(older))
})

it('does not fill empty annual slots with the same recipient and same day again', () => {
  const awards = ['H001', 'M010', 'P007', 'P008'].map((id) => ({
    id,
    person: id.startsWith('P') ? 0 : -1,
    day: 20000,
    value: 1,
  }))
  assert.equal(groupAwards(awards, 2024).length, 2)
  assert.equal(groupAwards(awards).length, 4)
})
