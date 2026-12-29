<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { field } from './particles'
import { createStage, raster } from './stage'
import type { AnnualReport } from '../useAnnualReport'

const props = defineProps<{
  scene: string
  isPrivate: boolean
  focus: number
  duration: number
  report: AnnualReport
}>()
const motion = usePreferredReducedMotion()
const { t } = useI18n()
const color = computed(() => {
  if ((props.scene === 'almanac' || props.scene === 'almanacA') && !props.report.history?.terms) return 'folded'
  if (props.scene === 'seasons') return 'season' + Math.max(0, props.focus)
  if (
    props.scene === 'night' &&
    props.focus !== 1 &&
    props.report.pair.length &&
    props.report.mutualMornings.some((m) => m.length)
  )
    return 'dawn'
  return props.scene
})
const artwork = computed(() =>
  props.scene === 'hush' || (props.scene === 'topics' && !props.isPrivate) ? props.scene : 'scatter'
)
const gl = ref<HTMLCanvasElement>()
const flat = ref<HTMLCanvasElement>()
let stage: ReturnType<typeof createStage> | undefined
let ctx: CanvasRenderingContext2D | null = null
let frame = 0,
  start = 0,
  span = 0,
  density = 1,
  disposed = false
let from: Float32Array, to: Float32Array
let observer: ResizeObserver | undefined
function progress(now: number) {
  return span ? Math.min(1, Math.max(0, (now - start) / span)) : 1
}
function draw(now: number) {
  const still = motion.value === 'reduce'
  const time = still ? 0 : now * 0.001,
    mix = still ? 1 : progress(now)
  if (stage) stage.draw(time, mix)
  else if (ctx) raster(ctx, from, to, time, mix, density)
  if (!still && (mix < 1 || artwork.value !== 'scatter')) frame = requestAnimationFrame(draw)
}
function compose(ms: number, initial = false) {
  const canvas = flat.value
  if (!canvas || (!stage && !ctx)) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return
  const unit = Math.min(w, h * 0.54, 500) / 400
  const dpr = Math.min(devicePixelRatio, 2)
  density = unit * dpr
  const n = stage ? 19000 : 6000
  const make = (key: string) => field(key, props.focus, props.report, t('browser.report.sleep'), n, w / unit, h / unit)
  const now = performance.now()
  // Preserve the current pose when a different month is selected mid-transition.
  if (to && ms) {
    const x = progress(now)
    const mix = x * x * (3 - 2 * x)
    from = x === 1 ? to : from.map((v, i) => v + (to[i] - v) * mix)
  }
  to = make(artwork.value)
  if (initial || !from || !ms) from = initial && ms ? make(artwork.value === 'topics' ? 'fan' : 'scatter') : to
  start = now
  span = ms
  if (stage) stage.set(from, to, w / unit, h / unit, density)
  else {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  cancelAnimationFrame(frame)
  draw(now)
}
function fallback() {
  stage?.dispose()
  stage = undefined
  if (gl.value) gl.value.hidden = true
  ctx = flat.value!.getContext('2d')
  compose(0)
}
async function startParticles() {
  observer = new ResizeObserver(() => compose(0))
  observer.observe(flat.value!)
  try {
    const three = await import('three')
    if (disposed) return
    const context = gl.value!.getContext('webgl2', { alpha: false, depth: false, antialias: false })
    if (context) stage = createStage(gl.value!, context, three)
    else return fallback()
    compose(props.duration, true)
  } catch {
    if (!disposed) fallback()
  }
}
onMounted(() => {
  watch(
    [artwork, () => (props.scene === 'topics' ? props.focus : -1)],
    ([key], [prev]) => {
      if (!observer && key !== 'scatter') void startParticles()
      else compose(key !== prev ? props.duration : 460, prev === 'scatter')
    },
    { immediate: true, flush: 'post' }
  )
})
watch(motion, () => compose(0))
onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  cancelAnimationFrame(frame)
  stage?.dispose()
})
</script>
<template>
  <div class="sky" :class="{ private: isPrivate, quiet: artwork === 'scatter' }" aria-hidden="true">
    <Transition name="fade" :css="duration > 0">
      <div :key="color" class="wash" :class="color" />
    </Transition>
    <canvas ref="flat" />
    <canvas ref="gl" @webglcontextlost.prevent="fallback" />
  </div>
</template>
<style scoped>
.sky,
.wash,
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.sky {
  isolation: isolate;
  overflow: hidden;
  background: var(--base);
  transition: opacity 0.7s;
}
.sky:has(.cover) {
  opacity: 0;
}
@starting-style {
  .sky {
    opacity: 0;
  }
}
.fade-leave-active {
  z-index: 1;
  transition: opacity 1.1s ease-in-out;
}
.fade-leave-to {
  opacity: 0;
}
canvas {
  z-index: 2;
  mix-blend-mode: screen;
  transition: opacity 0.7s;
}
.quiet canvas {
  opacity: 0;
}
.meeting {
  background:
    radial-gradient(ellipse 85% 40% at 95% 23%, #e0ecea, transparent),
    radial-gradient(ellipse 84% 47% at 5% 82%, #ffe4c8, transparent),
    linear-gradient(155deg, #faf8f8, #fffbee 50%, #fcf6f0);
}
.overview {
  background:
    radial-gradient(ellipse 93% 41% at 100% 86%, #ffd3ac, transparent),
    linear-gradient(146deg, #fff8ed 20%, #fff2e5 61%, #ffe0c9);
}
.season0,
.season4 {
  --sky-top: #eff1ff;
  --sky-edge: #aecaff;
}
.season1 {
  --sky-top: #fff0ec;
  --sky-edge: #ffbad2;
}
.season2 {
  --sky-top: #f4ffec;
  --sky-edge: #89e7db;
}
.season3 {
  --sky-top: #fff5c8;
  --sky-edge: #ffbe80;
}
.wash[class*='season'] {
  background:
    radial-gradient(ellipse 98% 59% at 96% 52%, var(--sky-edge), transparent),
    linear-gradient(154deg, var(--sky-top), #fffdf1);
}
.topics {
  background:
    radial-gradient(ellipse 52% 55% at 78% 43%, #423587, transparent),
    linear-gradient(156deg, #171236, #100f35 45%, #273c71);
}
.private .topics {
  background: linear-gradient(#effbf8, #fff2dc);
}
.words {
  background:
    radial-gradient(ellipse 95% 58% at 90% 8%, #d2d5fd, transparent),
    linear-gradient(140deg, #f5f2ff, #dcf7f1 72%, #e2e5ff);
}
.private .words {
  background: linear-gradient(132deg, #fff1d8, #ffe6c5 43%, #fff2d7);
}
.wordTrail {
  background:
    radial-gradient(ellipse 92% 58% at 8% 74%, #d8fbef, transparent),
    linear-gradient(156deg, #efeeff, #fbf9ff 56%, #c8c8fa);
}
.habits {
  background: radial-gradient(ellipse at 18% 8%, #fffeeb, transparent 59%), linear-gradient(140deg, #ffe6c5, #fff0d9);
}
.voices,
.weekend {
  background:
    radial-gradient(ellipse at 0 39%, #fffaf0, transparent 62%), linear-gradient(156deg, #ece6ff, #fff6e9 58%, #ffd0a6);
}
.private .voices {
  background:
    radial-gradient(ellipse at 70% 38%, #fff4e1, transparent 57%),
    linear-gradient(125deg, #ffeed0, #fff2d7 57%, #ffebd5);
}
.replies {
  background:
    radial-gradient(ellipse 62% 45% at 20% 87%, #43449b35, transparent),
    radial-gradient(ellipse at 85% 39%, #2c316e6b, transparent 57%),
    linear-gradient(146deg, #070b23, #161738 66%, #0d102a);
}
.replies::before,
.replies::after {
  content: '';
  position: absolute;
  inset: -8%;
  background:
    radial-gradient(
      ellipse 58% 29% at 17% 24%,
      transparent 82%,
      #777cfa22 95%,
      #8b91ff73 97%,
      #aeb7ff4f 97.25%,
      #696be838 98%,
      transparent
    ),
    radial-gradient(
      ellipse 69% 32% at 102% 102%,
      transparent 84%,
      #7374fa17 94%,
      #ffc4b252 97%,
      #feb1ac24 97.3%,
      #736aff23 98%,
      transparent
    );
  transform: rotate(17deg);
  mask-image: linear-gradient(#000, transparent 42%, transparent 69%, #000);
}
.replies::after {
  transform: rotate(24deg);
  filter: blur(5px);
}
@media (prefers-reduced-motion: no-preference) {
  .replies::after {
    animation: fold 8s ease-in-out infinite alternate;
  }
  @keyframes fold {
    to {
      transform: rotate(10deg) scale(1.08);
    }
  }
}
.letters {
  background:
    radial-gradient(ellipse at 84% 18%, #14205278, transparent 55%),
    radial-gradient(ellipse 100% 60% at 35% 95%, #35255038, transparent),
    linear-gradient(137deg, #080b22, #070b21 70%, #13132e);
}
.media {
  background:
    radial-gradient(ellipse 50% 24% at 78% 73%, #d7513736, transparent),
    radial-gradient(ellipse 70% 54% at 91% 34%, #104fab5e, transparent),
    linear-gradient(142deg, #020921, #061439 55%, #242957 85%, #08163c);
}
.media::before {
  content: '';
  position: absolute;
  inset: 69% -7% -20%;
  transform: rotate(-10deg);
  background:
    radial-gradient(ellipse 50% 7% at 29% 38%, #fff8b2, #ffab67 15%, #d47e76ad 40%, transparent),
    radial-gradient(ellipse 94% 34% at 20% 46%, #ff8b7ea3, transparent 83%);
}
.media::after {
  content: '';
  position: absolute;
  inset: 92% -5% -10%;
  transform: rotate(-6deg);
  border-radius: 48% 38% 0 0;
  background: linear-gradient(#11224baf, #091635 24%, #02102a 43%);
  box-shadow:
    12cqw -1.8cqh 0 #26295657,
    -9cqw -1.3cqh 0 #131e4270;
}
@container (height<620px) {
  .media::before {
    opacity: 0.56;
  }
  .media::after {
    background: linear-gradient(#11224ba3, #061132 36%);
  }
}
.emoji {
  background:
    radial-gradient(ellipse 52% 30% at 10% 50%, #209cef 19%, #63bffc 41%, transparent 93%),
    radial-gradient(ellipse 53% 30% at 97% 3%, #ff754f, transparent 80%),
    radial-gradient(ellipse 66% 42% at 120% 103%, #ff8058, transparent 86%),
    linear-gradient(155deg, #fffdf1, #fff5e7 65%, #f7eece);
}
.emoji::before,
.emoji::after {
  position: absolute;
  content: '';
  inset: 0;
  pointer-events: none;
}
.emoji::before {
  background:
    radial-gradient(ellipse 40% 33% at 100% 54%, #f95a45, transparent 95%),
    radial-gradient(ellipse 60% 33% at 94% 52%, #ff7039, transparent);
}
.emoji::after {
  background:
    radial-gradient(circle, #fffcde88 0.65px, transparent 0.85px) 0/3px 3px,
    url('./paper-grain.svg');
  opacity: 0.52;
  mix-blend-mode: overlay;
}
.talk {
  background:
    radial-gradient(ellipse 90% 41% at 85% 50%, #b6494b, transparent),
    linear-gradient(165deg, #241638, #642452 50%, #281334 83%);
}
.rhythm {
  background:
    radial-gradient(ellipse 97% 60% at 10% 58%, #573acd, transparent),
    linear-gradient(152deg, #20134a, #221648 22%, #312699 68%, #292057);
}
.private .rhythm {
  background:
    radial-gradient(ellipse 76% 38% at 22% 46%, #ddedff, transparent),
    linear-gradient(155deg, #80ceff 0, #c3eaff 26%, #ffdfcb 56%, #ffebd5 79%, #ffbd99);
}
.private .rhythm::before,
.private .rhythm::after {
  content: '';
  position: absolute;
  inset: -8%;
  pointer-events: none;
  background: url('./paper-grain.svg');
  mix-blend-mode: multiply;
  opacity: 0.41;
}
.private .rhythm::after {
  background: radial-gradient(circle, #002aa2 0 0.6px, transparent 0.9px) 0 0/3.2px 3.2px;
  transform: rotate(18deg) scale(1.24);
  opacity: 0.43;
  mask-image:
    radial-gradient(ellipse at 0 14%, #000, transparent 48%), radial-gradient(ellipse at 92% 89%, #000, transparent 36%);
}
.hush {
  background:
    radial-gradient(ellipse 65% 45% at 54% 48%, #393d94, transparent), linear-gradient(#1a164b, #10102e 68%, #1d2654);
}
.dawn {
  background:
    radial-gradient(ellipse 84% 44% at 5% 78%, #ab4c3f, transparent),
    linear-gradient(165deg, #12204d 8%, #503b76 49%, #7a3a51 75%, #392341);
}
.private .night {
  background: linear-gradient(#06142d 18%, #061c37 67%, #1c3e5f 83%, #06142d);
}
.night {
  background:
    radial-gradient(ellipse 96% 56% at 65% 96%, #672751, transparent),
    linear-gradient(171deg, #0c1234 14%, #222566 52%, #9e4e52);
}
.private .ticket {
  background:
    radial-gradient(ellipse 88% 64% at 62% 66%, #2f478c77, transparent),
    linear-gradient(
      #00103c,
      #06194e 29%,
      #162b65 52%,
      #81546f 65%,
      #414270 71%,
      #563752 83%,
      #aa5760 90%,
      #ffa994 94%,
      #ffd7a3
    );
}
.ticket {
  background:
    radial-gradient(ellipse 85% 50% at 97% 14%, #f6b495, transparent),
    linear-gradient(150deg, #fff4e0, #fff6df 55%, #ffd5aa);
}
.private .peak {
  background: #ffcfbc url('./daybreak-paper.webp') center center/100% 100% no-repeat;
}
.peak {
  background:
    radial-gradient(ellipse at 100% 42%, #ffce91, transparent 50%),
    linear-gradient(148deg, #fff1cc, #fff6ea 65%, #eee6ff);
}
.stickers {
  background:
    radial-gradient(ellipse 90% 54% at 95% 70%, #ffc9a1, transparent),
    linear-gradient(155deg, #fff0d9, #fffdf1 46%, #e1d7ff);
}
.shower {
  background:
    radial-gradient(ellipse 85% 50% at 100% 80%, #ffdab1, transparent),
    linear-gradient(145deg, #e4e1ff, #e8f9f5 52%, #fff1d8);
}
.sync {
  background:
    radial-gradient(ellipse 80% 45% at 100% 60%, #ffdcc0, transparent),
    linear-gradient(158deg, #d9d7ff, #fffaf1 58%, #eee7ff);
}
.newYear {
  background:
    radial-gradient(ellipse 95% 60% at 60% 100%, #803f55, transparent),
    linear-gradient(165deg, #161933, #312959 62%, #3d2b4b);
}
.history {
  background:
    radial-gradient(ellipse 65% 17% at 81% 83%, #001a2ca6, transparent),
    radial-gradient(ellipse 53% 14% at 35% 34%, #001123c4, transparent),
    linear-gradient(0deg, #00152295, transparent 17%),
    #01172a url('./blue-horizon.webp') center/100% 100% no-repeat;
}
@container (width>=520px) and (height<590px) {
  .history {
    background-position:
      center,
      center,
      center,
      right center;
    background-size:
      cover,
      cover,
      cover,
      100% 140%;
    background-image:
      linear-gradient(0deg, #001326bb, transparent 28%, transparent 70%, #001323aa),
      linear-gradient(90deg, #000916d6, transparent 68%),
      radial-gradient(ellipse 65% 17% at 81% 83%, #001a2ca6, transparent), url('./blue-horizon.webp');
  }
}
@media (prefers-reduced-motion: no-preference) {
  .history {
    transform-origin: 88% 26%;
    animation: eclipse 1.9s cubic-bezier(0.19, 0.65, 0.29, 1) backwards;
  }
  @keyframes eclipse {
    from {
      transform: scale(1.38) rotate(-9deg);
    }
  }
}
.folded {
  background:
    radial-gradient(ellipse 74% 52% at 103% 18%, #257571, transparent 90%),
    radial-gradient(ellipse 68% 59% at 99% 70%, #185d59, transparent 91%),
    linear-gradient(172deg, #001e21, #032a2d 42%, #00191c 82%);
}
.almanac,
.oldReply {
  background:
    radial-gradient(ellipse 84% 55% at 100% 69%, #ffd9ab, transparent),
    linear-gradient(150deg, #e6e2ff, #fffbf2 54%, #ffe6c9);
}
.achievements {
  background:
    radial-gradient(ellipse at 9% 4%, #ffc683, transparent 55%), linear-gradient(156deg, #ffecb5, #fff1df 62%, #e4e0ff);
}
.private .summary {
  background:
    radial-gradient(ellipse 90% 60% at 0 0, #b9e3dc, transparent),
    radial-gradient(ellipse 80% 54% at 105% 104%, #ffb78282, transparent), #fff1d9;
}
.summary {
  background:
    radial-gradient(ellipse 88% 60% at 105% 11%, #c7c4ff, transparent),
    linear-gradient(152deg, #eeefff, #ffebd4 62%, #ffcfa4);
}
@container (width >= 520px) and (height < 540px) {
  .sky:has(.topics) canvas {
    left: 50%;
    width: 43%;
    height: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .sky,
  canvas,
  .fade-leave-active {
    transition: none;
  }
}
</style>
