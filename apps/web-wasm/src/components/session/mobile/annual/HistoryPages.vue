<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
import Excerpt from './Excerpt.vue'

const AchievementMedal = defineAsyncComponent(() => import('../../achievements/AchievementMedal.vue'))
const props = defineProps<{
  report: AnnualReport
  history: NonNullable<AnnualReport['history']>
  scene: string
  sessionId: string
  rightSpeakerId?: string
  thousandDay: string
}>()
const { report, history } = props
const { year, language } = report
const { years, reply, previous, terms } = history
const { t, tm, rt } = useI18n()
const first = years[0].year
const selected = ref(year)
const format = (n: number) => n.toLocaleString(language)
const messages = (count: number) => t('browser.sessions.messages', { count: format(count) }, count)
const stamp = (iso: string) =>
  dayjs(iso).toDate().toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' })
function detail(index: number) {
  const y = years[index]
  return (
    y.year +
    ' · ' +
    (y.activeDays
      ? t('browser.report.days', { days: y.activeDays }, y.activeDays) + ' · ' + messages(y.messageCount)
      : t('browser.report.history.empty'))
  )
}
const scale = Math.max(...years.map((y) => y.activeDays))
const light = new Map(history.dates.map((date) => [date.slice(5), Number(date.slice(0, 4))]))
const leap = light.get('02-29')
light.delete('02-29')
const count = computed(() => Array.from(light.values()).filter((y) => y <= selected.value).length)
const months =
  props.scene === 'almanac' && !terms
    ? Array.from({ length: 12 }, (_, i) => {
        const name = String(i + 1).padStart(2, '0')
        return {
          name,
          days: Array.from({ length: new Date(2023, i + 1, 0).getDate() }, (_, j) =>
            light.get(name + '-' + String(j + 1).padStart(2, '0'))
          ),
        }
      })
    : []
const lastTerm = terms?.reduce((last, date, i) => (date > terms[last] ? i : last), 0) ?? 0
const termNames = terms ? (tm('browser.report.history.termNames') as string[]).map((name) => rt(name)) : []
</script>

<template>
  <div class="retrospect">
    <template v-if="scene === 'history'">
      <header>
        <div class="chapter-label">{{ first }} – {{ year }} · {{ t('browser.report.history.title') }}</div>
        <h2 v-if="thousandDay" class="chapter-title">
          {{ stamp(thousandDay) }}
          <br />
          <i18n-t keypath="browser.report.history.thousand" scope="global">
            <template #count>
              <strong>{{ format(1000) }}</strong>
            </template>
          </i18n-t>
        </h2>
        <h2 v-else-if="previous" class="chapter-title">
          <i18n-t keypath="browser.report.history.surpassed" scope="global">
            <template #year>{{ year }}</template>
            <template #count>
              <strong>{{ format(report.total) }}</strong>
            </template>
          </i18n-t>
        </h2>
        <h2 v-else class="chapter-title">
          <i18n-t keypath="browser.report.history.total" scope="global">
            <template #years>{{ history.recorded }}</template>
            <template #count>
              <strong>{{ format(history.activeDays) }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div v-if="thousandDay" class="graphic milestone">
        <AchievementMedal id="C015" />
        <b>{{ t('browser.report.history.medal') }}</b>
      </div>
      <div v-else-if="previous" class="graphic comparison">
        <div v-for="(n, i) in [previous, report.total]" :key="i">
          <span>{{ i ? year : year - 5 + ' – ' + (year - 1) }}</span>
          <b>{{ messages(n) }}</b>
          <i :style="{ width: (100 * n) / report.total + '%' }" />
        </div>
      </div>
      <div v-else class="graphic columns" :class="{ dense: years.length > 6 }">
        <button
          v-for="(y, i) in years"
          :key="y.year"
          type="button"
          :aria-label="detail(i)"
          :aria-pressed="y.year === selected"
          @click="selected = y.year"
        >
          <span
            v-if="y.activeDays"
            :style="{ height: (y.activeDays / scale) * 100 + '%', '--delay': i / years.length + 's' }"
          >
            <b v-if="years.length <= 6 || selected === y.year">{{ y.activeDays }}</b>
          </span>
          <i v-else>–</i>
          <small v-if="years.length <= 6 || i === 0 || y.year === year">{{ y.year }}</small>
        </button>
      </div>
      <p v-if="!thousandDay && !previous" class="chapter-detail" aria-live="polite">{{ detail(selected - first) }}</p>
    </template>

    <template v-else-if="reply">
      <header>
        <div class="chapter-label">{{ year }} · {{ t('browser.report.history.reply') }}</div>
        <h2 class="chapter-title">
          <i18n-t keypath="browser.report.history.distance" scope="global" :plural="reply.days">
            <template #count>
              <strong>{{ format(reply.days) }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic">
        <Excerpt
          :disabled="!reply.messageIds"
          :session-id="sessionId"
          :right-speaker-id="rightSpeakerId"
          :range="{ startTs: reply.original.ts, endTs: reply.reply.ts, messageIds: reply.messageIds }"
        >
          <div class="connection">
            <div v-for="(item, i) in [reply.reply, reply.original]" :key="item.ts">
              <span>{{ t(i ? 'browser.report.history.original' : 'browser.report.history.answer') }}</span>
              <b class="truncate" :title="item.name">{{ item.name }}</b>
              <time>{{ dayjs.unix(item.ts).format('YYYY.MM.DD · HH:mm') }}</time>
            </div>
          </div>
        </Excerpt>
      </div>
    </template>

    <template v-else-if="terms">
      <header>
        <div class="chapter-label">{{ stamp(terms[lastTerm]) }} · {{ t('browser.report.history.terms') }}</div>
        <h2 class="chapter-title">
          <i18n-t keypath="browser.report.history.lastTerm" scope="global">
            <template #term>
              <strong>{{ termNames[lastTerm] }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic terms">
        <div v-for="(date, i) in terms" :key="date" :class="{ final: i === lastTerm }">
          <b>{{ termNames[i] }}</b>
          <time>{{ date.slice(0, 4) }}</time>
        </div>
      </div>
      <p class="chapter-detail">{{ t('browser.report.history.termNote') }}</p>
    </template>

    <template v-else>
      <header>
        <div class="chapter-label">{{ first }} – {{ year }} · {{ t('browser.report.history.calendar') }}</div>
        <h2 class="chapter-title" aria-live="polite">
          <i18n-t keypath="browser.report.history.lit" scope="global" :plural="count">
            <template #count>
              <strong>{{ count }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic fold">
        <div class="sheet" aria-hidden="true">
          <div v-for="month in months" :key="month.name">
            <b>{{ month.name }}</b>
            <i v-for="(y, i) in month.days" :key="i" :class="{ lit: y && y <= selected, fresh: y === selected }" />
          </div>
        </div>
        <div class="step">
          <button
            type="button"
            :disabled="selected === first"
            :aria-label="t('browser.report.history.through', { year: selected - 1 })"
            @click="selected--"
          >
            <UIcon name="i-heroicons-chevron-left" />
          </button>
          <b>{{ t('browser.report.history.through', { year: selected }) }}</b>
          <button
            type="button"
            :disabled="selected === year"
            :aria-label="t('browser.report.history.through', { year: selected + 1 })"
            @click="selected++"
          >
            <UIcon name="i-heroicons-chevron-right" />
          </button>
        </div>
      </div>
      <p class="chapter-detail">
        {{ t('browser.report.history.rule') }}
        <span v-if="leap && leap <= selected" class="leap" :class="{ fresh: leap === selected }">
          {{ t('browser.report.history.leap') }}
        </span>
      </p>
    </template>
  </div>
</template>

<style scoped>
.retrospect {
  width: var(--measure);
  height: 100%;
  display: flex;
  flex-direction: column;
  padding-block: 4.4cqh 2.4cqh;
  text-align: left;
  font-size: var(--note);
  line-height: 1.42;
  font-variant-numeric: tabular-nums;
}
.chapter-label {
  font-weight: 650;
  color: var(--accent);
  margin-bottom: 0.6em;
}
h2 {
  font-size: var(--headline);
  line-height: 1.32;
  letter-spacing: -0.035em;
  font-weight: 750;
  white-space: pre-line;
  text-wrap: balance;
}
strong {
  color: var(--accent);
  font:
    820 var(--figure)/1.1 system-ui,
    sans-serif;
  letter-spacing: -0.05em;
}
.chapter-detail {
  color: var(--muted);
  text-wrap: pretty;
}
.graphic {
  margin: auto 0;
  padding: 2.4cqh 0;
  min-width: 0;
}
button {
  cursor: pointer;
}
.columns {
  height: min(41cqh, 400px);
  display: flex;
  justify-content: space-evenly;
  padding: 2em 0;
}
.columns button {
  position: relative;
  flex: 1;
  max-width: 36%;
  min-width: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  color: var(--muted);
}
.columns span {
  display: block;
  position: relative;
  width: min(78%, 5em);
  min-height: 3px;
  border-radius: 1.15em 1.15em 1.15em 0.16em;
  background: #6456d5;
  transform-origin: bottom;
}
.columns b,
.columns small {
  position: absolute;
  white-space: nowrap;
  left: 50%;
  translate: -50% 0;
  font-size: 1em;
}
.columns b {
  bottom: calc(100% + 0.35em);
  color: #4b3dba;
  font-size: 1.13em;
}
.columns small {
  top: calc(100% + 0.65em);
}
.columns i {
  padding-bottom: 0.25em;
}
.dense button:first-child small {
  left: 0;
  translate: 0;
}
.dense button:last-child small {
  left: auto;
  right: 0;
  translate: 0;
}
.columns [aria-pressed='true'] span {
  background: var(--red);
}
.columns [aria-pressed='true'] :is(b, small) {
  color: #ac3318;
  font-weight: 750;
}
.milestone {
  --medal-size: min(28cqh, 43cqw, 225px);
  display: grid;
  justify-items: center;
  gap: 1.5em;
}
.milestone b {
  font-size: var(--headline);
}
.comparison > div {
  display: grid;
  grid-template-columns: auto auto;
  justify-content: space-between;
  align-items: baseline;
  row-gap: 0.65em;
}
.comparison > div + div {
  margin-top: 5cqh;
}
.comparison b {
  font-size: 1.2em;
}
.comparison i {
  grid-column: 1 / -1;
  height: clamp(16px, 5cqh, 54px);
  border-radius: 1.6em 1.6em 1.6em 0.2em;
  background: #6054ce;
  transform-origin: left;
  min-width: 3px;
}
.comparison > div + div i {
  background: var(--red);
}
.connection {
  --distance: min(12cqh, 120px);
  display: grid;
  position: relative;
  gap: var(--distance);
  margin-block: 2cqh 5cqh;
}
.connection::before {
  content: '';
  position: absolute;
  inset-block: calc(25% - var(--distance) / 4);
  left: 0.65em;
  width: 1.8em;
  border: 2px solid;
  border-color: #e63919 transparent #5140cb #ac607e;
  border-radius: 1.25em 0 0 1.25em;
  transform-origin: top;
}
.connection > div {
  position: relative;
  padding-inline-start: 3.4em;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  color: #ae3419;
}
.connection > div::before {
  content: '';
  width: 1em;
  height: 1em;
  background: var(--red);
  border-radius: 50% 50% 50% 2px;
  position: absolute;
  left: 1.95em;
  top: calc(50% - 0.5em);
}
.connection > div:last-child {
  color: #4738ba;
}
.connection > div:last-child::before {
  background: currentColor;
  rotate: 90deg;
}
.connection span {
  font-weight: 650;
}
.connection b {
  font-size: 1.24em;
  color: #201e23;
}
.connection time {
  font-size: clamp(17px, 5.3 * var(--u), 27px);
  letter-spacing: -0.03em;
  font-weight: 720;
  white-space: nowrap;
}
.sheet {
  display: grid;
  gap: min(1.1cqh, 0.56em);
}
.sheet > div {
  display: grid;
  grid-template-columns: 2em repeat(31, minmax(0, 1fr));
  align-items: center;
}
.sheet b {
  font-size: 0.86em;
  font-weight: 600;
  color: var(--muted);
}
.sheet i {
  width: 69%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #45357526;
  justify-self: center;
}
.sheet .lit {
  background: #594bcb;
}
.sheet .fresh {
  width: 84%;
  border-radius: 50% 50% 50% 1px;
  background: #dc401d;
}
.leap {
  display: block;
  margin-top: 0.25em;
}
.leap::before {
  content: '';
  display: inline-block;
  width: 0.54em;
  height: 0.54em;
  margin-right: 0.5em;
  border-radius: 50%;
  background: var(--accent);
}
.leap.fresh::before {
  border-bottom-left-radius: 1px;
  background: #dc401d;
}
.step {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 2.4cqh;
}
.step button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  font-size: 1.25em;
  color: var(--accent);
}
.step button:disabled {
  opacity: 0.28;
  cursor: auto;
}
.terms {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  align-items: center;
  gap: min(1.7cqh, 1em) 0.35em;
  text-align: center;
  line-height: 1.18;
}
.terms > div {
  display: grid;
  gap: 0.18em;
}
.terms b {
  text-wrap: balance;
}
.terms time {
  font-size: 0.86em;
  color: var(--muted);
}
.terms .final {
  color: var(--accent);
  border-bottom: 2px solid;
}
.retrospect:has(.terms) strong {
  font-size: 1.45em;
}
@container (height < 695px) {
  .retrospect {
    padding-block: 1.6cqh 1cqh;
  }
  .graphic:not(.columns) {
    padding-block: 1cqh;
  }
  .sheet {
    gap: 0.22em;
  }
  .terms {
    gap: 0.5em 0.3em;
  }
  .step {
    margin-top: 0.4em;
  }
  .connection {
    margin-block: 0;
  }
}
@container (width >= 520px) and (height < 540px) {
  .retrospect {
    display: grid;
    width: 100%;
    grid-template-columns: 43% 52%;
    column-gap: 5%;
    align-content: safe center;
    row-gap: 3cqh;
    padding: 0;
  }
  .graphic {
    grid-area: 1/2/3/3;
    align-self: center;
  }
  .columns {
    height: 56cqh;
  }
  .connection {
    --distance: 6cqh;
  }
  .sheet {
    gap: 0.55cqh;
  }
  .sheet b {
    line-height: 1;
  }
  .retrospect:has(.terms) {
    grid-template-columns: 36% 60%;
    column-gap: 4%;
  }
  .retrospect:has(.terms) strong {
    font-size: 1.2em;
  }
  .terms {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    font-size: 12px;
    gap: 1.4cqh 0.2em;
  }
  .terms > div {
    gap: 0;
  }
  .step {
    margin-top: 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .graphic {
    animation: appear 0.52s 0.6s ease-out backwards;
  }
  .columns span {
    animation: grow 0.54s calc(0.62s + 0.5 * var(--delay)) ease-out backwards;
  }
  .sheet .lit {
    animation: appear 0.42s 0.66s ease-out backwards;
  }
  .sheet .fresh {
    animation-delay: 0.93s;
  }
  .connection::before {
    animation: grow 0.6s 0.88s ease-out backwards;
  }
  .connection > div:last-child {
    animation: appear 0.46s 1.25s ease-out backwards;
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
      translate: 0 9px;
    }
  }
}
</style>
