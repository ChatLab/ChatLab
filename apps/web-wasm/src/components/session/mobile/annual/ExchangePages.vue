<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { pair, language } = report
const { t } = useI18n()
const format = (n: number) => n.toLocaleString(language)
const scale = Math.max(...pair.map((p) => p.average))
</script>
<template>
  <div class="exchange">
    <header>
      <div class="chapter-label">{{ report.year }} · {{ t('browser.report.voices') }}</div>
      <h2 class="chapter-title">{{ t('browser.report.exchangeStats.interval') }}</h2>
    </header>

    <div class="graphic gaps">
      <div v-for="p in pair" :key="p.memberId" class="gap">
        <div class="person">
          <b class="truncate" :title="p.name">{{ p.name }}</b>
          <span>{{ t('browser.report.exchangeStats.samples', { count: format(p.samples) }, p.samples) }}</span>
        </div>
        <div class="elapsed">
          <i18n-t keypath="browser.report.exchangeStats.seconds" scope="global" :plural="p.average">
            <template #count>
              <strong>{{ format(p.average) }}</strong>
            </template>
          </i18n-t>
        </div>
        <div class="track" aria-hidden="true">
          <i :style="{ width: (p.average / scale) * 100 + '%' }" />
        </div>
      </div>
    </div>
    <p class="chapter-detail">
      {{ t('browser.report.exchangeStats.intervalNote') }}
    </p>
  </div>
</template>

<style scoped>
.exchange {
  --other: #b0391e;
  width: var(--measure);
  height: 100%;
  min-width: 0;
  padding-block: 4.4cqh 2.4cqh;
  display: flex;
  flex-direction: column;
  text-align: left;
  font-size: var(--note);
  line-height: 1.4;
}
.chapter-label {
  color: var(--accent);
  font-weight: 650;
  margin-bottom: 0.58em;
}
h2 {
  font-size: var(--headline);
  line-height: 1.32;
  font-weight: 750;
  text-wrap: balance;
  letter-spacing: -0.035em;
  white-space: pre-line;
}
strong {
  font:
    820 var(--figure)/1.12 system-ui,
    sans-serif;
  color: var(--accent);
  letter-spacing: -0.05em;
  font-variant-numeric: tabular-nums;
}
.graphic {
  margin: auto 0;
  padding-block: 2.4cqh;
}
.person b {
  font-size: 1.14em;
  font-weight: 700;
}
.person b::before {
  content: '';
  display: inline-block;
  width: 0.62em;
  height: 0.62em;
  border-radius: 50%;
  margin-right: 0.46em;
  background: #4e43cb;
}
.gap:last-child b::before {
  background: #eb542d;
}
.gap:last-child strong {
  color: var(--other);
}
.person {
  display: flex;
  align-items: baseline;
  gap: 0.58em;
}
.person span {
  white-space: nowrap;
  color: var(--muted);
}
.gap:last-child {
  margin-top: 7cqh;
  text-align: right;
}
.gap:last-child .person {
  justify-content: flex-end;
}
.elapsed {
  font-weight: 650;
  margin: 0.5em 0 0.9em;
}
.track {
  background: #31245426;
  height: 2px;
  margin-inline: 0.48em;
}
.track i {
  position: relative;
  display: block;
  height: 100%;
  background: currentColor;
  color: #4e43cb;
  margin-left: auto;
  transform-origin: right;
}
.track i::before,
.track i::after {
  position: absolute;
  content: '';
  top: 50%;
  left: 0;
  width: 0.48em;
  height: 0.48em;
  border-radius: 50%;
  translate: -50% -50%;
  background: currentColor;
}
.track i::after {
  left: 100%;
  width: 1em;
  height: 1em;
  border-radius: 50% 50% 50% 2px;
}
.gap:last-child i {
  margin: 0;
  color: #eb542d;
  transform-origin: left;
}
.gap:first-child i::before {
  left: 100%;
}
.gap:first-child i::after {
  left: 0;
  border-radius: 50% 50% 2px 50%;
}
.chapter-detail {
  color: var(--muted);
  text-wrap: pretty;
}
@container (height < 695px) {
  .exchange {
    padding-block: 1.6cqh 1cqh;
  }
  .gap:last-child {
    margin-top: 5cqh;
  }
}
@container (width >= 520px) and (height < 540px) {
  .exchange {
    display: grid;
    grid-template-columns: 44% 50%;
    column-gap: 6%;
    row-gap: 3cqh;
    align-content: center;
    width: 100%;
    padding: 0;
  }
  .graphic {
    grid-area: 1/2/3/3;
    min-width: 0;
    padding: 0;
  }
  .elapsed {
    margin: 0.15em 0 0.54em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .graphic {
    animation: reveal 0.5s 0.65s ease-out backwards;
  }
  .graphic i {
    animation: span 0.64s 0.74s ease-out backwards;
  }
  .gap:last-child i {
    animation-delay: 0.95s;
  }
  @keyframes span {
    from {
      transform: scaleX(0);
    }
  }
  @keyframes reveal {
    from {
      opacity: 0;
    }
  }
}
</style>
