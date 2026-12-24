import assert from 'node:assert/strict'
import { it } from 'node:test'
import { createImportSelection } from './preparedImportFlow'

it('discards late uploads and releases pending selections without deleting an active import', async () => {
  const released: string[] = []
  const selection = createImportSelection(async (id) => {
    released.push(id)
  })
  const slow = selection.start()
  const current = selection.start()
  assert.equal(current.keep('manual'), true)
  assert.equal(slow.keep('old'), false)
  selection.clear()
  selection.clear()
  assert.deepEqual(released, ['old', 'manual'])
  selection.start().keep('telegram')
  const active = selection.take()
  selection.clear()
  assert.equal(active, 'telegram')
  assert.deepEqual(released, ['old', 'manual'])
  await selection.release(active)
  assert.deepEqual(released, ['old', 'manual', 'telegram'])
})
