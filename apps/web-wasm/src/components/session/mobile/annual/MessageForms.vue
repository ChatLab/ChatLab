<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { getMessageTypeName, MessageType } from '@/types/base'
import type { AnnualReport } from '../useAnnualReport'

const { report, media } = defineProps<{ report: AnnualReport; media: NonNullable<AnnualReport['media']> }>()
const { t } = useI18n()
const { language, pair } = report
const fmt = (n: number) => n.toLocaleString(language)
const rows =
  media.kind === 'split'
    ? [
        { label: t('common.messageType.text'), left: media.written, total: report.characters },
        { label: t('common.messageType.image'), left: media.pictures, total: report.images },
      ]
    : []
const items = media.kind === 'split' ? [] : media.items
const visible = (items.length > 5 ? items.slice(0, 4) : items).map(({ type, count }) => ({
  type: Number(type),
  label: type === MessageType.EMOJI ? t('analysis.overview.dailyTrend.stickers') : getMessageTypeName(type, t),
  count,
}))
if (items.length > visible.length) {
  const rest = items.slice(visible.length)
  visible.push({
    type: -1,
    label: t('browser.report.expression.remaining', { count: fmt(rest.length) }),
    count: rest.reduce((sum, r) => sum + r.count, 0),
  })
}
const key =
  media.kind === 'split'
    ? 'split'
    : media.kind === 'shares'
      ? 'sharing'
      : visible.some((m) => m.type === MessageType.IMAGE)
        ? 'picture'
        : 'otherWays'
const [first, second] = t('browser.report.expression.' + key).split('\n')
const digits = Math.max(
  ...(rows.length ? rows.map((r) => fmt(r.total).length) : visible.map((v) => fmt(v.count).length))
)
const portion = (row: (typeof rows)[number]) =>
  (Math.max(row.left, row.total - row.left) / row.total).toLocaleString(language, {
    style: 'percent',
    maximumFractionDigits: 1,
  })
// Curve control points share two tangents where the light turns.
function silk(i: number) {
  const x = i / 68
  return `M${220 + 353 * x} -30 C${245 + 130 * x} ${135 + 108 * x},${490 - 273 * x} ${60 + 73 * x},318 246 S${182 - 27 * x} ${285 + 111 * x},224 391 S${481 - 193 * x} ${398 + 108 * x},208 534 C${134 + 20 * x} ${550 + 96 * x} ${353 + 36 * x} ${647 - 181 * x} 359 612 C${366 - 19 * x} ${683 + 173 * x} ${180 + 45 * x} ${585 + 154 * x},66 772`
}
</script>
<template>
  <div
    class="forms"
    :class="{
      split: rows.length,
      dense: visible.length > 3,
      foreign: !language.startsWith('zh'),
      solo: visible.length === 1,
    }"
    :style="{ '--digits': digits }"
  >
    <svg class="river" aria-hidden="true" viewBox="0 0 400 800" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id="silk" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="#207aff" />
          <stop offset=".25" stop-color="#75bbff" />
          <stop offset=".53" stop-color="#619eff" />
          <stop offset=".71" stop-color="#78eeff" />
          <stop offset=".76" stop-color="#ff6335" />
          <stop offset=".86" stop-color="#ff9d36" />
          <stop offset="1" stop-color="#fff6b4" />
        </linearGradient>
        <linearGradient id="photo" x1="0" y1="0" x2=".67" y2="1">
          <stop stop-color="#edffff" />
          <stop offset=".14" stop-color="#34e2ff" stop-opacity=".74" />
          <stop offset=".62" stop-color="#0566bd" stop-opacity=".38" />
          <stop offset="1" stop-color="#edfcff" stop-opacity=".87" />
        </linearGradient>
        <g id="strands">
          <path
            v-for="i in 68"
            :key="i"
            :d="silk(i)"
            pathLength="1"
            stroke="url(#silk)"
            :opacity="0.23 + (i % 5) * 0.11"
            stroke-width=".5"
          />
        </g>
      </defs>
      <use href="#strands" class="mist" />
      <use href="#strands" class="beam" />
    </svg>
    <header>
      <span>{{ report.year }} · {{ t('browser.report.expression.media') }}</span>
      <h2>
        {{ first }}
        <br />
        <em>{{ second }}</em>
      </h2>
      <p v-if="media.kind === 'split'">{{ t('browser.report.expression.units') }}</p>
      <i18n-t v-else :keypath="'browser.report.expression.' + media.kind" tag="p" scope="global">
        <template #n>
          <strong>{{ fmt(media.kind === 'shares' ? media.count : items.length) }}</strong>
        </template>
        <template #total>
          <strong>{{ fmt(report.total) }}</strong>
        </template>
      </i18n-t>
    </header>
    <div v-if="media.kind === 'split'" class="comparison">
      <div class="people">
        <b v-for="p in pair" :key="p.memberId" :title="p.name" class="truncate">{{ p.name }}</b>
      </div>
      <div v-for="(row, i) in rows" :key="i" class="balance" :style="{ '--i': i }">
        <div class="numbers">
          <strong>{{ fmt(row.left) }}</strong>
          <span>{{ row.label }}</span>
          <strong>{{ fmt(row.total - row.left) }}</strong>
        </div>
        <div class="ribbon" :class="{ right: row.left * 2 < row.total }">
          <i :style="{ width: (row.left / row.total) * 100 + '%' }" />
          <b>{{ portion(row) }}</b>
        </div>
      </div>
    </div>
    <div v-else class="breakdown">
      <div v-for="(item, i) in visible" :key="item.type" class="form" :style="{ '--i': i }">
        <b>{{ item.label }}</b>
        <i18n-t keypath="browser.report.expression.entries" tag="p" scope="global" :plural="item.count">
          <template #n>
            <strong>{{ fmt(item.count) }}</strong>
          </template>
        </i18n-t>
        <svg
          v-if="item.type !== MessageType.TEXT"
          class="mark"
          viewBox="-100 -72 200 144"
          fill="none"
          aria-hidden="true"
        >
          <g v-if="item.type === MessageType.IMAGE || item.type === MessageType.VIDEO" transform="skewY(-11)">
            <g
              v-for="k in 10"
              :key="k"
              class="frame"
              :style="{ '--n': k }"
              :transform="`translate(${(k - 5) * 15} ${Math.sin(k * 0.65) * 16 - (k - 6) * 4}) skewX(-10) scale(${0.5 + k * 0.069})`"
              :opacity="0.1 + k * 0.087"
            >
              <path d="M-49 -32L45 -28L49 32L-49 37Z" fill="url(#photo)" stroke="#affbff" stroke-width=".9" />
              <path v-if="item.type === MessageType.VIDEO" d="M-9 -16L18 1L-9 19Z" fill="#edfeff" />
            </g>
          </g>
          <g
            v-else-if="item.type === MessageType.VOICE || item.type === MessageType.CALL"
            class="voice"
            transform="rotate(-18)"
          >
            <path
              v-for="j in 36"
              :key="j"
              :style="{ '--n': j }"
              :transform="`translate(${(j - 17) * 4},0) scale(1,${(1 - Math.abs(j - 18) / 19) * (0.36 + 0.86 * Math.cos(j * 0.38) ** 2)})`"
              d="M0 -29V29"
              stroke="url(#silk)"
              stroke-width="1.6"
              stroke-linecap="round"
            />
          </g>
          <g v-else-if="item.type === MessageType.LINK" class="link" transform="rotate(-30)">
            <g v-for="d in [-1, 1]" :key="d" :transform="`scale(${d},1)`">
              <rect
                v-for="j in 21"
                :key="j"
                :x="j * 0.74 - 17"
                :y="j * 0.28 - 30"
                width="102"
                height="54"
                rx="27"
                stroke="url(#silk)"
                stroke-width=".71"
                opacity=".74"
              />
            </g>
          </g>
          <g v-else>
            <path
              v-for="j in 23"
              :key="j"
              :transform="`translate(${j * 2 - 24} ${5 - j * 0.9}) rotate(${j - 13})`"
              :d="
                item.type === MessageType.SHARE
                  ? 'M-62 39Q-31 -10 13 0V22L60 -13L13 -46V-26Q-42 -20 -62 39Z'
                  : item.type === MessageType.EMOJI
                    ? 'M42 0A42 42 0 1 0 -42 0A42 42 0 1 0 42 0M-23 5Q0 36 23 5M-14 -16v6M14 -16v6'
                    : 'M-38 -41H12L38 -17V41H-38ZM12 -41V-17H38'
              "
              stroke="url(#silk)"
              stroke-width=".64"
              opacity=".8"
            />
          </g>
        </svg>
      </div>
    </div>
  </div>
</template>
<style scoped>
.forms {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-rows: auto 1fr;
  width: var(--measure);
  min-width: 0;
  height: 100%;
  padding: 3cqh 0 5.5cqh;
  color: #fff9f1;
  text-align: left;
  font: 550 var(--note)/1.3 var(--serif);
}
.river {
  position: absolute;
  top: calc(10px - var(--top));
  left: -8.1%;
  width: 116.2%;
  height: calc(100% + var(--top) - 10px);
  pointer-events: none;
  z-index: -2;
  mask-image: linear-gradient(90deg, transparent 18%, #0003 44%, black 63%, black 86%, #000b);
}
header {
  text-shadow:
    0 1px 6px #001839,
    0 1px 13px #001839;
}
.foreign .river,
.dense .river {
  mask-image: linear-gradient(90deg, transparent, #0003 50%, black 72%);
}
.mist {
  filter: blur(6px) brightness(2.7) saturate(2.4);
  opacity: 0.85;
}
.beam {
  filter: saturate(1.18) brightness(1.43);
}
header span {
  color: #ffda85;
  font-size: 1em;
  font-weight: 600;
}
h2 {
  font-size: calc(11.5 * var(--u));
  line-height: 1.15;
  letter-spacing: -0.035em;
  font-weight: 700;
  margin: 0.51em 0 0.54em;
  transform: skewX(-5deg);
  text-shadow: 0 1px 8px #0c1537;
}
h2 em {
  font-style: normal;
  color: #ffdb8d;
  position: relative;
}
h2 em::after,
.form:first-child strong::after {
  position: absolute;
  content: '';
  bottom: -0.2em;
  left: 10%;
  width: 78%;
  height: 0.28em;
  border-top: max(2px, 0.042em) solid #ffce76;
  border-radius: 50%;
  transform: rotate(-5deg);
  opacity: 0.8;
}
header p {
  font-size: 1.23em;
  letter-spacing: 0.02em;
}
.foreign h2,
.split h2 {
  font-size: calc(8.55 * var(--u));
}
.foreign header p,
.split header p {
  font-size: 1em;
}
strong {
  font:
    600 1.44em/1 'Iowan Old Style',
    'Times New Roman',
    serif;
  letter-spacing: -0.045em;
}
header strong {
  color: #ffe5a2;
}
.breakdown {
  padding: 2.7cqh 0 0;
  display: flex;
  flex-direction: column;
  justify-content: space-around;
}
.form {
  position: relative;
  --color: #7bb8ff;
  padding-left: 1.2em;
  text-shadow: 0 1px 11px #030926;
}
.form:nth-child(2n) {
  --color: #7ce9ff;
}
.form:nth-child(3n) {
  --color: #ffab67;
}
.form::before {
  position: absolute;
  content: '';
  top: 5%;
  left: 0.15em;
  height: 87%;
  width: 3px;
  background: linear-gradient(var(--color), transparent);
  transform: skew(-9deg);
}
.form b {
  font: 650 1.49em/1.2 var(--serif);
}
.form p {
  color: #dcdff0;
  white-space: nowrap;
}
.form strong {
  color: #fff;
  position: relative;
  font:
    italic 450 min(13.7 * var(--u), calc(73 * var(--u)/var(--digits)))/1.05 'Iowan Old Style',
    'Times New Roman',
    serif;
}
.form:first-child strong {
  font-size: min(18 * var(--u), calc(90 * var(--u) / var(--digits)));
}
.mark {
  width: 53%;
  height: 160%;
  position: absolute;
  right: -3%;
  top: -30%;
  z-index: -1;
  overflow: visible;
  filter: drop-shadow(0 0 6px #58c5ffa8);
}
.voice {
  filter: drop-shadow(0 0 4px #ff8834);
}
.voice path {
  stroke: #ffd69d;
}
.dense .mark {
  height: 119%;
  top: -9%;
}
.dense .form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
}
.dense .form:first-child strong::after {
  display: none;
}
.dense .form strong {
  font-size: min(9.5 * var(--u), calc(73 * var(--u) / var(--digits)));
}
.dense .form b,
.foreign .form b {
  font-size: 1.18em;
}
.foreign .form p {
  font-size: 0.88em;
}
.foreign .form strong {
  font-size: min(12 * var(--u), calc(74 * var(--u) / var(--digits)));
}
.forms:not(.dense) .frame:last-child {
  filter: drop-shadow(0 0 2px #e2fffb);
}
.foreign .mark {
  width: 44%;
  right: -6%;
}
.solo .mark {
  width: 56%;
  height: 220%;
  top: -60%;
  right: -4%;
}
.solo .river,
.split .river {
  opacity: 0.55;
}
.people,
.numbers {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: baseline;
  gap: 0.36em;
}
.people {
  font-size: 1.25em;
  gap: 1em;
  grid-template-columns: 1fr 1fr;
}
.people b:first-child,
.numbers strong:first-child {
  color: #b3d2ff;
}
.people b:last-child,
.numbers strong:last-child {
  color: #ffbc88;
  text-align: right;
}
.numbers strong {
  font-size: min(9.3 * var(--u), calc(56 * var(--u) / var(--digits)));
}
.comparison {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6cqh;
}
.balance {
  --color: #7ae5ff;
}
.ribbon {
  height: calc(9 * var(--u));
  background: linear-gradient(#ffce80, #ff8651 10%, #d74e10, #ffa861);
  position: relative;
  margin-top: 0.8em;
  transform: skew(-16deg);
  box-shadow: 0 0 21px #ffcd9544;
}
.ribbon i {
  display: block;
  height: 100%;
  background: linear-gradient(#6ecaff, #4282ff 15%, #2541bf 76%, #799fff);
}
.ribbon::after {
  content: '';
  inset: 0;
  position: absolute;
  background: repeating-linear-gradient(#ffffff40, transparent 1px, transparent 5px);
}
.ribbon b {
  position: absolute;
  top: 50%;
  left: 1em;
  transform: translateY(-50%);
  font-family: system-ui, sans-serif;
  font-weight: 700;
  text-shadow: 0 1px 4px #061249;
  z-index: 1;
}
.ribbon.right b {
  left: auto;
  right: 1em;
  text-shadow: none;
  color: #2f0a09;
}
@container (height<710px) {
  .forms {
    padding: 1.7cqh 0 4cqh;
  }
  .breakdown {
    padding-top: 1.7cqh;
  }
  .form b {
    font-size: 1.28em;
  }
  .forms:not(.dense, .foreign) .form:first-child strong {
    font-size: min(15.6 * var(--u), calc(90 * var(--u) / var(--digits)));
  }
}
@container (width>=520px) and (height<590px) {
  .forms {
    width: 100%;
    grid-template-columns: 44% 50%;
    grid-template-rows: auto;
    gap: 6%;
    align-items: center;
    padding: 0;
  }
  .forms .river {
    mask-image: linear-gradient(90deg, transparent 41%, #0001 68%, #000 89%);
    width: 95%;
    left: 8%;
  }
  .forms h2 {
    font-size: var(--headline);
  }
  .forms header p {
    font-size: 1em;
  }
  .breakdown {
    height: 100%;
    padding: 0;
  }
  .form {
    padding-left: 0.8em;
  }
  .form b {
    font-size: 1em;
  }
  .forms .form:first-child strong::after {
    display: none;
  }
  .forms .form strong {
    font-size: calc(13 * var(--u));
  }
  .dense .form {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5em;
  }
  .dense .form strong {
    font-size: 1.28em;
  }
  .dense .form b {
    font-size: 0.93em;
  }
  .mark,
  .solo .mark {
    width: 42%;
  }
  .comparison {
    gap: 3cqh;
  }
  .ribbon {
    height: 1.45em;
    margin-top: 0.4em;
  }
  .people {
    font-size: 1.1em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .river use {
    stroke-dasharray: 1;
    animation: flow 1.7s 0.35s cubic-bezier(0.38, 0.1, 0.3, 1) backwards;
  }
  .river .mist {
    animation:
      flow 1.85s 0.4s ease-in-out backwards,
      flutter 4.2s 2s infinite alternate ease-in-out;
  }
  .form,
  .balance,
  header p,
  .people {
    animation: rise 0.54s calc(0.64s + var(--i, 0) * 0.19s) ease-out backwards;
  }
  .mark {
    animation: float-in 0.89s calc(0.67s + var(--i) * 0.21s) cubic-bezier(0.17, 0.8, 0.23, 1) backwards;
  }
  .frame {
    animation: fan 0.76s calc(1s + var(--n) * 0.04s) ease-out backwards;
  }
  .voice path {
    animation: sound 0.58s calc(1.48s + var(--n) * 0.014s) ease-out backwards;
  }
  .ribbon {
    transform-origin: left;
    animation: unroll 0.71s calc(0.74s + var(--i) * 0.23s) ease-out backwards;
  }
  @keyframes flow {
    from {
      stroke-dashoffset: 1;
    }
  }
  @keyframes flutter {
    to {
      opacity: 0.5;
      translate: 6px 0;
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 9px;
    }
  }
  @keyframes float-in {
    from {
      opacity: 0;
      translate: 8% -15%;
      scale: 0.7;
    }
  }
  @keyframes fan {
    from {
      transform: translate(-76px, 27px) scale(0.1);
    }
  }
  @keyframes sound {
    from {
      scale: 1 0;
    }
  }
  @keyframes unroll {
    from {
      transform: skew(-16deg) scaleX(0);
    }
  }
}
</style>
