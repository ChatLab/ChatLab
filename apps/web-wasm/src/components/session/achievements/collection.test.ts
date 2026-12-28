import assert from 'node:assert/strict'
import { it } from 'node:test'
import { categorizeAwards, groupAwards } from './collection'

it('shows the highest level once and preserves both recipients and earlier years in the collection', () => {
  const awards = ['C001', 'C002', 'P020', 'P021', 'P021', 'M021', 'M102', 'H076', 'P033', 'Y001', 'P029', 'P035'].map(
    (id, i) => ({ id, day: 20000 + i, person: id.startsWith('P') ? i % 2 : -1, value: i + 1 })
  )
  const older = { ...awards[9], day: 19000, year: 2022 }
  const all = groupAwards([...awards, older])
  assert.deepEqual(
    all.map((a) => a[0].id),
    ['C002', 'P021', 'M102', 'P033', 'Y001', 'P029', 'P035']
  )
  assert.deepEqual(new Set(all[1].map((a) => a.person)), new Set([0, 1]))
  assert.equal(all.flat().length, 13)
  const recap = groupAwards([...awards, older], 2024)
  assert.equal(recap.length, 5)
  assert.ok(!recap.flat().includes(older))
})

it('does not fill empty annual slots with the same recipient and same day again', () => {
  const awards = ['H015', 'M012', 'P007', 'P008'].map((id) => ({
    id,
    person: id.startsWith('P') ? 0 : -1,
    day: 20000,
    value: 1,
  }))
  assert.equal(groupAwards(awards, 2024).length, 2)
  assert.equal(groupAwards(awards).length, 4)
})

it('excludes rejected groups from both the collection and annual highlights before selecting awards', () => {
  const awards = ['C054', 'C055', 'P053', 'M039', 'C058', 'C061', 'P029', 'P035'].map((id, i) => ({
    id,
    day: 20000 + i,
    person: id.startsWith('P') ? i % 2 : -1,
    value: 1,
  }))
  for (const year of [undefined, 2024]) {
    assert.deepEqual(
      groupAwards(awards, year)
        .flat()
        .map((a) => a.id),
      ['P029', 'P035']
    )
  }
})

it('places each earned group in one section and keeps variants and levels together', () => {
  const awards = ['I029', 'C001', 'C002', 'M155', 'P029', 'P243', 'M156', 'P253', 'M039'].map((id, i) => ({
    id,
    person: -1,
    value: 1,
    day: 20000 + i,
  }))
  const sections = categorizeAwards(groupAwards(awards))
  assert.deepEqual(
    sections.map((s) => s.key),
    ['milestones', 'persona', 'memes', 'partners', 'rhythm', 'scenes', 'annual']
  )
  assert.deepEqual(
    sections.map((s) => s.groups.map((g) => g[0].id)),
    [['C002'], ['P029'], ['P243'], ['M156'], ['P253'], ['M155'], ['I029']]
  )
})
