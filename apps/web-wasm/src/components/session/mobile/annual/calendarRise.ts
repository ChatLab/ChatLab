import { ease, type StackCamera } from './calendarLights'

// The alternate development preview lifts one year at a time. Both entrances
// hand their actual projected corners to the same interactive calendar.
export const rise: StackCamera = (w, h, ms, count) => {
  const last = count - 1
  const step = Math.min(1090, 3500 / last)
  const finish = step * last + 1300
  const t = Math.min(ms - 380, finish)
  const wide = w >= 520 && h < 540
  const span = Math.min(w * (wide ? 0.54 : 1), h * (wide ? 0.84 : 0.61))
  const left = (w - span) / 2 + (wide ? 0.22 * w : 0)
  const ceiling = wide ? Math.max(h * 0.363, span * 0.25 + 60) : Math.max(h * 0.354, 0.183 * h + 126)
  const bottom = wide ? h * 0.845 : Math.min(h * 0.77, h - 148)
  const depth = Math.max(32, bottom - ceiling - span * 0.25)
  const gap = Math.min(depth / last, 0.102 * h)
  const stride = Math.ceil(24 / gap)
  const top = ceiling + 0.48 * (depth - gap * last)
  const depthFade = ease((last - 1) / 3)
  const push = ease(t / finish)
  const angle = -0.422 - 0.14 * (1 - push)
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  const size = span * (0.633 - 0.047 * depthFade - 0.055 * (1 - push))
  const faces = Array.from({ length: count }, (_, i) => {
    const elapsed = t - i * step
    const lift = ease(elapsed / Math.min(940, 1.76 * step))
    const age = last - i
    const distance = age / last
    const alpha = ease(elapsed / Math.min(500, step))
    const z = 1 + (0.25 + 0.23 * depthFade) * distance + 0.12 * (1 - lift)
    const ox = left + span * (0.105 + (0.085 + 0.058 * depthFade) * (1 - distance) - 0.015 * (1 - lift))
    const oy = top + gap * age + 0.44 * gap * (1 - lift) + (1 - push) * (1 - distance) * h * 0.045
    const corners = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ].map(([u, v]) => {
      const s = size / (z + 0.04 * u - 0.063 * v)
      return { x: ox + s * (u * cos - 0.7 * v * sin), y: oy + s * (u * sin + 0.7 * v * cos) }
    })
    const label =
      i === last
        ? { x: corners[1].x + (wide ? 35 : 13), y: Math.max(76, corners[1].y - (wide ? 0 : 14)), opacity: alpha }
        : i % stride === 0
          ? { x: ox - 11, y: oy - 13, opacity: alpha }
          : undefined
    return {
      corners,
      label,
      spread: 0,
      opacity: alpha * (1 - distance * 0.45),
      sweep: elapsed / Math.min(900, step * 1.22),
    }
  })
  return { faces, done: t >= finish }
}
