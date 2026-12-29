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
  assert.deepEqual(
    groupAwards([...awards, older], 2024)
      .flat()
      .map((a) => a.id),
    ['P029']
  )
})

it('keeps same-day stories and both recipients, but only one expression and one kind of praise', () => {
  const hit = (id: string, value: number, person = 0) => ({ id, day: 20000, person, value })
  const awards = [
    hit('P058', 53),
    hit('P058', 51, 1),
    hit('P037', 100),
    hit('P038', 115),
    hit('P243', 50),
    hit('P252', 67),
    hit('P144', 105),
    { ...hit('P150', 11), day: 19000 },
    { ...hit('P029', 100), missing: '?' },
  ]
  const recap = groupAwards(awards, 2024)
  assert.deepEqual(
    recap.map((g) => g.map((a) => a.id)),
    [['P058', 'P058'], ['P038'], ['P144'], ['P252']]
  )
  assert.equal(groupAwards([...awards, hit('P150', 12), hit('P029', 125)], 2024).length, 5)
  assert.equal(groupAwards(awards).flat().length, awards.length)
})

it('excludes rejected groups from both the collection and annual highlights before selecting awards', () => {
  const awards = ['C054', 'C055', 'P053', 'M039', 'C058', 'C061', 'P029', 'P035'].map((id, i) => ({
    id,
    day: 20000 + i,
    person: id.startsWith('P') ? i % 2 : -1,
    value: 1,
  }))
  assert.deepEqual(
    groupAwards(awards)
      .flat()
      .map((a) => a.id),
    ['P029', 'P035']
  )
  assert.deepEqual(
    groupAwards(awards, 2024)
      .flat()
      .map((a) => a.id),
    ['P029']
  )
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
