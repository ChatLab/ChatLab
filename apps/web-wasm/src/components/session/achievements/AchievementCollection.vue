<script setup lang="ts">
import { computed, ref, shallowRef, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Achievement, AchievementResult } from '@openchatlab/core'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { getMessageTypeName } from '@/types/base'
import AchievementMedal from './AchievementMedal.vue'
import { catalog } from './catalog'
import type { WebRuntimeTaskResult } from '@openchatlab/web-runtime'
import { categorizeAwards, groupAwards } from './collection'

const props = defineProps<{
  sessionId: string
  year?: number
  annualData?: AchievementResult & { groups: Achievement[][] }
  compact?: boolean
}>()
const emit = defineEmits<{ ready: [] }>()
const { t, locale } = useI18n()
const filter = ref(-2)
const selected = shallowRef<Achievement[]>([])
const anchor = shallowRef<Achievement>()
const context = shallowRef<WebRuntimeTaskResult<'analysis.achievementContext'>>()
const contextFailed = ref(false)
const matchedSender = computed(() => context.value?.find((line) => line.id === anchor.value?.messageId)?.senderName)
function closeProof() {
  selected.value = []
  anchor.value = undefined
}
watch(anchor, async (award, _, cleanup) => {
  context.value = undefined
  contextFailed.value = false
  if (award?.messageId === undefined) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const rows = await useBrowserRuntimeRpc().request(
      'analysis.achievementContext',
      { sessionId: props.sessionId, messageId: award.messageId },
      { signal: controller.signal }
    )
    if (!controller.signal.aborted) context.value = rows
  } catch {
    if (!controller.signal.aborted) contextFailed.value = true
  }
})
const data = shallowRef<AchievementResult>()
const retry = ref(0)
const failed = ref(false)
const summary = computed(() => props.year !== undefined)
watch(
  [() => props.sessionId, () => props.year, retry],
  async ([sessionId, year], _, cleanup) => {
    const controller = new AbortController()
    cleanup(() => controller.abort())
    closeProof()
    data.value = undefined
    failed.value = false
    filter.value = -2
    try {
      const result =
        (!retry.value && props.annualData) ||
        (await useBrowserRuntimeRpc().request(
          'analysis.privateAchievements',
          { sessionId, year },
          { signal: controller.signal }
        ))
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
const awards = computed(() => {
  if (!retry.value && props.annualData) return props.annualData.groups
  const groups = groupAwards(
    (data.value?.awards ?? []).filter(
      (a) => filter.value === -2 || (filter.value === 2 ? !!a.year : a.person === filter.value)
    ),
    props.year
  )
  // A retry at the receipt must still fit next to the poster.
  return props.compact ? groups.slice(0, 2) : groups
})
const sections = computed(() => (summary.value ? [{ key: '', groups: awards.value }] : categorizeAwards(awards.value)))
const headings = ref<HTMLElement[]>([])
function jump(event: Event) {
  const select = event.target as HTMLSelectElement
  headings.value.find((h) => h.dataset.category === select.value)?.scrollIntoView({ block: 'start' })
  select.value = ''
}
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
  if (comparison(award)) return data.value?.members.map((name, i) => name + ' · ' + score(award, values[i])).join('　')
  switch (award.id) {
    case 'M155':
      return show('farewells', { n: x, minutes: y })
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
function description(a: Achievement) {
  const group = catalog[a.id][0]
  const explain = (key: string, value = a.value) =>
    t('browser.achievements.reasons.' + key, { n: value.toLocaleString(locale.value) }, value)
  if (group === 'G05') return a.value < 12 ? explain('months') : explain('years', a.value / 12)
  if (group === 'G07') return explain('hours', Math.floor(a.value / 3600))
  if (group === 'G15') return explain('reconnect', a.id === 'P005' ? 30 : 180)
  if (group === 'G31' || ['C103', 'C108', 'C110', 'P029', 'P035', 'M155', 'M156', 'M157', 'M158'].includes(a.id))
    return explain(a.id)
  return condition(a)
}
const owner = (a: Achievement) => labels.value[a.person + 2]
function recapReason(a: Achievement) {
  if (a.id === 'C103') return description(a)
  if (a.id === 'C015') return condition(a)
  const key = /^P(24[3-9]|25[0-2])$/.test(a.id) ? 'phrase' : a.id
  return t('browser.report.badges.' + key, { n: a.value.toLocaleString(locale.value) })
}
function caption(a: Achievement) {
  const series = catalog[a.id][simplified.value ? 7 : 6]
  const level = catalog[a.id][1]
  return [series && isChinese.value ? series : '', level && isChinese.value ? 'Lv. ' + level : '', owner(a)]
    .filter(Boolean)
    .join(' · ')
}
const date = (a: Achievement) => a.year || stamp(a.day)
function comparison(a: Achievement) {
  return a.detail && (a.id.startsWith('I') || ['M012', 'M014', 'Y005'].includes(a.id)) ? a.detail : undefined
}
function score(a: Achievement, value: number) {
  const n = value.toLocaleString(locale.value)
  return a.id === 'I004' ? t('browser.achievements.seconds', { n }) : n
}
</script>
<template>
  <div class="collection" :class="{ highlights: summary, compact }">
    <p v-if="failed" role="alert">
      {{ t('browser.achievements.failed') }}
      <UButton variant="soft" @click="retry++">{{ t('common.retry') }}</UButton>
    </p>
    <p v-else-if="!data" role="status">{{ t('browser.achievements.loading') }}</p>
    <p v-else-if="data.members.length !== 2">{{ t('browser.achievements.unavailable') }}</p>
    <template v-else>
      <p v-if="summary && !compact" class="kicker">{{ year }} · ChatLab</p>
      <div v-if="!compact" class="toolbar">
        <h2 v-if="summary">{{ t('browser.report.badges.title') }}</h2>
        <i18n-t v-else tag="h2" keypath="browser.achievements.count" scope="global">
          <template #n>
            <b>{{ awards.length }}</b>
          </template>
        </i18n-t>
        <label v-if="!summary && sections.length > 1" class="jump-label">
          <UIcon name="i-heroicons-squares-2x2" class="size-4" />
          {{ t('browser.achievements.jump') }}
          <UIcon name="i-heroicons-chevron-down" class="size-3" />
          <select class="jump" :aria-label="t('browser.achievements.jump')" @change="jump">
            <option value="" disabled selected>{{ t('browser.achievements.jump') }}</option>
            <option v-for="section in sections" :key="section.key" :value="section.key">
              {{ t('browser.achievements.categories.' + section.key) }} · {{ section.groups.length }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="data.incomplete" class="hint">
        {{ t(data.gaps ? 'browser.achievements.issue' : 'browser.achievements.partial') }}
        <UButton v-if="!data.gaps" variant="soft" @click="retry++">{{ t('common.retry') }}</UButton>
      </p>
      <div v-if="!summary" class="filters">
        <button v-for="(label, i) in labels" :key="i" :aria-pressed="filter === i - 2" @click="filter = i - 2">
          {{ label }}
        </button>
      </div>
      <p v-if="!awards.length && !compact" class="hint">{{ t('browser.achievements.empty') }}</p>
      <template v-for="section in sections" :key="section.key">
        <h3 v-if="section.key" ref="headings" :data-category="section.key">
          {{ t('browser.achievements.categories.' + section.key) }}
          <small>{{ section.groups.length }}</small>
        </h3>
        <div class="cards">
          <button
            v-for="items in section.groups"
            :key="catalog[items[0].id][0]"
            type="button"
            class="award row"
            :title="t('browser.achievements.viewProof')"
            @click="selected = items"
          >
            <AchievementMedal :id="items[0].id" />
            <div class="award-label">
              <div class="name">
                <strong>{{ title(items[0]) }}</strong>
                <span v-if="!summary && isChinese && catalog[items[0].id][1]" class="level">
                  Lv. {{ catalog[items[0].id][1] }}
                </span>
                <small v-if="!summary" class="recipient truncate">{{ owner(items[0]) }}</small>
              </div>
              <template v-if="summary">
                <div v-for="item in items" :key="item.person" class="meta fact">
                  <span v-if="item.person >= 0" class="truncate" :title="owner(item)">{{ owner(item) }}</span>
                  {{ recapReason(item) }}
                </div>
              </template>
              <div v-else class="meta reason">{{ description(items[0]) }}</div>
            </div>
            <UIcon v-if="summary" class="shrink-0" name="i-heroicons-chevron-right" />
          </button>
        </div>
      </template>
      <p v-if="summary && !compact" class="hint">{{ t('browser.achievements.hint') }}</p>
      <UModal
        :open="!!selected.length"
        :title="t('browser.achievements.proof')"
        :ui="{
          body: 'p-0 sm:p-0 overflow-y-auto min-h-0',
          header: 'min-h-12 px-5 py-3 sm:py-3',
          overlay: ['z-50', summary && 'light'],
          content: [
            'z-50 max-w-md max-h-[85dvh] rounded-3xl overflow-hidden',
            summary && 'light scheme-only-light text-default',
          ],
        }"
        @update:open="!$event && closeProof()"
      >
        <template #body>
          <div v-for="a in selected" :key="[a.id, a.person, a.year].join('-')" class="record">
            <div class="record-head">
              <AchievementMedal :id="a.id" />
              <div>
                <strong>{{ title(a) }}</strong>
                <div class="meta">{{ caption(a) }} · {{ date(a) }}</div>
              </div>
            </div>
            <p v-if="a.year">{{ t('browser.achievements.earnedOn') }} · {{ stamp(a.day) }}</p>
            <p v-if="a.occurrences" class="total">
              {{ t('browser.achievements.occurrences', { n: a.occurrences.toLocaleString(locale) }) }}
            </p>
            <p>{{ condition(a) }}</p>
            <p v-if="a.initial !== undefined && catalog[a.id][1]">
              {{
                t('browser.achievements.initial', {
                  n: a.initial.toLocaleString(locale),
                  best: a.value.toLocaleString(locale),
                })
              }}
            </p>
            <div v-if="comparison(a)" class="scores">
              <div v-for="(value, i) in comparison(a)" :key="i" :class="{ winner: a.person === i }">
                <div class="flex items-center gap-2">
                  <span class="truncate">{{ data.members[i] }}</span>
                  <b class="ml-auto">{{ score(a, value) }}</b>
                </div>
                <div class="track">
                  <div :style="{ width: (100 * value) / Math.max(...(a.detail ?? []), 1) + '%' }" />
                </div>
              </div>
            </div>
            <p v-else-if="a.detail && evidence(a) !== condition(a)">{{ evidence(a) }}</p>
            <details v-if="!isChinese">
              <summary>{{ t('browser.achievements.originalRule') }}</summary>
              <p lang="zh-Hant">{{ catalog[a.id][4] }}</p>
            </details>
            <p v-else-if="catalog[a.id][1] && condition(a) !== catalog[a.id][simplified ? 5 : 4]">
              {{ catalog[a.id][simplified ? 5 : 4] }}
            </p>
            <UButton
              v-if="a.messageId !== undefined"
              class="mt-4"
              block
              variant="soft"
              size="sm"
              icon="i-heroicons-chat-bubble-left-right"
              :aria-expanded="anchor === a"
              @click="anchor = anchor === a ? undefined : a"
            >
              {{ t(anchor === a ? 'browser.achievements.hideConversation' : 'browser.achievements.conversation') }}
            </UButton>
            <div v-if="anchor === a" class="transcript" aria-live="polite">
              <p v-if="contextFailed">{{ t('browser.achievements.contextFailed') }}</p>
              <p v-else-if="!context">{{ t('browser.achievements.loading') }}</p>
              <p v-else-if="!context.length">{{ t('browser.achievements.unavailableMessage') }}</p>
              <div
                v-for="line in context"
                :key="line.id"
                class="excerpt"
                :class="{ matched: line.id === a.messageId, right: line.senderName === matchedSender }"
              >
                <small>{{ line.senderName }} · {{ new Date(line.timestamp * 1000).toLocaleString(locale) }}</small>
                <strong v-if="line.id === a.messageId" class="block">{{ t('browser.achievements.match') }}</strong>
                <div class="message whitespace-pre-wrap">{{ line.content || getMessageTypeName(line.type, t) }}</div>
              </div>
            </div>
          </div>
        </template>
      </UModal>
    </template>
  </div>
</template>
<style scoped>
.collection,
.record {
  --paper: light-dark(#fff, #242430);
  --muted: light-dark(#737286, #bdbacf);
  --accent: light-dark(#d42169, #ff99bd);
  --tint: light-dark(#fff0f6, #44253b);
}
.collection {
  max-width: 1120px;
  margin: auto;
  padding: 1rem 5% 3rem;
}
.toolbar,
.filters,
h3,
.record-head,
.jump-label {
  display: flex;
  align-items: center;
}
.toolbar {
  justify-content: space-between;
  gap: 0.6rem;
}
h2 {
  font-size: 1.22rem;
  font-weight: 750;
  letter-spacing: -0.025em;
}
h2 b {
  color: var(--accent);
  font-size: 1.65rem;
  font-variant-numeric: tabular-nums;
}
.jump-label {
  position: relative;
  flex: none;
  gap: 0.3rem;
  font-size: 0.8rem;
  color: var(--muted);
  padding: 0.55rem 0;
}
.jump {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}
.jump-label:focus-within {
  outline: 2px solid var(--accent);
  border-radius: 8px;
}
.filters {
  width: 100%;
  overflow: auto;
  gap: 0.3rem;
  margin: 0.8rem 0;
  padding: 4px;
  background: light-dark(#ededf3, #303042);
  border-radius: 14px;
  scrollbar-width: none;
  max-width: 100%;
}
.filters button {
  white-space: nowrap;
  max-width: 10rem;
  flex: 1 0 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  border-radius: 10px;
  padding: 0.44rem 0.8rem;
  font-size: 0.82rem;
}
.filters button[aria-pressed='true'] {
  background: var(--paper);
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 4px #201e4314;
}
h3 {
  gap: 0.5rem;
  scroll-margin-top: 1rem;
  font-size: 1rem;
  font-weight: 700;
  margin: 1.2rem 0 0.65rem;
}
h3 small {
  background: light-dark(#ececf3, #353548);
  padding: 0.04rem 0.45rem;
  border-radius: 20px;
  font-weight: 550;
  font-size: 0.74rem;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
  gap: 0.85rem;
}
.award {
  display: flex;
  align-items: center;
  min-width: 0;
  background: var(--paper);
  border: 1px solid light-dark(#edecf3, #ffffff12);
  border-radius: 17px;
  box-shadow: 0 3px 10px #30143604;
  cursor: pointer;
}
.collection:not(.highlights) .award {
  --medal-size: 54px;
  padding: 1.2rem 1rem;
  gap: 1rem;
  text-align: left;
  font-size: 1rem;
}
.name {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.recipient {
  margin-left: auto;
  max-width: 35%;
  flex: none;
}
.level {
  font-size: 0.68rem;
  line-height: 1.6;
  font-weight: 650;
  padding: 0 0.38rem;
  border-radius: 6px;
  background: var(--tint);
  color: var(--accent);
  white-space: nowrap;
}
.award:active {
  background: var(--tint);
}
@media (hover: hover) {
  .award:hover {
    border-color: var(--accent);
  }
}
.award-label {
  flex: 1;
  min-width: 0;
  max-width: 100%;
}
.award strong {
  display: block;
  font-weight: 650;
  overflow-wrap: anywhere;
  line-height: 1.35;
}
.meta,
small,
.hint {
  font-size: 0.77rem;
  color: var(--muted);
  font-weight: 400;
}
.meta {
  margin-top: 0.2rem;
  overflow-wrap: anywhere;
}
.reason {
  margin-top: 0.38rem;
  font-size: 0.875rem;
  line-height: 1.6;
  color: light-dark(#605f78, #c9c7d8);
  text-wrap: pretty;
}
.record {
  padding: 1.2rem;
  overflow-wrap: anywhere;
  font-size: 0.9rem;
}
.record + .record {
  border-top: 1px solid #8883;
}
.record-head {
  gap: 1rem;
  margin-bottom: 0.85rem;
}
.record-head strong {
  font-size: 1.22rem;
  font-weight: 700;
}
.record p {
  margin-top: 0.42rem;
  line-height: 1.65;
}
.record p.total {
  font-weight: 650;
  color: var(--accent);
}
.scores {
  margin-top: 1rem;
  padding: 1rem;
  background: light-dark(#f6f6fa, #30303c);
  border-radius: 16px;
  font-size: 0.85rem;
}
.scores > div + div {
  margin-top: 0.8rem;
}
.winner b {
  color: var(--accent);
}
.track {
  margin-top: 0.35rem;
  background: #8882;
  border-radius: 1rem;
  overflow: hidden;
}
.track div {
  height: 7px;
  background: #9681ea;
  border-radius: inherit;
}
.winner .track div {
  background: linear-gradient(90deg, #ff78a9, #f11e72);
}
.transcript {
  margin-top: 0.8rem;
  background: light-dark(#f6f6fa, #1c1c27);
  border-radius: 16px;
  padding: 0.85rem;
  font-size: 0.85rem;
}
.excerpt + .excerpt {
  margin-top: 0.7rem;
}
.message {
  margin-top: 0.18rem;
  padding: 0.38rem 0.68rem;
  background: var(--paper);
  width: fit-content;
  max-width: 100%;
  border-radius: 3px 12px 12px 12px;
}
.right {
  text-align: right;
}
.right .message {
  margin-left: auto;
  border-radius: 12px 3px 12px 12px;
  text-align: left;
}
.matched .message {
  background: #d92169;
  color: white;
  font-weight: 600;
}
.matched strong {
  color: var(--accent);
  font-size: 0.76rem;
}
.highlights {
  width: min(100%, 440px);
  padding: 0;
  margin: 0 auto;
  --medal-size: clamp(32px, 5cqh, 44px);
}
.highlights h2 {
  width: 100%;
  font-size: clamp(21px, 4cqh, 32px);
  margin-bottom: 2cqh;
}
.highlights .row {
  padding: clamp(6px, 1.2cqh, 14px);
  font-size: clamp(14px, 2.2cqh, 17px);
  gap: 0.7rem;
  text-align: left;
}
.fact {
  font-size: var(--note);
  line-height: 1.4;
  text-wrap: pretty;
}
.fact span {
  display: inline-block;
  max-width: 6em;
  font-weight: 650;
  vertical-align: bottom;
}
.highlights.compact {
  --medal-size: 30px;
  --muted: #514552;
  --paper: transparent;
  flex: none;
  width: min(100%, max(280px, 94 * var(--u)));
  margin: 1.4cqh 0 0;
}
.compact .cards {
  gap: 0;
}
.compact .award {
  padding: 0.45em 0.6em;
  border: 0;
  box-shadow: none;
  border-radius: 0;
  font-size: var(--note);
}
.compact .award + .award {
  border-top: 1px dashed #513e6436;
}
.compact .fact {
  margin-top: 0;
}
.compact .award:hover {
  background: #ffffff4a;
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
@media (max-width: 360px) {
  .collection:not(.highlights) .award {
    --medal-size: 44px;
    padding: 1rem 0.8rem;
    gap: 0.75rem;
  }
}
@media (min-width: 768px) {
  .collection:not(.highlights) .award {
    --medal-size: 62px;
    padding: 1.4rem;
    gap: 1.15rem;
  }
  .cards {
    gap: 1rem;
  }
}
</style>
