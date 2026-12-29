import assert from 'node:assert/strict'
import { it } from 'node:test'
import { wordStory } from './wordStory'

function term(word: string, months: number[]) {
  return { word, months, count: months.reduce((sum, n) => sum + n, 0) }
}

it('counts intervening months, including a single mention below a monthly ranking cutoff', () => {
  const activity = Array(12).fill(9)
  const ski = term('ski', [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0])
  assert.deepEqual(wordStory([ski], activity), { kind: 'gap', term: ski, from: 1, to: 10, gap: 8 })
  const once = term('ski', [0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0])
  assert.deepEqual(wordStory([once], activity), { kind: 'gap', term: once, from: 5, to: 10, gap: 4 })
  activity[5] = 0
  assert.equal(wordStory([ski], activity), undefined)
  assert.equal(wordStory([term('unknown', [])], activity), undefined)
})

it('chooses one annual pattern and skips peaks explained solely by a short history', () => {
  const steady = term('coffee', Array(12).fill(1))
  const peak = term('moving', [1, 0, 1, 2, 58, 1, 1, 0, 0, 0, 0, 0])
  const year = Array(12).fill(10)
  assert.deepEqual(wordStory([peak, steady], year), { kind: 'steady', term: steady, active: 12 })
  assert.deepEqual(wordStory([peak], year), { kind: 'peak', term: peak, month: 4 })
  const brief = term('weekend', [12, ...Array(11).fill(0)])
  assert.equal(wordStory([brief], brief.months), undefined)
})
