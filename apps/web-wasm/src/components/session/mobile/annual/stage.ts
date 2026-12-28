import type * as Three from 'three'
import { stride } from './particles'

export function createStage(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, T: typeof Three) {
  const renderer = new T.WebGLRenderer({ canvas, context })
  const scene = new T.Scene()
  const camera = new T.Camera()
  const geometry = new T.BufferGeometry()
  const uniforms = {
    clock: { value: 0 },
    progress: { value: 1 },
    resolution: { value: new T.Vector2() },
    density: { value: 1 },
  }
  // The two poses stay resident. Only the time and the mix change between frames.
  const material = new T.ShaderMaterial({
    uniforms,
    blending: T.AdditiveBlending,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      uniform float clock, progress, density;
      uniform vec2 resolution;
      attribute vec4 source, target, colorA, colorB;
      attribute vec2 flowA, flowB;
      varying vec4 tint;
      varying float sparkle;
      void main() {
        float id = float(gl_VertexID);
        float seed = fract(id * .618034);
        float phase = seed * 6.283185;
        float t = smoothstep(0., 1., (progress - seed*.23) * 1.3);
        float arc = 4. * t * (1.-t) * smoothstep(30.,180.,distance(source.xy,target.xy));
        vec4 pose = mix(source, target, t);
        vec2 flow = mix(flowA, flowB, t);
        vec2 p = pose.xy;
        p += sin(clock*.62 + phase) * flow;
        p += pose.w * vec2(2.9*cos(p.y*.022 + clock*.76) + sin(phase+clock),
                            4.3*sin(p.x*.019 + clock*.87) + cos(phase+clock));
        p += arc * (vec2(cos(phase),sin(phase)) * (12.+57.*seed) + vec2(p.y,-p.x)*.37);
        gl_Position = vec4(2.*p.x/resolution.x, -2.*p.y/resolution.y, 0., 1.);
        sparkle = step(.993,seed);
        gl_PointSize = max(1.,density * (pose.z + sparkle*15. + arc*seed*1.7));
        tint = mix(colorA,colorB,t);
        tint.a *= .79 + .31 * sin(clock*(1.2+seed*1.9) + id*1.43);
      }
    `,
    fragmentShader: `
      varying vec4 tint;
      varying float sparkle;
      void main() {
        vec2 p = abs(gl_PointCoord - .5)*2.;
        float r = dot(p,p);
        float core = exp(-15.*r);
        float halo = .18*exp(-3.8*r);
        float crossLight = exp(-42.*min(p.x,p.y))*exp(-3.*r)*sparkle;
        gl_FragColor = vec4((tint.rgb*(halo+core+crossLight)+core*core*.19)*tint.a,1.);
      }
    `,
  })
  const cloud = new T.Points(geometry, material)
  cloud.frustumCulled = false
  scene.add(cloud)
  function pose(data: Float32Array, name: string, letter: string) {
    const buf = new T.InterleavedBuffer(data, stride)
    geometry.setAttribute(name, new T.InterleavedBufferAttribute(buf, 4, 0))
    geometry.setAttribute('color' + letter, new T.InterleavedBufferAttribute(buf, 4, 4))
    geometry.setAttribute('flow' + letter, new T.InterleavedBufferAttribute(buf, 2, 8))
  }
  return {
    set(a: Float32Array, b: Float32Array, w: number, h: number, dpr: number) {
      geometry.dispose()
      pose(a, 'source', 'A')
      pose(b, 'target', 'B')
      geometry.setDrawRange(0, b.length / stride)
      uniforms.resolution.value.set(w, h)
      uniforms.density.value = dpr
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr))
        renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false)
    },
    draw(time: number, t: number) {
      uniforms.clock.value = time
      uniforms.progress.value = t
      renderer.render(scene, camera)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      renderer.dispose()
    },
  }
}

const sprites = new Map<number, HTMLCanvasElement>()
function sprite(data: Float32Array, i: number) {
  const color =
    (Math.round(data[i + 4] * 255) << 16) + (Math.round(data[i + 5] * 255) << 8) + Math.round(data[i + 6] * 255)
  const saved = sprites.get(color)
  if (saved) return saved
  const dot = document.createElement('canvas')
  dot.width = dot.height = 32
  const c = dot.getContext('2d')!
  const g = c.createRadialGradient(16, 16, 0, 16, 16, 16)
  const hex = '#' + color.toString(16).padStart(6, '0')
  g.addColorStop(0, '#fffbfb')
  g.addColorStop(0.15, hex + 'ee')
  g.addColorStop(0.44, hex + '3a')
  g.addColorStop(1, hex + '00')
  c.fillStyle = g
  c.fillRect(0, 0, 32, 32)
  if (sprites.size < 32) sprites.set(color, dot)
  return dot
}

export function raster(
  ctx: CanvasRenderingContext2D,
  a: Float32Array,
  b: Float32Array,
  time: number,
  progress: number,
  scale: number
) {
  const { width, height } = ctx.canvas
  ctx.setTransform(scale, 0, 0, scale, width / 2, height / 2)
  ctx.globalCompositeOperation = 'lighter'
  ctx.clearRect(-width / 2 / scale, -height / 2 / scale, width / scale, height / scale)
  for (let i = 0; i < b.length; i += stride) {
    const phase = i * 1.28,
      t = progress * progress * (3 - 2 * progress)
    const flow = Math.sin(time * 0.62 + phase)
    const x = (a[i] + a[i + 8] * flow) * (1 - t) + (b[i] + b[i + 8] * flow) * t
    const y = (a[i + 1] + a[i + 9] * flow) * (1 - t) + (b[i + 1] + b[i + 9] * flow) * t
    const size = (a[i + 2] * (1 - t) + b[i + 2] * t) * 1.31
    ctx.globalAlpha = Math.min(1, (a[i + 7] * (1 - t) + b[i + 7] * t) * (0.88 + 0.3 * Math.sin(time * 1.8 + phase)))
    ctx.drawImage(sprite(progress < 0.5 ? a : b, i), x - size * 0.5, y - size * 0.5, size, size)
  }
}
