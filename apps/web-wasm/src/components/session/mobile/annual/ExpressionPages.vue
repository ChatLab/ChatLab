<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const { language, pair } = report
const format = (value: number) => value.toLocaleString(language)
</script>

<template>
  <div class="expression">
    <header>
      <div class="chapter-label">{{ report.year }} · {{ t('browser.report.expression.emoji') }}</div>
      <h2 class="chapter-title">
        <i18n-t keypath="browser.report.expression.distinct" scope="global">
          <template #n>
            <strong>{{ format(report.distinctEmoji) }}</strong>
          </template>
        </i18n-t>
      </h2>
    </header>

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
  .bubble {
    flex-basis: min(44%, 30cqh);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .illustration {
    animation: arrive 0.64s 0.74s ease-out backwards;
  }

  .symbols > div:last-child {
    animation: arrive 0.56s 0.96s ease-out backwards;
  }
  @keyframes arrive {
    from {
      opacity: 0;
      translate: 0 9px;
    }
  }
}
</style>
