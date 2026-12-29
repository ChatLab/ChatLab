<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const { language, pair } = report
const fmt = (n: number) => n.toLocaleString(language)
const same = pair.every((p) => p.emoji && !p.emoji.tied) && pair[0].emoji?.symbol === pair[1].emoji?.symbol
const [opening, title] = t(same ? 'browser.report.expression.sameEmoji' : 'browser.report.expression.regulars').split(
  '\n'
)
const digits = Math.max(...pair.map((p) => fmt(p.emoji?.count ?? 0).length))
</script>
<template>
  <div class="expression" :class="{ same, foreign: !language.startsWith('zh') }" :style="{ '--digits': digits }">
    <svg class="swirl" viewBox="0 0 400 810" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <radialGradient id="flame" cx=".1" cy=".37" r=".62">
          <stop stop-color="#ff3714" />
          <stop offset=".53" stop-color="#ff7643" />
          <stop offset="1" stop-color="#ff5726" stop-opacity="0" />
        </radialGradient>
        <pattern id="screen" width="3.3" height="3.3" patternUnits="userSpaceOnUse" patternTransform="rotate(22)">
          <circle cx="1" cy="1" r=".9" fill="#fff9d9" opacity=".4" />
        </pattern>
      </defs>
      <path d="M433 135C373 242 188 229 199 407S220 538 -25 889L450 919Z" fill="url(#flame)" />
      <path d="M-40 0H445V814H-40Z" fill="url(#screen)" />
    </svg>
    <header>
      <h2>
        {{ opening }}
        <br />
        <em>{{ title }}</em>
      </h2>
      <i18n-t tag="p" keypath="browser.report.expression.distinct" scope="global">
        <template #n>
          <strong>{{ fmt(report.distinctEmoji) }}</strong>
        </template>
      </i18n-t>
    </header>
    <div class="pair">
      <div v-for="(person, i) in pair" :key="person.memberId" class="person" :style="{ '--i': i }">
        <template v-if="person.emoji">
          <div class="paper">
            <svg viewBox="0 0 200 200" aria-hidden="true">
              <path d="M0 99 Q-1 -32 92 -67 Q106 -70 96 -60 Q61 -24 52 19 L4 110Z" />
              <path v-if="!i" d="M71 24Q95 -38 156 -57 Q167 -60 161 -51 Q130 -20 124 13Z" />
              <circle cx="100" cy="100" r="100" />
            </svg>
            <span>{{ person.emoji.symbol }}</span>
          </div>
          <div class="author">
            <b class="truncate" :title="person.name">{{ person.name }}</b>
            <div>
              <i18n-t keypath="browser.report.expression.uses" scope="global">
                <template #count>
                  <strong>{{ fmt(person.emoji.count) }}</strong>
                </template>
              </i18n-t>
              <i class="ink-stroke" aria-hidden="true" />
            </div>
            <small v-if="person.emoji.tied">{{ t('browser.report.expression.tie') }}</small>
          </div>
        </template>
      </div>
    </div>
    <p class="rule">{{ t('browser.report.expression.emojiRule') }}</p>
  </div>
</template>
<style scoped>
.expression {
  position: relative;
  isolation: isolate;
  width: var(--measure);
  height: 100%;
  min-width: 0;
  display: grid;
  grid-template-rows: auto 1fr auto;
  text-align: left;
  line-height: 1.3;
  color: #05172d;
  font-size: var(--note);
  padding: 3.9cqh 0 2.4cqh;
}
.swirl {
  position: absolute;
  left: -8%;
  top: calc(10px - var(--top));
  width: 116%;
  height: 100cqh;
  z-index: -1;
  mask-image: linear-gradient(90deg, transparent, #000 20% 79%, transparent);
}
h2 {
  font: 800 calc(13.4 * var(--u))/1.05 var(--serif);
  letter-spacing: -0.05em;
  transform: rotate(-4deg) skewX(-6deg);
  transform-origin: left top;
}
em {
  font-style: normal;
  color: #f33a05;
  font-size: 1.33em;
}
.same em {
  font-size: 1.19em;
}
.foreign h2 {
  font-size: calc(8.65 * var(--u));
}
.foreign em {
  font-size: 1.11em;
}
header p {
  font-size: 1.03em;
  font-weight: 680;
  margin-top: 1.4cqh;
}
header strong {
  color: #d72d05;
  font: 800 1.73em/1 var(--serif);
}
.pair {
  min-height: 0;
  grid-template-rows: minmax(0, 1fr) auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 9%;
  padding-top: 5cqh;
}
.person {
  display: grid;
  grid-template-rows: subgrid;
  grid-row: 1/3;
  min-width: 0;
  --color: #0789e6;
}
.person:last-child {
  --color: #fd471f;
}
.paper {
  position: relative;
  display: grid;
  align-self: center;
  place-items: center;
  width: 121%;
  aspect-ratio: 1/1;
  justify-self: center;
  margin-left: -6%;
}
.person:last-child .paper {
  margin-left: 6%;
}
.paper svg {
  width: 100%;
  height: 100%;
  position: absolute;
  overflow: visible;
  fill: #fffbef;
}
.paper path {
  transform-origin: 50% 28%;
}
.person:last-child svg {
  rotate: 0.5turn;
}
.paper span {
  position: absolute;
  font:
    calc(33 * var(--u))/1 'Apple Color Emoji',
    'Segoe UI Emoji',
    'Noto Color Emoji',
    sans-serif;
  white-space: nowrap;
  filter: drop-shadow(0 4px 6px #3f27201a);
}
.author {
  font-weight: 810;
  line-height: 1.1;
  letter-spacing: -0.03em;
  color: #0c1015;
  min-width: 0;
  min-height: calc(31 * var(--u));
  padding-bottom: 0.7em;
}
.author b {
  display: block;
  font-size: 1.66em;
}
.author div {
  width: max-content;
  position: relative;
  font-size: 1.44em;
  margin: 0.13em 0 1em;
  white-space: nowrap;
}
.author strong {
  font:
    850 min(calc(15.8 * var(--u)), calc(55 * var(--u) / var(--digits)))/0.98 system-ui,
    sans-serif;
  letter-spacing: -0.069em;
}
.ink-stroke {
  position: absolute;
  left: 0;
  bottom: -0.76em;
  width: 100%;
  height: 0.49em;
  border-radius: 70% 90% 0 0;
  border-top: calc(1.5 * var(--u)) solid var(--color);
  transform: rotate(-4deg);
}
.author small {
  color: #1a2236;
  font-size: 0.94em;
  letter-spacing: 0;
}
.foreign .author div {
  font-size: 1em;
}
.foreign .author strong {
  font-size: min(calc(13.5 * var(--u)), calc(42 * var(--u) / var(--digits)));
}
.rule {
  font: 650 1em/1.45 var(--serif);
  text-wrap: balance;
  text-align: center;
}
@container (height < 816px) {
  .person:last-child .paper path {
    transform: scale(0.95, 0.68);
  }
}
@container (height < 724px) {
  .expression {
    padding-block: 2.4cqh 1.3cqh;
  }
  .paper path {
    transform: scale(0.95, 0.73);
  }
  .person:last-child .paper path {
    transform: scale(0.94, 0.59);
  }
  .paper span {
    font-size: calc(29.6 * var(--u));
  }
  .paper {
    width: 104%;
  }
  .author b {
    font-size: 1.42em;
  }
  .ink-stroke {
    bottom: -0.72em;
    height: 0.37em;
  }
  .author {
    min-height: calc(29 * var(--u));
  }
  .pair {
    padding-top: 4.5cqh;
  }
}
@container (width>=520px) and (height<590px) {
  .expression {
    width: 100%;
    grid-template-columns: 40% 56%;
    grid-template-rows: auto auto;
    gap: 3cqh 4%;
    align-content: center;
    padding: 0;
  }
  .swirl {
    left: 22%;
    width: 87%;
  }
  .pair {
    grid-area: 1/2/3/3;
    padding: 0;
    column-gap: 12%;
    align-self: center;
  }
  .person:last-child .paper path {
    transform: scale(0.94, 0.56);
  }
  .paper {
    width: min(27cqh, 88%);
    margin-bottom: 5cqh;
  }
  .paper span {
    font-size: calc(32 * var(--u));
  }
  .author {
    padding: 0;
    text-align: center;
  }
  .author b {
    font-size: 1.12em;
  }
  .author div {
    font-size: 1.13em;
    margin: 0.22em auto 0.94em;
  }
  .author strong {
    font-size: min(calc(13.4 * var(--u)), calc(62 * var(--u) / var(--digits)));
  }
  .rule {
    text-align: left;
    font-size: 0.94em;
  }
  .expression h2 {
    font-size: var(--headline);
  }
  .expression em {
    font-size: 1.14em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .swirl {
    animation: unfold 1.36s 0.18s cubic-bezier(0.22, 0.79, 0.19, 1) backwards;
  }
  .paper {
    animation: bloom 0.75s calc(0.44s + 0.18s * var(--i)) cubic-bezier(0.19, 0.73, 0.12, 1) backwards;
  }
  .paper span {
    animation: pop 0.76s calc(0.6s + 0.18s * var(--i)) cubic-bezier(0.25, 0.72, 0.2, 1) backwards;
  }
  .paper path {
    animation: quote 0.71s calc(0.67s + 0.18s * var(--i)) ease-out backwards;
  }
  .author,
  .rule {
    animation: ink 0.58s 1.12s ease-out backwards;
  }
  .ink-stroke {
    transform-origin: left;
    animation: tick 0.37s calc(1.35s + var(--i) * 0.12s) ease-out backwards;
  }
  .rule {
    animation-delay: 1.47s;
  }
  @keyframes unfold {
    from {
      opacity: 0;
      transform: translate(25%, 20%) scale(0.7);
    }
  }
  @keyframes bloom {
    from {
      opacity: 0;
      transform: translateX(calc((var(--i) - 0.5) * 120%)) scale(0.7) rotate(-26deg);
    }
  }
  @keyframes quote {
    from {
      transform: scale(1, 0);
    }
  }
  @keyframes pop {
    0% {
      opacity: 0;
      transform: scale(0.2) rotate(-23deg);
    }
    57% {
      transform: scale(1.11) rotate(7deg);
    }
    80% {
      transform: scale(0.98) rotate(-2deg);
    }
  }
  @keyframes ink {
    from {
      opacity: 0;
      translate: 0 8px;
    }
  }
  @keyframes tick {
    from {
      transform: scaleX(0);
    }
  }
}
</style>
