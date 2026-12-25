<script setup lang="ts">
import { computed, ref, shallowRef, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Achievement, AchievementResult } from '@openchatlab/core'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { getMessageTypeName } from '@/types/base'
import { catalog } from './catalog'
import { groupAwards } from './collection'

const props = defineProps<{ sessionId: string; year?: number }>()
const emit = defineEmits<{ ready: [] }>()
const { t, locale } = useI18n()
const filter = ref(-2)
const limit = ref(30)
function select(value: number) {
  filter.value = value
  limit.value = 30
}
const data = shallowRef<AchievementResult>()
const retry = ref(0)
const failed = ref(false)
const summary = computed(() => props.year !== undefined)
watch(
  [() => props.sessionId, () => props.year, retry],
  async ([sessionId, year], _, cleanup) => {
    const controller = new AbortController()
    cleanup(() => controller.abort())
    data.value = undefined
    failed.value = false
    filter.value = -2
    try {
      const result = await useBrowserRuntimeRpc().request(
        'analysis.privateAchievements',
        { sessionId, year },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      data.value = result
      await nextTick()
      if (!controller.signal.aborted && result.members.length === 2 && (!result.incomplete || result.gaps))
        emit('ready')
    } catch {
      if (!controller.signal.aborted) failed.value = true
    }
  },
  { immediate: true }
)
const labels = computed(() => [
  t('browser.achievements.all'),
  t('browser.achievements.shared'),
  ...(data.value?.members ?? []),
  t('browser.achievements.yearly'),
])
const awards = computed(() =>
  groupAwards(
    (data.value?.awards ?? []).filter(
      (a) => filter.value === -2 || (filter.value === 2 ? !!a.year : a.person === filter.value)
    ),
    props.year
  )
)
const simplified = computed(() => locale.value === 'zh-CN')
const isChinese = computed(() => locale.value.startsWith('zh'))
function title(a: Achievement) {
  const item = catalog[a.id]
  if (isChinese.value) return item[simplified.value ? 3 : 2]
  const name = t('browser.achievements.names.' + (item[1] ? item[0] : a.id))
  return item[1] ? name + ' · Lv. ' + item[1] : name
}
const stamp = (day: number) => new Date(day * 86400000).toISOString().slice(0, 10)
function evidence(award: Achievement) {
  const values = award.detail
  if (!values) return ''
  const [x, y, z] = values
  const [a, b] = values.map((v) => v.toLocaleString(locale.value))
  const show = (key: string, params: Record<string, string | number>) => t('browser.achievements.' + key, params)
  switch (award.id) {
    case 'X097':
    case 'X098':
      return show('sequence', { sequence: values.join(' → ') })
    case 'X099':
      return show('mean', { a, b })
    case 'X100':
      return show('onlyDay', {
        n: award.value,
        day: t('common.weekday.' + ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'][x - 1]),
      })
    case 'C020':
      return show('milestone', { name: labels.value[x + 2], kind: getMessageTypeName(y, t) })
    case 'H069':
    case 'C128':
    case 'C135':
      return show('story', { day: stamp(x) })
    case 'H062':
      return show('start', { a, b: Math.floor(y / 60) })
    case 'M086':
      return show('wordDates', { a: stamp(x), b: stamp(y), c: stamp(z) })
    case 'M101':
      return show('answer', { a, b })
    case 'M085':
      return show('repeat', { a, b })
    case 'M095':
      return values.join(' · ')
  }
  const series = catalog[award.id][0]
  if (series === 'G04') return show('split', { a, b })
  if (series === 'G25') return show('firstNight', { day: stamp(x) })
  return ''
}
function condition(a: Achievement) {
  if (a.id.startsWith('X') && a.detail) return evidence(a)
  const id = catalog[a.id][0]
  if (a.missing) return t('browser.achievements.missing', { slot: a.missing })
  const key = (
    {
      G01: 'streak',
      G02: 'days',
      G03: 'messages',
      G04: 'characters',
      G06: 'busiest',
      G08: 'weeks',
      G09: 'segments',
      G11: 'minutes',
      G12: 'laughs',
      G13: 'starts',
      G14: 'ice',
      G17: 'run',
      G18: 'letter',
      G25: 'nights',
      G22: 'swaps',
      C143: 'collectionDays',
      M086: 'word',
      M110: 'later',
      C145: 'steady',
      H091: 'xd',
    } as Record<string, string>
  )[id]
  if (key) return t('browser.achievements.' + key, { n: a.value.toLocaleString(locale.value) })
  if (!isChinese.value)
    return (
      (a.detail && evidence(a)) ||
      t(a.year ? 'browser.achievements.annualEarned' : 'browser.achievements.earned', { day: date(a) })
    )
  return catalog[a.id][simplified.value ? 5 : 4]
}
const owner = (a: Achievement) => labels.value[a.person + 2]
function caption(a: Achievement) {
  const series = catalog[a.id][simplified.value ? 7 : 6]
  const level = catalog[a.id][1]
  return [series && isChinese.value ? series : '', level && isChinese.value ? 'Lv. ' + level : '', owner(a)]
    .filter(Boolean)
    .join(' · ')
}
const date = (a: Achievement) => a.year || stamp(a.day)
const icon = (id: string) =>
  ({
    C: 'i-heroicons-calendar-days',
    P: 'i-heroicons-chat-bubble-oval-left-ellipsis',
    H: 'i-heroicons-sparkles',
    I: 'i-heroicons-trophy',
    Y: 'i-heroicons-star',
    M: 'i-heroicons-heart',
    X: 'i-heroicons-variable',
  })[id[0]]
</script>
<template>
  <div class="collection" :class="{ highlights: summary }">
    <p v-if="failed" role="alert">
      {{ t('browser.achievements.failed') }}
      <UButton variant="soft" @click="retry++">{{ t('common.retry') }}</UButton>
    </p>
    <p v-else-if="!data" role="status">{{ t('browser.achievements.loading') }}</p>
    <p v-else-if="data.members.length !== 2">{{ t('browser.achievements.unavailable') }}</p>
    <template v-else>
      <p v-if="summary" class="kicker">{{ year }} · ChatLab</p>
      <h2>
        {{ summary ? t('browser.achievements.highlights') : t('browser.achievements.count', { n: awards.length }) }}
      </h2>
      <p v-if="data.incomplete" class="hint">
        {{ t(data.gaps ? 'browser.achievements.issue' : 'browser.achievements.partial') }}
        <UButton v-if="!data.gaps" variant="soft" @click="retry++">{{ t('common.retry') }}</UButton>
      </p>
      <div v-if="!summary" class="filters">
        <button v-for="(label, i) in labels" :key="i" :aria-pressed="filter === i - 2" @click="select(i - 2)">
          {{ label }}
        </button>
      </div>
      <p v-if="!awards.length" class="hint">{{ t('browser.achievements.empty') }}</p>
      <div class="cards">
        <component
          :is="summary ? 'div' : 'details'"
          v-for="items in awards.slice(0, limit)"
          :key="catalog[items[0].id][0]"
          class="award"
        >
          <component :is="summary ? 'div' : 'summary'" class="row">
            <span class="medal" :class="{ personal: items[0].person >= 0 }">
              <UIcon :name="icon(items[0].id)" class="size-5" />
            </span>
            <div class="min-w-0 flex-1">
              <strong>{{ title(items[0]) }}</strong>
              <div class="meta" :class="summary ? 'line-clamp-2' : 'truncate'">
                {{ summary ? condition(items[0]) : caption(items[0]) }}
              </div>
            </div>
            <small :class="{ 'max-w-20 truncate': summary }">{{ summary ? owner(items[0]) : date(items[0]) }}</small>
            <UIcon v-if="!summary" name="i-heroicons-chevron-down" class="size-4 shrink-0" />
          </component>
          <template v-if="!summary">
            <div v-for="a in items" :key="[a.id, a.person, a.year].join('-')" class="record">
              <b>{{ title(a) }}</b>
              · {{ owner(a) }} · {{ date(a) }}
              <p>{{ condition(a) }}</p>
              <p v-if="a.initial !== undefined && catalog[a.id][1]">
                {{
                  t('browser.achievements.initial', {
                    n: a.initial.toLocaleString(locale),
                    best: a.value.toLocaleString(locale),
                  })
                }}
              </p>
              <p v-if="a.detail && evidence(a) !== condition(a)">{{ evidence(a) }}</p>
              <details v-if="!isChinese">
                <summary>{{ t('browser.achievements.originalRule') }}</summary>
                <p lang="zh-Hant">{{ catalog[a.id][4] }}</p>
              </details>
              <p v-else-if="catalog[a.id][1] && condition(a) !== catalog[a.id][simplified ? 5 : 4]">
                {{ catalog[a.id][simplified ? 5 : 4] }}
              </p>
            </div>
          </template>
        </component>
      </div>
      <p v-if="summary" class="hint">{{ t('browser.achievements.hint') }}</p>
      <UButton v-else-if="awards.length > limit" class="mt-5" variant="soft" @click="limit += 30">
        {{ t('browser.achievements.more') }}
      </UButton>
    </template>
  </div>
</template>
<style scoped>
.collection {
  margin: auto;
  max-width: 1080px;
  padding: 1rem 5% 3rem;
  --paper: light-dark(#fff, #25252f);
  --muted: light-dark(#66667d, #cdcbd9);
  --accent: light-dark(#bf265f, #ff9cbc);
}
h2 {
  font-size: 1.4rem;
  font-weight: 750;
  letter-spacing: -0.025em;
}
.filters {
  display: flex;
  overflow: auto;
  gap: 0.45rem;
  margin: 1rem 0;
  scrollbar-width: none;
}
.filters button {
  white-space: nowrap;
  max-width: 12rem;
  flex: none;
  overflow: hidden;
  text-overflow: ellipsis;
  border-radius: 2rem;
  padding: 0.45rem 0.9rem;
  font-size: 0.875rem;
  background: light-dark(#f4f4f8, #32323e);
}
.filters button[aria-pressed='true'] {
  background: var(--accent);
  color: light-dark(white, #271322);
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
  gap: 0.65rem;
  align-items: start;
}
.award {
  background: var(--paper);
  border: 1px solid light-dark(#ededf5, #ffffff14);
  border-radius: 1rem;
  text-align: left;
  box-shadow: 0 4px 14px #32144306;
  min-width: 0;
}
.row {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.8rem;
  list-style: none;
}
summary {
  cursor: pointer;
}
summary::-webkit-details-marker {
  display: none;
}
.medal {
  width: 2.35rem;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  background: #ffe1ed;
  color: #b7215a;
  border-radius: 50%;
  flex: none;
}
.personal {
  background: #ede7ff;
  color: #734ac6;
}
.meta,
small,
.hint {
  font-size: 0.77rem;
  color: var(--muted);
}
.record {
  border-top: 1px solid #8882;
  padding: 0.75rem 1rem;
  font-size: 0.82rem;
  overflow-wrap: anywhere;
}
.record p {
  margin-top: 0.25rem;
  color: var(--muted);
}
.highlights {
  width: min(100%, 440px);
  padding: 0;
  margin: 0 auto;
}
.highlights h2 {
  font-size: clamp(21px, 4cqh, 32px);
  margin-bottom: 2cqh;
}
.highlights .row {
  padding: clamp(6px, 1.2cqh, 14px);
  font-size: clamp(14px, 2.2cqh, 17px);
}
.highlights .cards {
  gap: 1cqh;
  grid-template-columns: 100%;
}
.highlights .hint {
  margin-top: 1.8cqh;
}
.kicker {
  font-size: 13px;
  letter-spacing: 0.1em;
  color: var(--accent);
  font-weight: 700;
}
</style>
