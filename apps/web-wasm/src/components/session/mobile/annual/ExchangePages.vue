<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report, scene } = defineProps<{ report: AnnualReport; scene: string }>()
const { pair, segments, language } = report
const { t } = useI18n()
const format = (n: number) => n.toLocaleString(language)
const edges = (['starts', 'ends'] as const).map((key) => ({
  key,
  unknown: segments - pair[0][key] - pair[1][key],
}))
const scale = Math.max(...pair.map((p) => p.average))
</script>
<template>
  <div class="exchange">
    <header>
      <div class="chapter-label">{{ report.year }} · {{ t('browser.report.voices') }}</div>
      <h2 v-if="scene === 'voices'" class="chapter-title">
        <i18n-t keypath="browser.report.exchangeStats.segments" scope="global" :plural="segments">
          <template #count>
            <strong>{{ format(segments) }}</strong>
          </template>
        </i18n-t>
        <br />
        {{ t('browser.report.exchangeStats.ends') }}
      </h2>
      <h2 v-else class="chapter-title">{{ t('browser.report.exchangeStats.interval') }}</h2>
    </header>

    <div v-if="scene === 'voices'" class="graphic edges">
      <div class="names">
        <b v-for="p in pair" :key="p.memberId" :title="p.name" class="truncate">{{ p.name }}</b>
      </div>
      <div v-for="edge in edges" :key="edge.key" class="edge">
        <div class="values">
          <b>{{ format(pair[0][edge.key]) }}</b>
          <span>
            {{ t(edge.key === 'starts' ? 'browser.report.exchangeStats.first' : 'browser.report.exchangeStats.last') }}
            <small v-if="edge.unknown">
              {{ t('browser.report.exchangeStats.unclear', { count: format(edge.unknown) }, edge.unknown) }}
            </small>
          </span>
          <b>{{ format(pair[1][edge.key]) }}</b>
        </div>
        <div class="portions" aria-hidden="true">
          <i v-for="p in pair" :key="p.memberId" :style="{ width: (100 * p[edge.key]) / segments + '%' }" />
        </div>
      </div>
    </div>
    <div v-else class="graphic gaps">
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
      {{
        t(scene === 'voices' ? 'browser.report.exchangeStats.edgeNote' : 'browser.report.exchangeStats.intervalNote')
      }}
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
strong,
.values b {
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
.names,
.values {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: 0.8em;
}
.names b,
.person b {
  font-size: 1.14em;
  font-weight: 700;
}
.names b::before,
.person b::before {
  content: '';
  display: inline-block;
  width: 0.62em;
  height: 0.62em;
  border-radius: 50%;
  margin-right: 0.46em;
  background: #4e43cb;
}
.names b:last-child::before,
.gap:last-child b::before {
  background: #eb542d;
}
.names b:last-child,
.values b:last-child {
  text-align: right;
}
.values {
  grid-template-columns: 1fr auto 1fr;
  margin: 4cqh 0 1.25cqh;
}
.values b {
  font-size: clamp(22px, 9.2 * var(--u), 46px);
}
.values b:last-child,
.gap:last-child strong {
  color: var(--other);
}
.values span {
  font-weight: 660;
  text-align: center;
}
.values small {
  display: block;
  font-size: 0.86em;
  color: var(--muted);
  font-weight: 500;
}
.portions {
  display: flex;
  justify-content: space-between;
  background: #4930581e;
  height: clamp(16px, 4.3cqh, 40px);
  border-radius: 2em 2em 4px 4px;
  overflow: hidden;
}
.portions i {
  background: #4e43cb;
  transform-origin: left;
  border-radius: 0 3px 3px 0;
}
.portions i:last-child {
  background: #ff643b;
  transform-origin: right;
  border-radius: 3px 0 0 3px;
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
  .values {
    margin-top: 2.2cqh;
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
  .edge:last-child i,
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
