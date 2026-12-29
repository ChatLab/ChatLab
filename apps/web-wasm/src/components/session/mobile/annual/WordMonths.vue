<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report, term, expanded, shortList } = defineProps<{
  report: AnnualReport
  term: { word: string; months: number[] }
  expanded: boolean
  shortList: boolean
}>()
const { t } = useI18n()
const { months, trail, language, year } = report
const fact = trail?.term.word === term.word ? trail : undefined
const counts = term.months
const max = Math.max(...counts)
const selected = ref(-1)
const month = (n: number) => new Date(year, n).toLocaleDateString(language, { month: 'short' })
const format = (n: number) => n.toLocaleString(language)
const note =
  fact?.kind === 'gap'
    ? t('browser.report.vocabulary.gap', { from: month(fact.from), to: month(fact.to), gap: fact.gap })
    : fact?.kind === 'steady'
      ? t('browser.report.vocabulary.steady', { count: fact.active })
      : fact?.kind === 'peak'
        ? t('browser.report.vocabulary.peak', { month: month(fact.month), count: format(max) })
        : ''
function read(i: number) {
  const count = counts[i]
  return (
    month(i) +
    ' · ' +
    (months[i].count
      ? t('browser.report.highlights.mentions', { count: format(count) }, count)
      : t('browser.report.vocabulary.empty'))
  )
}
function marked(i: number) {
  if (fact?.kind === 'peak') return i === fact.month
  if (fact?.kind === 'gap') return i === fact.from || i === fact.to
  return fact?.kind === 'steady' && counts[i] > 0
}
</script>

<template>
  <div class="timeline" :class="{ expanded, roomy: shortList }">
    <p v-if="note && expanded" class="chapter-title">{{ note }}</p>
    <div class="histogram">
      <button
        v-for="(n, i) in counts"
        :key="i"
        type="button"
        :title="read(i)"
        :aria-label="read(i)"
        :aria-pressed="selected === i"
        :class="{ marked: marked(i), empty: !months[i].count }"
        @click="selected = selected === i ? -1 : i"
      >
        <span class="bar">
          <i v-if="n" :style="{ height: (n / max) * 100 + '%', '--month': i }" />
        </span>
        <span>{{ i + 1 }}</span>
      </button>
      <div
        v-if="expanded && fact?.kind === 'gap'"
        class="bridge"
        aria-hidden="true"
        :style="{ left: ((fact.from + 0.5) / 12) * 100 + '%', width: ((fact.to - fact.from) / 12) * 100 + '%' }"
      />
    </div>
    <p class="readout" aria-live="polite">
      <span :class="{ invisible: selected >= 0 }">
        {{ !expanded && note ? note : t('browser.report.vocabulary.selectMonth') }}
      </span>
      <span v-if="selected >= 0">{{ read(selected) }}</span>
    </p>
  </div>
</template>

<style scoped>
.timeline {
  font-size: var(--note);
  color: var(--muted);
  margin-bottom: 1.3cqh;
}
.histogram {
  display: flex;
  height: 10cqh;
  min-height: 46px;
  position: relative;
  font-size: max(11px, 3 * var(--u));
  margin-top: 0.7cqh;
}
.roomy .histogram {
  height: 16cqh;
}
button {
  cursor: pointer;
  display: flex;
  flex: 1;
  align-items: center;
  flex-direction: column;
  gap: 0.5em;
  font-variant-numeric: tabular-nums;
}
.bar {
  display: flex;
  flex: 1;
  align-items: end;
  width: 100%;
  justify-content: center;
}
.bar i {
  width: 40%;
  min-height: 2px;
  border-radius: 100px;
  background: #5448cf;
}
.marked .bar i {
  background: #ba411e;
}
.empty .bar::before {
  content: '';
  width: 38%;
  border-bottom: 1px solid currentColor;
}
.marked {
  color: #a23417;
  font-weight: 750;
}
button[aria-pressed='true'] {
  background: #5144be18;
  border-radius: 16px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.readout {
  display: grid;
  margin: 0.65em 0 0;
  line-height: 1.35;
  text-wrap: pretty;
}
.readout span {
  grid-area: 1 / 1;
}
.expanded {
  margin: auto 0;
}
.expanded .chapter-title {
  white-space: pre-line;
  color: #201e23;
  font-size: var(--headline);
  line-height: 1.4;
  font-weight: 700;
  letter-spacing: -0.03em;
  text-wrap: balance;
}
.expanded .histogram {
  height: 33cqh;
  margin: 7cqh 0 3cqh;
  font-size: var(--note);
}
.expanded .bar {
  border-bottom: 1px solid #49496247;
  padding-bottom: 4px;
}
.expanded .bar i {
  width: 55%;
  border-radius: 10px 10px 2px 2px;
}
.bridge {
  position: absolute;
  bottom: calc(100% + 1cqh);
  height: 1.6cqh;
  border: 2px solid #ba411e;
  border-bottom: none;
  border-radius: 9px 9px 0 0;
}
@container (height < 695px) {
  .roomy .histogram {
    height: 10cqh;
  }
  .expanded .histogram {
    height: 28cqh;
  }
}
@container (width >= 520px) and (height < 540px) {
  .expanded .histogram {
    height: 26cqh;
    margin: 4cqh 0 1cqh;
  }
  .expanded .chapter-title {
    font-size: 16px;
  }
  .histogram {
    min-height: 38px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .bar i {
    transform-origin: bottom;
    animation: grow 0.58s calc(0.58s + var(--month) * 0.026s) ease-out backwards;
  }
  .bridge,
  .readout span:first-child {
    animation: explain 0.55s 1.05s ease-out backwards;
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
  }
  @keyframes explain {
    from {
      opacity: 0;
    }
  }
}
</style>
