export type Point = { x: number; y: number }
export type YearFace = {
  corners: Point[]
  opacity: number
  label?: Point & { opacity: number }
  // 0 is the packed field, 1 is the readable calendar with space between months.
  spread: number
  // In the upper stack the nearer year passes in front of the next year.
  overNext?: number
  sweep?: number
}
export type StackCamera = (
  width: number,
  height: number,
  ms: number,
  count: number
) => {
  faces: YearFace[]
  done: boolean
}

export function ease(t: number) {
  const x = Math.max(0, Math.min(t, 1))
  return x * x * (3 - 2 * x)
}

export const volumes = [1, 10, 50, 100]
export function brightness(count: number) {
  return volumes.findLastIndex((n) => count >= n) + 1
}

// A separate low-resolution exposure keeps the light shafts out of the per-frame draw loop.
export function drawMist(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  const pixels = ctx.createImageData(width, height)
  const bell = (v: number) => Math.exp(-v * v)
  // Interpolate the same field at different scales so the beam diffuses into mist.
  const field = Float32Array.from({ length: 128 * 128 }, () => Math.random() - 0.5)
  function fog(x: number, y: number) {
    const i = Math.floor(x) + 128 * Math.floor(y)
    const a = x % 1,
      b = y % 1
    const top = field[i] * (1 - a) + field[i + 1] * a
    const bottom = field[i + 128] * (1 - a) + field[i + 129] * a
    return top * (1 - b) + bottom * b
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height
      const axis = v + 0.47 * u
      const haze = fog(u * 6, axis * 15) + 0.46 * fog(u * 16, axis * 37) + 0.24 * fog(u * 43, axis * 80)
      const ray = axis + 0.017 * haze
      const shaft = 0.45 * bell((ray - 0.57) * 13) + 0.34 * bell((ray - 0.67) * 17)
      const glow = shaft * u ** 3 + 0.16 * u * bell((ray - 0.6) * 5)
      const lower = 0.14 * bell((ray - 1.145) * 6) * u ** 2
      const i = 4 * (y * width + x)
      pixels.data[i] = 150
      pixels.data[i + 1] = 249
      pixels.data[i + 2] = 234
      pixels.data[i + 3] = (glow + lower) * (255 + haze * 100) + (Math.random() - 0.5) * 9
    }
  }
  ctx.putImageData(pixels, 0, 0)
  // Light scattered out of focus at the lower right, away from the year labels.
  for (const [u, v, radius, alpha, warm] of [
    [0.89, 0.59, 0.13, 0.13],
    [0.986, 0.675, 0.15, 0.27],
    [0.82, 0.727, 0.062, 0.32],
    [0.97, 0.76, 0.152, 0.5],
    [0.69, 0.796, 0.12, 0.22],
    [0.935, 0.85, 0.135, 0.45, true],
    [0.67, 0.922, 0.16, 0.24],
    [0.83, 0.976, 0.22, 0.3, true],
  ] as const) {
    const x = u * width,
      y = v * height,
      r = radius * width
    const light = ctx.createRadialGradient(x, y, 0, x, y, r)
    const tint = warm ? '255 216 183' : '122 244 227'
    light.addColorStop(0, 'rgb(' + tint + ' / ' + alpha + ')')
    light.addColorStop(0.4, 'rgb(' + tint + ' / ' + alpha * 0.7 + ')')
    light.addColorStop(1, 'transparent')
    ctx.fillStyle = light
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
}
