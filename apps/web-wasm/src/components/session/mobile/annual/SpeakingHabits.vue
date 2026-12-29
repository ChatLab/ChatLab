<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { reportError } from '@/services/log-report'
import type { AnnualReport } from '../useAnnualReport'

const props = defineProps<{
  report: AnnualReport
  habit: NonNullable<AnnualReport['habit']>
  sessionId: string
  active: boolean
}>()
const { t } = useI18n()
const emit = defineEmits<{ reveal: [] }>()
const { report, habit } = props
const { pair, language } = report
const question = t(
  habit.kind === 'phrases' ? 'browser.report.vocabulary.guess' : 'browser.report.vocabulary.ending'
).split('\n')
const lines = ref<string[]>()
const revealed = ref(false)
const busy = ref(false)
const failed = ref(false)
const controller = new AbortController()
const total = habit.items.reduce((n, item) => n + item.count, 0)
const masked = computed(() => habit.kind === 'phrases' && !lines.value)
const action = computed(() => {
  if (busy.value) return t('common.loading')
  if (failed.value) return t('common.retry')
  if (revealed.value) return t('browser.report.vocabulary.hide')
  return t(masked.value ? 'browser.report.vocabulary.peek' : 'browser.report.vocabulary.reveal')
})
// The order comes from the clues, not from the two sides of the chat.
const order = [0, 1].sort((a, b) =>
  habit.kind === 'phrases'
    ? habit.items[a].id - habit.items[b].id
    : habit.items[a].ending.localeCompare(habit.items[b].ending, language)
)

async function advance() {
  if (busy.value) return
  if (revealed.value) {
    lines.value = undefined
    revealed.value = false
  } else if (habit.kind === 'endings' || lines.value) {
    revealed.value = true
    if (habit.kind === 'phrases') emit('reveal')
  } else {
    busy.value = true
    failed.value = false
    try {
      const messages = await useBrowserRuntimeRpc().request(
        'analysis.reportMessages',
        {
          sessionId: props.sessionId,
          range: { ...report.timeFilter, messageIds: [habit.items[0].id, habit.items[1].id] },
        },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      const byId = new Map(messages.map((m) => [m.id, m.content]))
      if (!habit.items.every((item) => byId.has(item.id))) {
        failed.value = true
        return
      }
      lines.value = habit.items.map((item) => byId.get(item.id)!)
    } catch (error) {
      if (controller.signal.aborted) return
      failed.value = true
      reportError('Failed to read annual phrases', error instanceof Error ? error.stack : undefined)
    } finally {
      busy.value = false
    }
  }
}
function close() {
  controller.abort()
  lines.value = undefined
  revealed.value = false
}
watch(
  () => props.active,
  (active) => {
    if (!active) close()
  }
)
onBeforeUnmount(close)
</script>

<template>
  <div class="habits-page" :class="{ revealed, peek: lines, foreign: !language.startsWith('zh') }">
    <header>
      <h2>
        <span v-for="(part, i) in question" :key="i">{{ part }}</span>
      </h2>
      <svg class="eye" viewBox="0 0 166 160" aria-hidden="true">
        <defs>
          <filter id="dry-brush" x="-8%" y="-10%" width="116%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency=".42" numOctaves="2" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.9" />
          </filter>
          <clipPath id="lid"><path d="M12 117 Q69 47 163 101 Q107 147 12 117Z" /></clipPath>
        </defs>
        <g fill="currentColor" filter="url(#dry-brush)">
          <path d="M85 45L71 8L87 4ZM100 41L109 1L124 4ZM111 49L143 20L150 30Z" />
          <path d="M0 110Q42 29 163 58Q57 51 0 110M24 83Q83 38 163 65Q84 47 24 83" />
          <g :key="revealed ? 2 : lines ? 1 : 0" class="blink">
            <g clip-path="url(#lid)">
              <g class="pupil">
                <ellipse cx="80" cy="100" rx="30" ry="34" />
                <ellipse cx="69" cy="92" rx="9" ry="4" transform="rotate(-37 69 92)" fill="#fff3d6" />
              </g>
            </g>
            <path d="M7 123Q61 45 166 94L166 104Q81 59 7 123M9 116Q90 148 166 95L166 108Q92 146 9 116" />
            <path
              d="M50 88L43 75L56 87M65 85L56 65L75 80M79 80L76 62L86 76M93 77L96 59L101 78M106 78L121 62L113 83M122 77L135 69L127 88"
            />
            <path d="M72 136Q126 131 161 110L151 123ZM111 138Q138 132 157 122L143 135Z" />
          </g>
        </g>
      </svg>
      <i18n-t v-if="habit.kind === 'phrases'" scope="global" keypath="browser.report.vocabulary.total" tag="p">
        <template #count>
          <b>{{ total.toLocaleString(language) }}</b>
        </template>
      </i18n-t>
      <p v-else>{{ t('browser.report.vocabulary.last') }}</p>
    </header>
    <button type="button" class="clues" :aria-busy="busy" @click="advance">
      <span class="dialogue" aria-live="polite">
        <span v-for="i in order" :key="i" class="line" :class="{ right: revealed && i === 1 }">
          <svg class="strip" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true">
            <g filter="url(#dry-brush)">
              <path
                fill="currentColor"
                d="M11 18L25 14L39 15L62 7L92 10L123 3L166 12L183 10L210 17L245 18L279 12L285 14L311 8L358 15L379 13L399 22L392 40L394 44L386 58L389 65L385 84L338 79L304 86L278 83L246 95L215 93L180 85L151 88L126 81L63 88L44 84L1 88L4 66L1 58L7 43L5 35Z"
              />
              <g stroke="#ffeed4" stroke-width=".85" fill="none" class="threads">
                <path
                  v-for="n in 8"
                  :key="n"
                  :transform="`translate(0 ${n < 5 ? n * 3 : 36 + n * 3})`"
                  d="M8 35 C81 28 60 -10 145 6 S227 39 302 21 Q343 9 386 26"
                />
              </g>
            </g>
          </svg>
          <span v-if="habit.kind === 'endings'" class="phrase">… {{ habit.items[i].ending }}</span>
          <span v-else-if="lines" class="phrase" :class="{ long: habit.items[i].length > 9 }">{{ lines[i] }}</span>
          <span v-else class="mask" aria-hidden="true" :style="{ '--length': habit.items[i].length }">
            <svg v-for="n in habit.items[i].length" :key="n" viewBox="0 0 32 32" :style="{ '--index': n }">
              <path
                d="M16 3V29M4 10L28 22M4 22L28 10"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-width="5.8"
              />
            </svg>
          </span>
          <span v-if="revealed" class="author">
            <b class="truncate" :title="pair[i].name">{{ pair[i].name }}</b>
            {{ t('browser.report.expression.uses', { count: habit.items[i].count.toLocaleString(language) }) }}
          </span>
        </span>
      </span>
      <span v-if="failed" class="failed" role="alert">{{ t('common.loadFailed') }}</span>
      <span class="action">{{ action }}</span>
    </button>
  </div>
</template>
<style scoped>
.habits-page {
  --inkblue: #0a259b;
  color: #091c71;
  width: var(--measure);
  height: 100%;
  position: relative;
  display: grid;
  grid-template-rows: 46% 54%;
  text-align: left;
  font-family: var(--serif);
}
.habits-page::after {
  content: '';
  position: absolute;
  inset: 0 -5cqw;
  pointer-events: none;
  background: url('./paper-grain.svg');
  mix-blend-mode: multiply;
  opacity: 0.21;
  mask-image: radial-gradient(ellipse, #000 57%, transparent 74%);
}
header {
  display: flex;
  flex-direction: column;
  justify-content: space-evenly;
  position: relative;
}
h2 {
  width: 100%;
  font-size: min(15 * var(--u), 8.75cqh);
  font-weight: 950;
  letter-spacing: -0.075em;
  line-height: 1.03;
  transform: rotate(-5deg) skewX(-5deg);
  -webkit-text-stroke: 0.025em;
}
h2 span {
  display: block;
}
h2 span:last-child {
  color: #ae1c0b;
  position: relative;
  width: fit-content;
}
h2 span:last-child::after {
  content: '';
  height: 0.14em;
  width: 100%;
  background: currentColor;
  position: absolute;
  left: 1%;
  bottom: -0.12em;
  border-radius: 100% 20% 100% 30%;
  clip-path: polygon(0 72%, 15% 32%, 87% 0, 100% 50%, 80% 30%, 4% 100%);
}
.foreign h2 {
  font-size: min(10.6 * var(--u), 7.8cqh);
  letter-spacing: -0.036em;
}
header p {
  font-weight: 800;
  font-size: clamp(16px, 5.1 * var(--u), 26px);
  line-height: 1.22;
  width: 68%;
  white-space: pre-line;
  text-wrap: balance;
}
header p b {
  font-weight: 900;
  color: #ae1c0b;
  font-size: 1.72em;
  font-style: italic;
  line-height: 0.86;
  white-space: nowrap;
}
.foreign header p {
  width: 60%;
  font-size: var(--note);
}
.eye {
  position: absolute;
  width: 46%;
  max-height: 60%;
  right: -8%;
  bottom: -2%;
  transform: rotate(-8deg);
  color: var(--inkblue);
  pointer-events: none;
}
.pupil {
  transform: translate(-10px, 6px);
}
.peek .pupil {
  transform: translate(12px, 1px);
}
.revealed .pupil {
  transform: none;
}
.clues {
  display: flex;
  flex-direction: column;
  align-items: center;
  cursor: pointer;
  min-height: 0;
}
.dialogue {
  display: grid;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  width: 100%;
  flex: 1;
  min-height: 0;
  gap: 0.6cqh;
}
.line {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  isolation: isolate;
  color: var(--inkblue);
  container-type: size;
  transform: rotate(-2deg);
}
.line:nth-child(2) {
  transform: rotate(2deg);
}
.strip {
  position: absolute;
  inset: -4% -5%;
  width: 110%;
  height: 110%;
  z-index: -1;
}
.threads {
  opacity: 0.76;
}
.mask {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff5db;
  gap: min(0.3em, 1.7cqw);
  font-size: min(9.5cqw, 36cqh, calc(76cqw / var(--length)));
}
.mask svg {
  width: 1em;
  height: 1em;
}
.phrase {
  display: block;
  color: #fff5db;
  font-weight: 900;
  font-size: min(8.4cqw, 36cqh);
  line-height: 1.17;
  max-width: 89%;
  text-wrap: balance;
}
.phrase.long {
  font-size: min(8.5cqw, 24cqh);
}
.line:has(.phrase) .threads {
  opacity: 0.2;
}
.revealed .line {
  color: #242fb7;
  transform: translate(-3%, -9%) rotate(-2deg);
}
.revealed .right {
  color: #b13915;
  transform: translate(3%, -9%) rotate(2deg);
}
.author {
  position: absolute;
  top: 92%;
  right: 2%;
  display: flex;
  gap: 0.5em;
  align-items: center;
  font: bold min(4.8cqw, 17cqh)/1 system-ui;
  white-space: nowrap;
  max-width: 88%;
}
.right .author {
  left: 4%;
  right: auto;
}
.revealed .strip {
  inset: 3% -3%;
  height: 94%;
  width: 106%;
}
.action {
  margin: 3.3cqh auto 1.5cqh;
  padding: 0.62em 1.5em;
  min-width: 76%;
  max-width: 100%;
  border-radius: 100px;
  background: var(--inkblue);
  color: #fff2db;
  font-size: clamp(18px, 6.2 * var(--u), 28px);
  line-height: 1.2;
  font-weight: 900;
  position: relative;
}
.action:after {
  content: '';
  position: absolute;
  inset: -50% -9% auto auto;
  width: 18%;
  height: 90%;
  background: var(--inkblue);
  clip-path: polygon(5% 47%, 15% 0, 32% 10%, 5% 47%, 58% 11%, 80% 21%, 5% 47%, 89% 42%, 96% 59%);
}
.failed {
  font: 600 13px/1.25 system-ui;
}
@media (prefers-reduced-motion: no-preference) {
  header p {
    animation: press 0.61s 0.71s backwards;
  }
  .eye {
    animation: peek 0.85s 0.36s backwards;
  }
  .blink {
    transform-origin: 80px 100px;
    animation: blink 4.9s ease-in-out infinite;
  }
  .pupil {
    transition: transform 0.66s;
  }
  h2 span {
    animation: press 0.58s 0.19s backwards;
  }
  h2 span:nth-child(2) {
    animation-delay: 0.35s;
  }
  h2 span:last-child {
    animation-delay: 0.49s;
  }
  h2 span:last-child:after {
    animation: scribble 0.53s 1s backwards;
  }
  .line,
  .strip {
    transition:
      transform 0.5s,
      color 0.5s,
      inset 0.5s,
      height 0.5s,
      width 0.5s;
  }
  .dialogue {
    animation: scribble 0.86s 0.76s cubic-bezier(0.5, 0.1, 0.2, 1) backwards;
  }
  .mask svg {
    animation: stamp 0.45s calc(var(--index) * 0.046s) backwards;
  }
  .phrase {
    animation: scribble 0.56s ease-out backwards;
  }
  .author {
    animation: press 0.37s 0.26s backwards;
  }
  .action {
    animation: press 0.51s 1.46s backwards;
    transition: scale 0.22s;
  }
  .clues:active .action {
    scale: 0.94;
  }
}
@keyframes press {
  from {
    scale: 1.28;
    opacity: 0;
    filter: blur(3px);
  }
}
@keyframes peek {
  from {
    transform: translateX(90%) rotate(33deg);
    opacity: 0;
  }
}
@keyframes blink {
  0%,
  4%,
  10%,
  92%,
  100% {
    scale: 1;
  }
  6%,
  95% {
    scale: 1 0.06;
  }
}
@keyframes stamp {
  from {
    scale: 0.23;
    rotate: 75deg;
    opacity: 0;
  }
}
@keyframes scribble {
  from {
    clip-path: inset(0 125% 0 -20%);
  }
  to {
    clip-path: inset(0 -16% -16% -20%);
  }
}
@container (height<700px) {
  h2 {
    font-size: min(13 * var(--u), 7.2cqh);
  }
  header p {
    font-size: clamp(14px, 4.25 * var(--u), 17px);
  }
  .foreign h2 {
    font-size: min(9.6 * var(--u), 6.75cqh);
  }
  .action {
    margin-block: 2.5cqh 0;
    font-size: 18px;
  }
}
@container (aspect-ratio>1/1) {
  .habits-page {
    width: 100%;
    max-width: 800px;
    grid-template-columns: 44% 50%;
    grid-template-rows: 100%;
    gap: 6%;
  }
  h2 {
    font-size: min(7cqw, 13cqh);
  }
  .foreign h2 {
    font-size: min(5cqw, 9cqh);
  }
  .eye {
    max-height: 42%;
    bottom: 6%;
  }
  header p {
    font-size: 13px;
  }
  .action {
    font-size: 15px;
    min-height: 38px;
    margin-top: 6cqh;
  }
}
</style>
