import type { calendarTimeline } from './calendar'
import { brightness, ease, type Point, type StackCamera, type YearFace } from './calendarLights'

const mix = (a: number, b: number, t: number) => a + (b - a) * t

// Project one parallel plane per year. The camera only moves during the entrance.
const unfold: StackCamera = (width, height, ms, count) => {
  const last = count - 1
  const t = Math.min(1, ms / (3900 + Math.min(last, 10) * 155))
  const wide = width >= 520 && height < 540
  const orbit = ease(t / 0.79)
  const opening = ease((t - 0.06) / 0.66)
  const roll = -0.15 - 0.26 * orbit - 0.11 * Math.sin(orbit * Math.PI)
  const pitch = 1.03 - 0.32 * orbit
  const yaw = -0.36 + 0.34 * orbit
  const cos = Math.cos(roll),
    sin = Math.sin(roll)
  const ux = Math.cos(yaw) * cos - Math.sin(yaw) * Math.sin(pitch) * sin
  const uy = Math.cos(yaw) * sin + Math.sin(yaw) * Math.sin(pitch) * cos
  const vx = -Math.cos(pitch) * sin,
    vy = Math.cos(pitch) * cos
  const zx = -Math.sin(yaw) * Math.cos(pitch),
    zy = Math.sin(pitch)
  const focal = 53
  const span = Math.min(1, last / 8)
  const compact = ease((715 - height) / 155)
  const viewWidth = width * (wide ? 0.52 : 0.9)
  const viewHeight = height * (wide ? 0.55 : 0.54 - 0.085 * compact)
  const spread = (0.22 + 0.78 * opening) * span
  const rise = Math.max(16, Math.min(33, (33 * viewHeight) / viewWidth - 14))
  const planes = Array.from({ length: count }, (_, index) => {
    const depth = (last - index) / last
    const travel = depth * spread * (1 + (1 - depth) * 0.25 * Math.sin(opening * Math.PI))
    const distance = focal * (1 + travel * 0.48)
    return [
      [-12, -8],
      [12, -8],
      [12, 8],
      [-12, 8],
    ].map(([x, y]) => {
      const k = distance / (distance - zx * x - zy * y)
      return {
        x: (((ux * x + vx * y) * focal) / distance - 11.5 * travel) * k,
        y: (((uy * x + vy * y) * focal) / distance + rise * travel) * k,
      }
    })
  })
  const xs = planes.flat().map((p) => p.x),
    ys = planes.flat().map((p) => p.y)
  const scale = Math.min(
    viewWidth / (Math.max(...xs) - Math.min(...xs)),
    viewHeight / (Math.max(...ys) - Math.min(...ys))
  )
  const cx = width * (wide ? 0.722 : 0.535) - ((Math.max(...xs) + Math.min(...xs)) * scale) / 2
  const cy = height * (wide ? 0.54 : 0.507 + compact * 0.032) - ((Math.max(...ys) + Math.min(...ys)) * scale) / 2
  const slots = Math.max(1, Math.floor((viewHeight * rise * span) / ((rise * span + 24) * 24)))
  const stride = Math.max(1, Math.ceil((last - 1) / slots))
  let previousY = Infinity
  const faces = planes.map((points, i) => {
    const depth = (last - i) / last
    const corners = points.map((p) => ({ x: cx + p.x * scale, y: cy + p.y * scale }))
    let label
    if (i % stride === 0 || i === last) {
      const newest = i === last
      const corner = corners[newest ? 1 : 0]
      const x = Math.max(20, Math.min(width - 20, corner.x + (newest ? 10 : -20)))
      const y = newest ? Math.max(73, corner.y - 17) : Math.min(previousY - 24, corner.y - 2)
      const reveal = newest ? ease(t / 0.24) : ease((t - 0.27 - (1 - depth) * 0.26) / 0.18)
      previousY = y
      label = { x, y, opacity: (1 - depth * 0.28) * reveal }
    }
    return { corners, opacity: 1 - depth * 0.4, label, spread: 0, sweep: (t - depth * 0.2) / 0.72 }
  })
  return { faces, done: t >= 0.92 }
}

// The month labels and the date hit targets use this same rectangle.
export function calendarBounds(width: number, height: number) {
  const wide = width >= 520 && height < 540
  const w = Math.min(width * (wide ? 0.55 : 0.9), height * (wide ? 1.08 : 0.61), 600)
  const h = wide ? Math.min(height - 128, w * 0.76) : Math.min(height * 0.38, w * 0.93)
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h, wide }
}

function separate(w: number, h: number, selected: number, count: number): YearFace[] {
  const { left, top, width, height, wide } = calendarBounds(w, h)
  const size = wide ? Math.min(left * 0.8, h * 0.32) : Math.min(width * 0.47, (top - 74) * 0.95)
  return Array.from({ length: count }, (_, index) => {
    if (index === selected) {
      const right = left + width,
        bottom = top + height
      return {
        corners: [
          { x: left, y: top },
          { x: right, y: top },
          { x: right, y: bottom },
          { x: left, y: bottom },
        ],
        opacity: 1,
        spread: 1,
      }
    }
    // Leave each stack on its original side. The nearest neighbours remain selectable.
    const sign = Math.sign(index - selected)
    const rank = Math.abs(index - selected) - 1
    const span = size * (1 - Math.min(0.35, rank * 0.07))
    const offset = rank * size * 0.105
    const x = w / 2 + sign * ((wide ? width / 2 + left * 0.55 : width * 0.265) + offset * 0.65)
    const y = h / 2 - sign * ((wide ? h * 0.135 : height / 2 + size * 0.39 + (sign > 0 ? 14 : 40)) + offset)
    const corners = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ].map(([a, b]) => ({
      x: x + (0.92 * a + 0.23 * b) * span,
      y: y + (-0.35 * a + 0.39 * b) * span,
    }))
    const label =
      rank === 0
        ? {
            x: wide ? x : x - sign * size * 0.46,
            y: y + sign * (wide ? size * 0.5 : size * 0.33),
            opacity: 1,
          }
        : undefined
    return {
      corners,
      opacity: 0.78 * ease(1 - rank / 5),
      spread: 0,
      overNext: sign > 0 ? 1 : 0,
      label,
    }
  })
}

function interpolate(a: YearFace, b: YearFace, t: number): YearFace {
  const focus = a.spread !== b.spread
  const f = focus ? ease((t - (b.spread ? 0.12 : 0)) / 0.88) : ease(t)
  let label = t < 0.5 ? a.label : b.label
  if (a.label && b.label) {
    label = {
      x: mix(a.label.x, b.label.x, f),
      y: mix(a.label.y, b.label.y, f),
      opacity: mix(a.label.opacity, b.label.opacity, f),
    }
  } else if (label) {
    label = { ...label, opacity: label.opacity * ease((Math.abs(t - 0.5) - 0.27) / 0.23) }
  }
  return {
    corners: b.corners.map((p, i) => ({ x: mix(a.corners[i].x, p.x, f), y: mix(a.corners[i].y, p.y, f) })),
    opacity: mix(a.opacity, b.opacity, f),
    spread: mix(a.spread, b.spread, ease((t - (b.spread ? 0.34 : 0)) / 0.66)),
    overNext: mix(a.overNext ?? 0, b.overNext ?? 0, f),
    label,
  }
}

// A signed distance to the edges works for tilted faces as well as the centred year.
function outline(corners: Point[]) {
  const path = new Path2D()
  const edges = corners.map((a, i) => {
    const b = corners[(i + 1) % 4]
    path.lineTo(a.x, a.y)
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    return { x: a.x, y: a.y, nx: (a.y - b.y) / length, ny: (b.x - a.x) / length }
  })
  path.closePath()
  function distance(x: number, y: number) {
    let min = Infinity
    for (const e of edges) min = Math.min(min, (x - e.x) * e.nx + (y - e.y) * e.ny)
    return min
  }
  return { path, distance }
}

// Bake the soft light once. Only the square cores carry message volume.
function lamp(level: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 72
  const ctx = canvas.getContext('2d')!
  const glow = ctx.createRadialGradient(36, 36, 0, 36, 36, 36)
  glow.addColorStop(0, '#97fff2')
  glow.addColorStop(0.34, '#63f8e044')
  glow.addColorStop(1, '#35ecca00')
  ctx.globalAlpha = [0, 0.13, 0.36, 0.66, 0.98][level]
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 72, 72)
  ctx.globalAlpha = 1
  const size = [6, 10, 11, 13, 15][level]
  ctx.fillStyle = ['#7de3d5', '#89e2db', '#a1f5eb', '#ccfffa', '#f5fffd'][level]
  ctx.fillRect(36 - size / 2, 36 - size / 2, size, size)
  return canvas
}

export function createUnfold(
  ctx: CanvasRenderingContext2D,
  calendar: ReturnType<typeof calendarTimeline>,
  camera: StackCamera = unfold
) {
  const lamps = Array.from({ length: 5 }, (_, i) => lamp(i))
  const { layers } = calendar
  const fields = layers.map(({ year, counts }) => {
    const lengths = Array.from({ length: 12 }, (_, i) => new Date(year, i + 1, 0).getDate())
    return counts.flatMap((n, i) => {
      const m = Math.floor(i / 31),
        d = i % 31
      if (d >= lengths[m]) return []
      const mx = m % 3,
        my = Math.floor(m / 3),
        dx = ((d % 8) + 0.5) / 8,
        dy = (Math.floor(d / 8) + 0.5) / 4
      return [
        {
          u: (mx + dx) / 3,
          v: (my + dy) / 4,
          monthU: mx * 0.35 + dx * 0.3,
          monthV: (my + 0.3 + dy * 0.7) / 4,
          level: brightness(n),
        },
      ]
    })
  })
  let current: YearFace[] = []
  let start: YearFace[] = []
  let chosen: number | undefined
  let since = 0,
    duration = 0
  return (w: number, h: number, ms: number, selected: number | undefined, snap: boolean) => {
    ctx.clearRect(0, 0, w, h)
    if (chosen !== selected) {
      // Start from what was actually displayed, including a partially completed turn.
      start = current
      duration = chosen === undefined ? 1260 : selected === undefined ? 960 : 880
      since = ms
      chosen = selected
    }
    const turn = snap || !start.length ? 1 : Math.min(1, (ms - since) / duration)
    if (turn >= 1) start = []
    const target =
      chosen === undefined
        ? camera(w, h, ms, layers.length)
        : { faces: separate(w, h, chosen, layers.length), done: true }
    current = start.length ? target.faces.map((b, i) => interpolate(start[i], b, turn)) : target.faces
    const surfaces = current.map((face) => outline(face.corners))
    const years = current.flatMap(({ label }, index) =>
      label
        ? [
            {
              index,
              year: layers[index].year,
              style: { left: label.x + 'px', top: label.y + 'px', opacity: label.opacity },
            },
          ]
        : []
    )
    const ratio = ctx.getTransform().a
    for (const [index, face] of current.entries()) {
      const { opacity, corners, spread, sweep } = face
      if (opacity <= 0) continue
      const [a, b, c, d] = corners
      // Crossfade the two masks so the hidden lights never all appear at once.
      const earlier = current[index - 1]?.overNext ?? 0
      const later = 1 - (face.overNext ?? 0)
      const cover = later - earlier
      if (spread < 1 && cover) {
        const front = surfaces[index + Math.sign(cover)]
        const path = new Path2D(surfaces[index].path)
        ctx.save()
        ctx.clip(path)
        if (front) path.addPath(front.path)
        const reflection = ctx.createLinearGradient(d.x, d.y, b.x, b.y)
        reflection.addColorStop(0, '#6ff5e52c')
        reflection.addColorStop(0.32, '#41cec413')
        reflection.addColorStop(0.62, '#0636380a')
        reflection.addColorStop(1, '#93fffb18')
        ctx.globalAlpha = opacity * (1 - spread) * Math.abs(cover)
        ctx.fillStyle = reflection
        ctx.fill(path, 'evenodd')
        ctx.restore()
      }
      const ux = (b.x - a.x + (c.x - d.x)) / 48,
        uy = (b.y - a.y + (c.y - d.y)) / 48
      const vx = (d.x - a.x + (c.x - b.x)) / 32,
        vy = (d.y - a.y + (c.y - b.y)) / 32
      const cell = Math.hypot(ux, uy)
      const shadow = Math.min(cell * 1.12, (h * 0.135) / (layers.length - 1))
      const fromEarlier = earlier * Math.min(1, (current[index - 1]?.opacity ?? 0) * 3)
      const fromLater = later * Math.min(1, (current[index + 1]?.opacity ?? 0) * 3)
      ctx.save()
      for (const point of fields[index]) {
        const u = mix(point.u, point.monthU, spread),
          v = mix(point.v, point.monthV, spread)
        const x = mix(mix(a.x, b.x, u), mix(d.x, c.x, u), v)
        const y = mix(mix(a.y, b.y, u), mix(d.y, c.y, u), v)
        let visibility = 1
        if (fromEarlier) visibility -= fromEarlier * ease(1 + surfaces[index - 1].distance(x, y) / shadow)
        if (fromLater) visibility -= fromLater * ease(1 + surfaces[index + 1].distance(x, y) / shadow)
        if (visibility < 0.01) continue
        const shine = sweep === undefined ? 0 : Math.max(0, 1 - Math.abs(24 * u - 6.4 * v + 11.2 - 42 * sweep) / 3)
        const size = mix(2.62 + shine * 0.37, 2.08, spread)
        ctx.globalAlpha = Math.min(1, opacity * visibility * (point.level ? 0.95 + shine * 0.55 : 0.41))
        ctx.setTransform(ux * ratio, uy * ratio, vx * ratio, mix(vy, cell, spread) * ratio, x * ratio, y * ratio)
        ctx.drawImage(lamps[point.level], -size / 2, -size / 2, size, size)
      }
      ctx.restore()
    }
    return {
      years,
      done: turn >= 1 && target.done,
      turn,
      hit(x: number, y: number) {
        const index = surfaces.findLastIndex((s, i) => current[i].opacity > 0.1 && s.distance(x, y) >= 0)
        // Each retreating group has one exposed year and one matching label.
        if (chosen !== undefined && turn >= 0.75 && index >= 0) return chosen + Math.sign(index - chosen)
        return index
      },
    }
  }
}
