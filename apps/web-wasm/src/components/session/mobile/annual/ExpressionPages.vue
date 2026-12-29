<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { getMessageTypeName, MessageType } from '@/types/base'
import type { AnnualReport } from '../useAnnualReport'

const { scene, report } = defineProps<{ scene: string; report: AnnualReport }>()
const { t } = useI18n()
const { media, language, pair } = report
const format = (value: number) => value.toLocaleString(language)
const messages = (count: number) => t('browser.sessions.messages', { count: format(count) }, count)
const written = report.months.filter((m) => m.characters)
const months = written.length <= 2 ? written : report.months
const maxChars = Math.max(1, ...months.map((m) => m.characters))
const month = (m: number) => new Date(report.year, m).toLocaleDateString(language, { month: 'short' })
const colors = ['#3152bd', '#bb3067', '#007973', '#bd4515', '#3152bd']
const rows =
  media?.kind === 'split'
    ? [
        { label: t('common.messageType.text'), left: media.written, total: report.characters },
        { label: t('common.messageType.image'), left: media.pictures, total: report.images },
      ]
    : []
const items = media && media.kind !== 'split' ? media.items : []
const visible = (items.length > 5 ? items.slice(0, 4) : items).map(({ type, count }) => ({
  label: type === MessageType.EMOJI ? t('analysis.overview.dailyTrend.stickers') : getMessageTypeName(type, t),
  count,
}))
if (items.length > visible.length) {
  const rest = items.slice(visible.length)
  visible.push({
    label: t('browser.report.expression.remaining', { count: format(rest.length) }),
    count: rest.reduce((sum, item) => sum + item.count, 0),
  })
}
</script>

<template>
  <div class="expression">
    <header>
      <div class="chapter-label">{{ report.year }} · {{ t('browser.report.expression.' + scene) }}</div>
      <h2 class="chapter-title">
        <i18n-t
          v-if="scene === 'letters'"
          keypath="browser.report.expression.longMessages"
          scope="global"
          :plural="report.longMessages"
        >
          <template #n>
            <strong>{{ format(report.longMessages) }}</strong>
          </template>
        </i18n-t>
        <i18n-t v-else-if="scene === 'emoji'" keypath="browser.report.expression.distinct" scope="global">
          <template #n>
            <strong>{{ format(report.distinctEmoji) }}</strong>
          </template>
        </i18n-t>
        <template v-else-if="media?.kind === 'split'">{{ t('browser.report.expression.split') }}</template>
        <i18n-t v-else-if="media" :keypath="'browser.report.expression.' + media.kind" scope="global">
          <template #n>
            <strong>{{ format(media.kind === 'shares' ? media.count : items.length) }}</strong>
          </template>
        </i18n-t>
      </h2>
    </header>

    <template v-if="scene === 'letters'">
      <p v-if="months.length > 1" class="total">
        {{ t('browser.report.expression.characters', { count: format(report.characters) }) }}
      </p>
      <div class="illustration manuscript" :class="{ compact: months.length <= 2 }">
        <div v-for="(m, i) in months" :key="m.month" :style="{ '--i': i }">
          <span>
            {{ month(m.month) }}
            <template v-if="months.length === 1">· {{ t('analysis.overview.identity.totalCharacters') }}</template>
          </span>
          <div class="rule">
            <i
              :style="{
                width: (m.characters / maxChars) * 100 + '%',
                background: colors[Math.floor((m.month + 1) / 3)],
              }"
            />
          </div>
          <b>{{ m.characters ? format(m.characters) : '—' }}</b>
        </div>
      </div>
      <p class="chapter-detail">{{ t('browser.report.expression.byMonth') }}</p>
    </template>

    <template v-else-if="scene === 'emoji'">
      <div class="illustration symbols">
        <div v-for="person in pair" :key="person.memberId">
          <template v-if="person.emoji">
            <span class="bubble">{{ person.emoji.symbol }}</span>
            <div class="speaker">
              <b class="truncate" :title="person.name">{{ person.name }}</b>
              {{ t('browser.report.expression.uses', { count: format(person.emoji.count) }) }}
              <span v-if="person.emoji.tied">{{ t('browser.report.expression.tie') }}</span>
            </div>
          </template>
        </div>
      </div>
      <p class="chapter-detail">{{ t('browser.report.expression.emojiRule') }}</p>
    </template>

    <template v-else-if="media?.kind === 'split'">
      <div class="illustration split">
        <div class="ends names">
          <b v-for="p in pair" :key="p.memberId" :title="p.name">
            <span class="truncate">{{ p.name }}</span>
          </b>
        </div>
        <div v-for="row in rows" :key="row.label" class="comparison">
          <div class="ends">
            <strong>{{ format(row.left) }}</strong>
            <span>{{ row.label }}</span>
            <strong>{{ format(row.total - row.left) }}</strong>
          </div>
          <div class="ribbon" aria-hidden="true" :class="{ right: row.left * 2 < row.total }">
            <i :style="{ width: (row.left / row.total) * 100 + '%' }" />
            <b>
              {{
                (Math.max(row.left, row.total - row.left) / row.total).toLocaleString(language, {
                  style: 'percent',
                  maximumFractionDigits: 1,
                })
              }}
            </b>
          </div>
        </div>
      </div>
      <p class="chapter-detail">{{ t('browser.report.expression.units') }}</p>
    </template>

    <template v-else-if="media">
      <div class="illustration breakdown">
        <div v-for="(item, i) in visible" :key="i" :style="{ '--i': i }">
          <div class="ends">
            <b>{{ item.label }}</b>
            {{ messages(item.count) }}
          </div>
          <div class="rule"><i :style="{ width: (item.count / media.count) * 100 + '%' }" /></div>
        </div>
      </div>
      <p class="chapter-detail">{{ t('analysis.overview.identity.totalMessages') }} · {{ format(report.total) }}</p>
    </template>
  </div>
</template>
<style scoped>
.expression {
  --left: #4e43cb;
  --right: #ff643b;
  width: var(--measure);
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 4.4cqh 0 2.4cqh;
  text-align: left;
  font-size: var(--note);
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.expression > * {
  flex: none;
}
.chapter-label {
  color: var(--accent);
  font-weight: 650;
  letter-spacing: 0.055em;
  margin-bottom: 0.58em;
}
h2 {
  font-size: var(--headline);
  font-weight: 750;
  line-height: 1.34;
  letter-spacing: -0.035em;
  white-space: pre-line;
  text-wrap: balance;
}
h2 strong {
  font:
    820 var(--figure)/1.06 system-ui,
    sans-serif;
  color: var(--accent);
  letter-spacing: -0.055em;
}
.total {
  font-size: 1.13em;
  margin-top: 1.8cqh;
}
.chapter-detail {
  color: var(--muted);
  text-wrap: pretty;
}
.illustration {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  margin: auto 0;
  padding: 3cqh 0;
}
.manuscript {
  grid-template-columns: auto 1fr auto;
  gap: 1.25cqh 0.9em;
}
.manuscript > div {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1/-1;
  align-items: center;
}
.manuscript span {
  color: var(--muted);
}
.manuscript b {
  text-align: right;
  font-weight: 600;
}
.manuscript.compact {
  row-gap: 5cqh;
  grid-template-columns: auto 1fr;
}
.compact > div {
  align-items: baseline;
}
.compact b {
  font-size: clamp(24px, 10 * var(--u), 48px);
  letter-spacing: -0.045em;
}
.compact .rule {
  grid-area: 2/1/3/-1;
}
.rule {
  display: flex;
  align-items: center;
  background: linear-gradient(#4e43542b, #4e43542b) center / 100% 1px no-repeat;
}
.rule i {
  height: max(6px, 2.5 * var(--u));
  border-radius: 2px 1em 1em 2px;
  background: var(--left);
}
.breakdown,
.split {
  gap: 4.5cqh;
}
.breakdown .rule i {
  height: 1em;
}
.breakdown .rule {
  margin-top: 0.5em;
}
.ends {
  display: flex;
  justify-content: space-between;
  gap: 0.5em;
  align-items: baseline;
}
.names {
  font-size: 1.25em;
}
.names b {
  display: flex;
  align-items: center;
  max-width: 48%;
}
.names b::before,
.names b:last-child::after {
  content: '';
  flex: none;
  width: 0.68em;
  height: 0.68em;
  border-radius: 50%;
  margin-right: 0.34em;
  background: var(--left);
}
.names b:last-child::before {
  display: none;
}
.names b:last-child::after {
  margin: 0 0 0 0.34em;
  background: var(--right);
}
.comparison .ends {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
}
.comparison strong {
  font:
    760 min(7.8 * var(--u), 8cqw)/1.2 system-ui,
    sans-serif;
  letter-spacing: -0.05em;
}
.comparison strong:last-child {
  text-align: right;
}
.ribbon {
  position: relative;
  display: flex;
  align-items: center;
  height: calc(10 * var(--u));
  background: var(--right);
  border-radius: 2em;
  overflow: hidden;
  margin-top: 0.55em;
}
.ribbon i {
  height: 100%;
  background: var(--left);
}
.ribbon b {
  position: absolute;
  padding: 0 1em;
  color: white;
}
.ribbon.right b {
  right: 0;
  color: #2d1523;
}
.symbols {
  gap: 3.5cqh;
}
.symbols > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7%;
}
.symbols > div:last-child {
  flex-direction: row-reverse;
  text-align: right;
}
.speaker {
  min-width: 0;
}
.speaker b,
.speaker span {
  display: block;
}
.speaker b {
  font-size: 1.3em;
  margin-bottom: 0.23em;
}
.speaker span {
  color: var(--muted);
}
.bubble {
  position: relative;
  min-width: 0;
  display: grid;
  place-items: center;
  flex: 0 0 45%;
  aspect-ratio: 1.12;
  background: var(--left);
  border-radius: 46%;
  font:
    calc(21 * var(--u))/1 'Apple Color Emoji',
    'Segoe UI Emoji',
    'Noto Color Emoji',
    sans-serif;
}
.bubble::before {
  content: '';
  position: absolute;
  width: 28%;
  height: 23%;
  left: 4%;
  bottom: -1%;
  background: inherit;
  clip-path: polygon(32% 0, 0 100%, 100% 56%);
}
.symbols > div:last-child .bubble {
  background: var(--right);
}
.symbols > div:last-child .bubble::before {
  left: auto;
  right: 4%;
  scale: -1 1;
}
@container (height < 670px) {
  .expression {
    padding-block: 2cqh;
  }
  .manuscript {
    row-gap: 0.47cqh;
    padding-block: 1.8cqh;
  }
}
@container (width >= 520px) and (height < 540px) {
  .expression {
    width: 100%;
    display: grid;
    grid-template-columns: 44% 51%;
    grid-template-rows: auto auto auto;
    column-gap: 5%;
    align-content: center;
    padding: 0;
  }
  .expression > * {
    grid-column: 1;
    min-width: 0;
  }
  .chapter-detail {
    margin-top: 2cqh;
  }
  .illustration {
    grid-area: 1/2/-1/3;
    padding: 0;
  }
  .manuscript {
    line-height: 1.2;
  }
  .bubble {
    flex-basis: min(44%, 30cqh);
  }
  .ribbon {
    height: 1.85em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .illustration,
  .total {
    animation: arrive 0.64s 0.74s ease-out backwards;
  }
  .rule i {
    transform-origin: left;
    animation: write 0.54s calc(0.74s + var(--i) * 0.035s) ease-out backwards;
  }
  .symbols > div:last-child,
  .comparison:last-child {
    animation: arrive 0.56s 0.96s ease-out backwards;
  }
  @keyframes write {
    from {
      transform: scaleX(0);
    }
  }
  @keyframes arrive {
    from {
      opacity: 0;
      translate: 0 9px;
    }
  }
}
</style>
