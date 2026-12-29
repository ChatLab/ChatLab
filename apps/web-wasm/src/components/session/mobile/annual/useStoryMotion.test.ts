import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'
import { useHourDrag } from './useStoryMotion'

test('vertical paging over the hour chart keeps the readout, while horizontal scrubbing selects hours', () => {
  const selected = ref(22)
  const chart = useHourDrag(selected)
  const touch = (clientX: number, clientY: number) =>
    ({
      pointerId: 1,
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX,
      clientY,
      currentTarget: { getBoundingClientRect: () => ({ left: 10, width: 360 }) },
    }) as unknown as PointerEvent
  chart.start(touch(188, 632))
  for (const [x, y] of [
    [188, 627.5],
    [189, 615],
    [223, 613],
    [202, 473],
  ]) {
    chart.follow(touch(x, y))
    assert.equal(selected.value, 22)
  }
  chart.start(touch(75, 503))
  chart.follow(touch(148, 506))
  assert.equal(selected.value, 9)
  chart.follow(touch(303, 507))
  assert.equal(selected.value, 19)
  chart.end()
  chart.follow(touch(100, 507))
  assert.equal(selected.value, 19)
})
