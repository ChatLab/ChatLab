import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, ref } from 'vue'
import { useReportMusic } from './useReportMusic'

test('remembers a manual pause across reloads until the listener turns music back on', (t) => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  const scope = effectScope()
  t.after(() => scope.stop())
  const open = () => scope.run(() => useReportMusic(ref<HTMLAudioElement>(), 'report.m4a', storage))!

  const first = open()
  first.startMusic()
  assert.equal(first.music.value, true)
  first.music.value = false

  const paused = open()
  paused.startMusic()
  assert.equal(paused.music.value, false)
  paused.music.value = true
  paused.stopMusic()

  const restored = open()
  assert.equal(restored.music.value, false)
  restored.startMusic()
  assert.equal(restored.music.value, true)
})
