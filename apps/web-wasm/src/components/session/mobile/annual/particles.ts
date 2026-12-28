import type { AnnualReport } from '../useAnnualReport'

// Positions are relative to the centre, in units of 1/400 of the artwork width.
const { sin, PI, sqrt } = Math
const tau = PI * 2
const white = 0xfff9f2,
  ice = 0x78dcff,
  blue = 0x677bff,
  gold = 0xffd287
const spectrum = [0x749eff, 0xff72b0, 0x4ce8cd, 0xff9744, 0x749eff]
export const stride = 10
export function topicX(i: number) {
  return Math.sin((i - 3) * 0.53) * 49
}

function textPixels(label: string) {
  const surface = document.createElement('canvas')
  surface.width = 800
  surface.height = 400
  const ctx = surface.getContext('2d')!
  ctx.font = '800 310px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const width = Math.min(1, 720 / ctx.measureText(label).width)
  ctx.scale(width, width)
  ctx.fillText(label, 400 / width, 200 / width)
  const data = ctx.getImageData(0, 0, 800, 400).data
  const points: number[] = []
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 120) points.push(i / 4)
  return points
}

export function field(
  scene: string,
  focus: number,
  report: AnnualReport,
  label: string,
  count: number,
  width: number,
  height: number
) {
  const points = new Float32Array(count * stride)
  let seed = report.year + 71
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const noise = () => rand() + rand() + rand() - 1.5
  const letters = scene === 'hush' ? textPixels(label) : []
  const selectedMonth = focus < 0 ? report.months.findIndex((m) => m.representative) : focus
  let offset = 0
  // Values shared by the GPU and the raster fallback: pose, light, and local flow.
  function point(x: number, y: number, rgb: number, light: number, size: number, drift = 1, dx = 0, dy = 0) {
    points[offset++] = x
    points[offset++] = y
    points[offset++] = size
    points[offset++] = drift
    points[offset++] = (rgb >> 16) / 255
    points[offset++] = ((rgb >> 8) & 255) / 255
    points[offset++] = (rgb & 255) / 255
    points[offset++] = light
    points[offset++] = dx
    points[offset++] = dy
  }
  for (let i = 0; i < count; i++) {
    const t = rand(),
      a = t * tau,
      v = rand(),
      u = rand(),
      z = noise()
    const size = 1.8 + 5.6 * v ** 3
    const light = 0.19 + 0.65 * u ** 2
    if (i < count * 0.072 || scene === 'scatter') {
      const near = v > 0.974
      const star = i < count * 0.072
      point(
        (t - 0.5) * width,
        (u - 0.5) * height,
        v < 0.4 ? ice : white,
        star ? (near ? 0.07 : light * 0.76) : 0.058,
        star ? (near ? 34 + rand() * 70 : size) : 1.8,
        3,
        9,
        -18
      )
    } else if (scene === 'fan') {
      const radius = 78 + 70 * v
      point(Math.cos(a) * radius, sin(a) * radius, spectrum[Math.floor(((i % 12) + 1) / 3)], light * 0.65, size)
    } else if (scene === 'topics') {
      const m = i % 12
      const current = m === selectedMonth
      const volume = sqrt(report.months[m].count / report.peakMonth.count)
      const center = ((m + 0.5) / 12 - 0.5) * 0.52 * height - height * 0.015
      const x = (t - 0.5) * (230 + volume * 240)
      const distance = Math.abs(x - topicX(m))
      const bend = sin(a + m * 0.56) * (11 + 9 * volume) + (v - 0.5) * volume * 14
      // Leave a quiet space at the label. The two ends carry the month colour.
      const strength = Math.min(1, Math.max(0, (distance - 46) / 47))
      point(
        x,
        center + bend * strength + z * (u < 0.88 ? 1.8 : 16),
        v > 0.86 ? white : spectrum[Math.floor((m + 1) / 3)],
        (current ? 1.45 : 0.72) * volume * (0.05 + strength) * (0.4 + u),
        size * (current ? 1.18 : 1),
        0.23,
        4,
        sin(a) * 3
      )
    } else if (scene === 'hush' && letters.length) {
      const pixel = letters[Math.floor(t * letters.length)]
      const blur = u < 0.84 ? 0.75 : 4 + 88 * rand() ** 3
      point(
        ((pixel % 800) - 400) * 0.43 + z * blur,
        (Math.floor(pixel / 800) - 200) * 0.43 + noise() * blur - 14,
        v < 0.14 ? gold : v < 0.44 ? blue : ice,
        light * 1.36,
        size,
        0.21,
        blur * 0.24,
        blur * 0.18
      )
    }
  }
  return points
}
