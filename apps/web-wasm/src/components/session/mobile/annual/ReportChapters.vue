<script setup lang="ts">
import { computed, ref, defineAsyncComponent } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import Excerpt from './Excerpt.vue'
import WordMonths from './WordMonths.vue'
import type { AnnualReport } from '../useAnnualReport'

const EChartWordcloud = defineAsyncComponent(() => import('@/components/charts/EChartWordcloud.vue'))
const AchievementMedal = defineAsyncComponent(() => import('../../achievements/AchievementMedal.vue'))
const emit = defineEmits<{ showTalk: [] }>()
const chosenWord = defineModel<string>('chosenWord', { required: true })
const props = defineProps<{
  scene: string
  report: AnnualReport
  sessionId: string
  name: string
  isPrivate: boolean
  compareOpenings: boolean
  calendarAward: boolean
  rightSpeakerId?: string
}>()
const { report } = props
const { t } = useI18n()
const format = (value: number) => value.toLocaleString(report.language)
const messages = (n: number) => t('browser.sessions.messages', { count: format(n) }, n)
const month = (n: number) => new Date(report.year, n).toLocaleDateString(report.language, { month: 'short' })
const hour = (n: number) => String(n % 24).padStart(2, '0') + ':00'
const selected = ref(-1)
const cloud = { words: report.words }
const shortList = report.words.length <= 5
const first = dayjs(report.first)
const { highlight } = report
const start = dayjs(highlight?.start)
const end = dayjs(highlight?.end)
const stamp = (d: dayjs.Dayjs) => d.toDate().toLocaleDateString(report.language, { month: 'short', day: 'numeric' })
function marked(m: number, d: number) {
  return (
    !!highlight &&
    (m > start.month() || (m === start.month() && d >= start.date())) &&
    (m < end.month() || (m === end.month() && d <= end.date()))
  )
}
const calendarNote = computed(() => {
  if (selected.value >= 0) return month(selected.value) + ' · ' + messages(report.months[selected.value].count)
  if (!props.isPrivate) return t('browser.report.streak', { days: report.longest }, report.longest)
  if (!highlight) return ''
  if (highlight.kind === 'month')
    return t('browser.report.highlights.fullMonth', { month: month(start.month()), days: end.date() })
  const dates = stamp(start) + ' – ' + stamp(end)
  if (highlight.kind === 'steady') {
    const { min, max } = highlight
    const range = min === max ? format(min) : format(min) + '–' + format(max)
    return t('browser.report.highlights.steady', { dates, range })
  }
  return t('browser.report.highlights.run', { dates, days: report.longest })
})
const peakStats = [
  report.peakDay.characterCount &&
    t(
      'browser.report.seasonCharacters',
      { count: format(report.peakDay.characterCount) },
      report.peakDay.characterCount
    ),
  report.peakDay.imageCount &&
    t('browser.report.seasonPictures', { count: format(report.peakDay.imageCount) }, report.peakDay.imageCount),
]
  .filter(Boolean)
  .join(' · ')
const hourGroups = [
  { hours: report.hours, peak: report.peakHour, total: report.total },
  ...(report.comparedHours ?? []),
]
const hourLabels = [
  'browser.report.exchangeStats.year',
  'browser.report.exchangeStats.monFri',
  'browser.report.weekends',
]
const scope = ref(0)
const clock = computed(() => hourGroups[scope.value])
const slot = computed(() => clock.value.hours[selected.value] ?? clock.value.peak)
const tiedHours = report.hours.filter((h) => h.messageCount === report.peakHour.messageCount).length > 1
const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
function changeScope(index: number) {
  scope.value = index
  selected.value = -1
}
const { dictionary } = report
const word = computed(() =>
  props.scene === 'wordTrail'
    ? report.trail!.term
    : (report.words.find((w) => w.word === chosenWord.value) ?? dictionary ?? report.words[0])
)
const shared = computed(() => dictionary?.word === word.value.word)
function returnToShared(event: MouseEvent) {
  // The button goes away on selection. Keep arrow-key navigation in the report.
  const button = event.currentTarget as HTMLElement
  button.closest('section')?.focus({ preventScroll: true })
  chosenWord.value = ''
}
const date = dayjs(report.peakDay.date)
const peakDate = date.toDate().toLocaleDateString(report.language, { month: 'long', day: 'numeric' })
const talkRange = computed(() => {
  if (!report.conversation) return ''
  const { startTs, endTs } = report.conversation
  const from = dayjs.unix(startTs),
    to = dayjs.unix(endTs)
  const label = (d: dayjs.Dayjs) => (d.isSame(date, 'day') ? '' : stamp(d) + ' ') + d.format('HH:mm')
  return label(from) + ' – ' + label(to)
})
const leadingShare = computed(() => Math.round((report.speakers[0].messageCount / report.peakDay.messageCount) * 100))
</script>
<template>
  <div class="chapter" :data-page="scene">
    <template v-if="scene === 'overview'">
      <div class="chapter-label">{{ report.year }} · {{ t('browser.report.calendar') }}</div>
      <h2 class="chapter-title">
        {{ t(report.memberCount === 1 ? 'browser.report.singleDays' : 'browser.report.overview') }}
        <i18n-t keypath="browser.report.days" scope="global" :plural="report.activeDays">
          <template #days>
            <strong>{{ format(report.activeDays) }}</strong>
          </template>
        </i18n-t>
      </h2>
      <p class="line-clamp-2 intro">
        {{
          report.memberCount === 1
            ? messages(report.total)
            : isPrivate
              ? t('browser.report.privateIntro', { name, count: format(report.total) })
              : t('browser.report.groupIntro', { members: format(report.memberCount), count: format(report.total) })
        }}
      </p>
      <div class="atlas">
        <button
          v-for="m in report.months"
          :key="m.month"
          :style="{ '--month': m.month }"
          type="button"
          :class="{ picked: selected === m.month }"
          :aria-label="month(m.month) + ' · ' + messages(m.count)"
          :aria-description="
            calendarAward && start.month() === m.month ? t('browser.achievements.reasons.C103') : undefined
          "
          :aria-pressed="selected === m.month"
          @click="selected = selected === m.month ? -1 : m.month"
        >
          <b>
            {{ month(m.month) }}
            <AchievementMedal
              v-if="calendarAward && start.month() === m.month"
              id="C103"
              :title="t('browser.achievements.reasons.C103')"
            />
          </b>
          <span aria-hidden="true">
            <i
              v-for="(n, i) in m.daily"
              :key="i"
              :data-lit="n ? true : undefined"
              :class="{ origin: m.month === first.month() && i + 1 === first.date(), marked: marked(m.month, i + 1) }"
              :style="{
                '--strength': n ? 0.5 + 0.5 * Math.sqrt(n / report.peakDay.messageCount) : 0.13,
                gridColumnStart: i ? undefined : ((new Date(report.year, m.month, 1).getDay() + 6) % 7) + 1,
              }"
            />
          </span>
        </button>
      </div>
      <p class="chapter-detail" aria-live="polite">
        <b v-if="calendarNote">{{ calendarNote }}</b>
        {{ t('browser.report.oneDot') }}
      </p>
    </template>
    <template v-else-if="scene === 'rhythm'">
      <div class="chapter-label">{{ report.year }} · 24 H</div>
      <h2 class="chapter-title">
        {{
          t(
            slot === clock.peak && !(isPrivate && !scope && tiedHours)
              ? 'browser.report.meeting'
              : 'browser.report.hourly'
          )
        }}
      </h2>

      <div class="clock">
        <b>{{ hour(slot.hour) }}</b>
        <span>{{ Math.round((slot.messageCount / clock.total) * 100) }}%</span>
      </div>
      <div v-if="report.comparedHours" class="scopes">
        <button
          v-for="(group, i) in hourGroups"
          :key="i"
          type="button"
          :aria-pressed="scope === i"
          @click="changeScope(i)"
        >
          {{ t(hourLabels[i]) }}
          <b>{{ hour(group.peak.hour) }}</b>
        </button>
      </div>
      <div class="dial">
        <button
          v-for="h in clock.hours"
          :key="h.hour"
          type="button"
          :aria-pressed="slot.hour === h.hour"
          :aria-label="hour(h.hour) + ' · ' + messages(h.messageCount)"
          :style="{ '--level': h.messageCount / clock.peak.messageCount, '--hour': h.hour }"
          @click="selected = h.hour"
        >
          <i />
          <small v-if="h.hour % 4 === 0">{{ hour(h.hour).slice(0, 2) }}</small>
        </button>
      </div>
      <p class="chapter-detail" aria-live="polite">
        {{
          t(
            'browser.report.hourCount',
            { start: hour(slot.hour), end: hour(slot.hour + 1), count: format(slot.messageCount) },
            slot.messageCount
          )
        }}
      </p>
      <small v-if="report.peakWeekday">
        {{
          t(
            'browser.report.exchangeStats.weekday',
            {
              day: t('common.weekday.' + weekdays[report.peakWeekday.weekday - 1]),
              count: format(report.peakWeekday.messageCount),
            },
            report.peakWeekday.messageCount
          )
        }}
      </small>
      <small>{{ t('browser.report.dialHint') }}</small>
    </template>
    <template v-else-if="scene === 'voices'">
      <div class="chapter-label">{{ report.year }} · {{ t('browser.report.voices') }}</div>
      <h2 class="chapter-title">{{ t(compareOpenings ? 'browser.report.opener' : 'browser.report.talkers') }}</h2>
      <div v-if="compareOpenings" class="duet">
        <div
          v-for="voice in report.voices"
          :key="voice.memberId"
          :class="{ mine: voice.platformId === rightSpeakerId }"
        >
          <div class="share-line" aria-hidden="true">
            <i :style="{ height: (voice.openings / report.activeDays) * 100 + '%' }" />
          </div>
          <span class="truncate">{{ voice.name }}</span>
          <i18n-t keypath="browser.report.days" scope="global" :plural="voice.openings">
            <template #days>
              <b>{{ voice.openings }}</b>
            </template>
          </i18n-t>
          <small>{{ messages(voice.messageCount) }}</small>
        </div>
      </div>
      <div v-else class="ladder">
        <div v-for="(v, i) in report.voices.slice(0, 5)" :key="v.memberId" :style="{ '--rank': i }">
          <b>0{{ report.voices.findIndex((item) => item.messageCount === v.messageCount) + 1 }}</b>
          <span class="truncate">{{ v.name }}</span>
          {{ messages(v.messageCount) }}
          <i :style="{ width: (v.messageCount / report.voices[0].messageCount) * 100 + '%' }" />
        </div>
      </div>
      <p class="chapter-detail">
        {{
          compareOpenings
            ? t('browser.report.openerRule')
            : t('browser.report.participants', { count: format(report.memberCount) }, report.memberCount)
        }}
      </p>
    </template>
    <template v-else-if="scene === 'words' || scene === 'wordTrail'">
      <div class="chapter-label">
        {{ report.year }} ·
        <template v-if="scene === 'wordTrail'">{{ t('browser.report.vocabulary.trail') }}</template>
        <template v-else-if="dictionary">{{ t('browser.report.vocabulary.title') }}</template>
        <template v-else>{{ t(shortList ? 'browser.report.words' : 'browser.report.wordCloud') }}</template>
      </div>
      <h2 class="chapter-title keyword" aria-live="polite">
        <strong :key="word.word" :title="word.word" class="truncate" :class="{ long: word.word.length > 8 }">
          {{ word.word }}
        </strong>
        {{ t('browser.report.frequency', { count: format(word.count) }, word.count) }}
      </h2>
      <div v-if="scene === 'words' && dictionary" class="shared">
        <template v-if="shared">
          <div class="duo">
            <div v-for="(p, i) in report.pair" :key="p.memberId">
              <b class="truncate" :title="p.name">{{ p.name }}</b>
              {{
                t('browser.report.highlights.mentions', { count: format(dictionary.counts[i]) }, dictionary.counts[i])
              }}
            </div>
          </div>
          <p>
            {{
              t(
                dictionary.sizes[0] === dictionary.sizes[1]
                  ? 'browser.report.vocabulary.equal'
                  : 'browser.report.vocabulary.overlap',
                { left: dictionary.sizes[0], right: dictionary.sizes[1], count: dictionary.overlap },
                dictionary.overlap
              )
            }}
          </p>
        </template>
        <button v-else type="button" @click="returnToShared">
          <UIcon name="i-lucide-undo-2" class="shrink-0" />
          <span class="truncate">{{ t('browser.report.vocabulary.back', { word: dictionary.word }) }}</span>
        </button>
      </div>
      <div v-if="scene === 'words' && !shortList" class="cloud">
        <EChartWordcloud
          :data="cloud"
          height="100%"
          shape="rectangle"
          color-scheme="cool"
          :size-scale="report.words.length >= 18 ? 1.13 : 0.94"
          @word-click="chosenWord = $event"
        />
      </div>
      <WordMonths
        v-if="word.months.length"
        :key="word.word"
        :report="report"
        :term="word"
        :expanded="scene === 'wordTrail'"
        :short-list="shortList"
      />
      <div v-if="scene === 'words'" class="tracks" :class="{ list: shortList }">
        <button
          v-for="w in report.words.slice(0, 5)"
          :key="w.word"
          type="button"
          :aria-pressed="w.word === word.word"
          @click="chosenWord = w.word"
        >
          <small>0{{ report.words.findIndex((item) => item.count === w.count) + 1 }}</small>
          <b class="truncate">{{ w.word }}</b>
          <span v-if="shortList">{{ format(w.count) }}</span>
        </button>
      </div>
    </template>
    <template v-else-if="scene === 'weekend'">
      <div class="chapter-label">{{ report.year }}</div>
      <h2 class="chapter-title">{{ t('browser.report.weekTitle') }}</h2>
      <div class="week-ring" :style="{ '--ratio': (report.weekend / report.total) * 100 + '%' }">
        <b>{{ Math.round((report.weekend / report.total) * 100) }}%</b>
      </div>
      <p>{{ t('browser.report.weekCount', { count: format(report.weekend) }, report.weekend) }}</p>
      <p>{{ t('browser.report.weekdays') }} · {{ messages(report.total - report.weekend) }}</p>
    </template>
    <template v-else-if="scene === 'peak'">
      <div class="chapter-label">
        {{ report.year }} ·
        {{
          isPrivate && report.peakDays.length > 1
            ? t('browser.report.tiedDays', { days: report.peakDays.length })
            : t('browser.report.peakTitle')
        }}
      </div>
      <h2 class="chapter-title">{{ peakDate }}</h2>
      <p>
        {{
          isPrivate || report.participantCount === 1
            ? t('browser.report.peak', { count: format(report.peakDay.messageCount) }, report.peakDay.messageCount)
            : t('browser.report.groupPeak', {
                members: format(report.participantCount),
                count: format(report.peakDay.messageCount),
              })
        }}
        <small v-if="peakStats && !report.mergeTalk">{{ peakStats }}</small>
        <small v-if="!isPrivate && report.peakDays.length > 1">
          {{ t('browser.report.tiedDays', { days: report.peakDays.length }) }}
        </small>
      </p>
      <button v-if="report.mergeTalk" type="button" class="to-talk" @click="emit('showTalk')">
        <span>
          {{ t('browser.report.longestTalk') }}
          <time>{{ talkRange }}</time>
        </span>
        <UIcon name="i-heroicons-chevron-right" class="shrink-0" />
      </button>
      <div v-if="report.peakTopics.length" class="day-words">
        <small>{{ t('browser.report.highlights.periods') }}</small>
        <ol>
          <li v-for="(entry, i) in report.peakTopics" :key="entry.word" :style="{ '--rank': i }">
            <time>{{ dayjs.unix(entry.ts).format('HH:mm') }}</time>
            <b class="truncate" :title="entry.word">{{ entry.word }}</b>
            <small>{{ t('browser.report.highlights.mentions', { count: format(entry.count) }, entry.count) }}</small>
          </li>
        </ol>
      </div>
      <div v-else-if="report.speakers.length <= 2" class="share" aria-hidden="true">
        <i
          v-for="(speaker, i) in report.speakers"
          :key="speaker.platformId"
          :style="{ width: (speaker.messageCount / report.peakDay.messageCount) * 100 + '%', '--rank': i }"
        >
          <span v-if="speaker.messageCount / report.peakDay.messageCount >= 0.26">
            {{ i ? 100 - leadingShare : leadingShare }}%
          </span>
        </i>
      </div>
      <div class="print">
        <Excerpt
          paper
          :session-id="sessionId"
          :range="{ startTs: date.unix(), endTs: date.endOf('day').unix() }"
          :right-speaker-id="rightSpeakerId"
        >
          <div class="roll" :class="{ many: report.speakers.length > 2 }">
            <div v-for="(speaker, i) in report.speakers" :key="speaker.platformId" :style="{ '--rank': i }">
              <small>0{{ report.speakers.findIndex((item) => item.messageCount === speaker.messageCount) + 1 }}</small>
              <span class="truncate">{{ speaker.name }}</span>
              <b>{{ messages(speaker.messageCount) }}</b>
              <i
                v-if="report.speakers.length > 2"
                :style="{ width: (speaker.messageCount / report.speakers[0].messageCount) * 100 + '%' }"
              />
            </div>
          </div>
        </Excerpt>
      </div>
    </template>
  </div>
</template>
<style scoped>
.chapter {
  width: var(--measure);
  min-width: 0;
  height: 100%;
  text-align: left;
  display: flex;
  flex-direction: column;
  padding: 4.4cqh 0 2.4cqh;
  line-height: 1.4;
}
.chapter > * {
  flex: none;
}
.chapter-label {
  color: var(--accent);
  font-size: var(--note);
  font-weight: 650;
  letter-spacing: 0.055em;
  margin-bottom: 0.58em;
}
h2 {
  font-size: var(--headline);
  font-weight: 750;
  line-height: 1.27;
  letter-spacing: -0.035em;
  text-wrap: balance;
}
h2 strong {
  font:
    820 var(--figure)/1.06 system-ui,
    sans-serif;
  color: var(--accent);
  letter-spacing: -0.055em;
}
p {
  font-size: var(--note);
  margin: 0.5em 0;
  white-space: pre-line;
  text-wrap: pretty;
}
small {
  font-size: max(12px, 0.9 * var(--note));
  color: var(--muted);
}
button {
  cursor: pointer;
}
[data-page='overview'] {
  padding-block: 2.3cqh 1.4cqh;
}
[data-page='overview'] h2 {
  font-size: clamp(19px, 6.25 * var(--u), 30px);
}
[data-page='overview'] strong {
  font-size: 1.83em;
  margin-inline: 0.03em;
}
.intro {
  margin-bottom: 0;
  color: var(--muted);
}
.atlas {
  flex: 1 0 auto;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  align-content: space-evenly;
  gap: 0.5cqh 3%;
  margin: 1.6cqh 0;
}
.atlas button {
  display: flex;
  flex-direction: column;
  padding: 0.5cqh 6%;
  min-width: 0;
  font-size: clamp(11px, 3.15 * var(--u), 15px);
  line-height: 1.14;
  border-radius: 12px;
  transition:
    background 0.28s,
    opacity 0.28s;
}
.atlas b {
  position: relative;
  align-self: center;
  padding-left: 0.25em;
  margin-bottom: 0.36em;
}
.atlas .medal {
  --medal-size: 1.55em;
  position: absolute;
  left: calc(100% + 0.45em);
  bottom: -0.16em;
}
.atlas button > span {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  grid-template-rows: repeat(6, 1fr);
  width: 100%;
  height: min(8.55cqh, calc(18 * var(--u)));
  place-items: center;
}
.atlas i {
  display: block;
  width: min(67%, 1.05cqh);
  aspect-ratio: 1;
  border-radius: 50%;
  background: currentColor;
  opacity: var(--strength);
}
.atlas i[data-lit] {
  background: #ef441f;
}
.atlas i.marked {
  opacity: 1;
  border-radius: 30%;
}
.atlas i.marked:not(.origin) {
  background: #b83515;
}
.atlas i.origin {
  background: #fffaf1;
  opacity: 1;
  box-shadow: 0 0 0 2px var(--red);
}
.atlas .picked {
  background: #fffdfb;
}
.atlas:has(.picked) button:not(.picked) {
  opacity: 0.44;
}
[data-page='overview'] .chapter-detail {
  margin: 0;
  text-align: right;
  color: var(--muted);
  font-size: max(12px, 0.88 * var(--note));
}
[data-page='overview'] .chapter-detail b {
  display: block;
  color: #282024;
  font-size: 1.25em;
  text-wrap: balance;
  line-height: 1.4;
  margin-bottom: 0.25em;
}
.clock {
  display: flex;
  align-items: baseline;
  gap: 0.8em;
  margin-top: 5.5cqh;
  color: #ffda83;
}
.clock b {
  font: 820 calc(18 * var(--u))/1 system-ui;
  letter-spacing: -0.065em;
  font-variant-numeric: tabular-nums;
}
.clock span {
  font-size: 1.46em;
  font-weight: 700;
}
.scopes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.65em;
  margin-top: 2cqh;
  font-size: var(--note);
}
.scopes button {
  min-height: 44px;
  border-bottom: 1px solid #d7d9fb55;
  padding-bottom: 0.35em;
  color: var(--muted);
}
.scopes b {
  display: block;
  font-size: 1.14em;
  font-variant-numeric: tabular-nums;
}
.scopes [aria-pressed='true'] {
  color: var(--accent);
  border-bottom: 3px solid;
  font-weight: 680;
}
.scopes + .dial {
  height: 25cqh;
}
.dial {
  position: relative;
  display: flex;
  height: 32cqh;
  margin: auto 0;
  background: linear-gradient(transparent 49.8%, #ddd4ff66 50%, transparent 50.2%);
}
.dial button {
  min-width: 0;
  flex: 1;
  position: relative;
  display: grid;
  place-items: center;
}
.dial i {
  width: 76%;
  height: max(3px, var(--level) * 100%);
  border-radius: 90px;
  background: linear-gradient(#8bdde8, #cdd8ff 47%, #afa0fa 55%, #9579ee);
  transition: background 0.3s;
}
.dial button[aria-pressed='true'] i {
  background: linear-gradient(#fff7bf, #ffab45);
  box-shadow: 0 0 18px #ffd77942;
}
.dial button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  top: calc(100% + 3px);
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
}
.dial small {
  position: absolute;
  top: calc(100% + 12px);
  white-space: nowrap;
  font-size: clamp(10px, 3.1 * var(--u), 14px);
}
.dial + p {
  margin-top: 5cqh;
  font-size: 1.16em;
  font-weight: 600;
}
.week-ring {
  display: grid;
  place-items: center;
  margin: auto;
  font: 820 calc(16 * var(--u))/1 system-ui;
  letter-spacing: -0.065em;
  width: min(88%, 44cqh);
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    radial-gradient(circle closest-side, #fffaee 67%, transparent 68%),
    conic-gradient(#554ae0 var(--ratio), #ffa660 var(--ratio));
}
[data-page='weekend'] p {
  font-weight: 650;
  font-size: 1.09em;
}
[data-page='weekend'] p::before {
  content: '';
  display: inline-block;
  width: 0.66em;
  height: 0.66em;
  margin-right: 0.55em;
  border-radius: 50%;
  background: #554ae0;
}
[data-page='weekend'] p:last-child::before {
  background: #eb8434;
}
.duet {
  margin: auto 0;
  display: flex;
  flex-direction: column;
  gap: 4.5cqh;
}
.duet > div {
  width: 81%;
  position: relative;
  background: #4e43cb;
  color: white;
  padding: 2.5cqh 7%;
  border-radius: calc(9 * var(--u));
}
.duet > div::after {
  content: '';
  position: absolute;
  width: 18%;
  height: 24%;
  bottom: -6%;
  left: 3%;
  background: inherit;
  clip-path: polygon(32% 0, 0 100%, 100% 56%);
}
.duet .mine {
  order: 1;
  margin-left: auto;
  text-align: right;
  background: #ff643b;
  color: #2d1523;
}
.duet .mine::after {
  left: auto;
  right: 3%;
  scale: -1 1;
}
.duet span,
.duet small {
  display: block;
  position: relative;
  color: inherit;
}
.duet span {
  font-weight: 650;
  font-size: 1.14em;
}
.duet b {
  font: 800 calc(14 * var(--u))/1.14 system-ui;
  letter-spacing: -0.05em;
}
.duet small {
  margin-top: 0.2em;
}
.share-line {
  position: absolute;
  top: 29%;
  right: 8%;
  height: 44%;
  width: 5px;
  background: #ffffff4a;
  border-radius: 20px;
  display: flex;
  align-items: flex-end;
}
.share-line i {
  display: block;
  background: #ffda83;
  width: 100%;
  border-radius: 20px;
}
.mine .share-line {
  left: 8%;
  right: auto;
}
.mine .share-line i {
  background: #442453;
}
.duet + p,
.ladder + p {
  font-size: var(--note);
  color: var(--muted);
  margin-bottom: 0;
}
.ladder,
.roll {
  display: grid;
  gap: 2.8cqh;
}
.ladder {
  margin: auto 0;
  gap: 4.7cqh;
}
.ladder div,
.roll > div {
  display: flex;
  gap: 0.65em;
  align-items: baseline;
  position: relative;
  font-weight: 650;
}
.ladder span,
.roll span {
  flex: 1;
}
.ladder b,
.roll small {
  font: 800 1.45em/1 system-ui;
  letter-spacing: -0.05em;
  color: var(--accent);
}
.ladder i {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  height: 7px;
  background: linear-gradient(90deg, #5644cb, #ad80eb);
  border-radius: 10px;
}
[data-page='words'] {
  padding-block: 3cqh 1cqh;
}
.keyword {
  font-size: clamp(16px, 4.6 * var(--u), 24px);
}
.keyword strong {
  display: block;
  margin-bottom: 0.12em;
  letter-spacing: -0.04em;
  line-height: 1.19;
}
.cloud {
  min-height: 21cqh;
  flex: auto;
  position: relative;
  mix-blend-mode: multiply;
  filter: saturate(1.25) brightness(0.74);
  margin-block: 2.5cqh;
}
.cloud > :deep(div) {
  position: absolute;
  inset: 0;
}
.shared {
  margin-top: 1.7cqh;
  font-size: var(--note);
}
.shared button {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  color: var(--accent);
  min-height: 42px;
  font-weight: 650;
  max-width: 100%;
}
.shared p {
  color: var(--muted);
  margin-bottom: 0;
  text-wrap: balance;
}
.duo {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5%;
}
.duo > div {
  display: flex;
  align-items: center;
  gap: 0.42em;
  white-space: nowrap;
  color: var(--accent);
  font-weight: 650;
}
.duo > div + div {
  color: #a4351a;
  justify-content: end;
}
.duo > div::before {
  content: '';
  width: 0.62em;
  aspect-ratio: 1;
  flex: none;
  border-radius: 50%;
  background: currentColor;
}
.tracks {
  display: flex;
  gap: 1.6%;
  border-top: 1px solid #38235633;
  padding-top: 1.1cqh;
}
.tracks button {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: center;
  flex-direction: column;
  justify-content: center;
  line-height: 1.4;
  gap: 0.22em;
  min-height: 44px;
  font-size: max(12px, 3.5 * var(--u));
}
.tracks b {
  font-weight: 550;
  max-width: 100%;
}
.tracks small {
  color: var(--muted);
  font-size: 0.85em;
}
.tracks [aria-pressed='true'],
.tracks [aria-pressed='true'] small {
  color: var(--accent);
}
.tracks [aria-pressed='true'] b {
  font-weight: 800;
  text-decoration: underline;
  text-underline-offset: 4px;
}
[data-page='peak'] h2 {
  font-size: var(--figure);
  letter-spacing: -0.05em;
}
[data-page='peak'] p {
  font-size: 1.16em;
  font-weight: 600;
  margin-top: 0.7em;
}
[data-page='peak'] p small {
  display: block;
  font-weight: 400;
  margin-top: 0.45em;
  font-size: var(--note);
}
.share {
  height: clamp(62px, 14cqh, 140px);
  display: flex;
  margin: auto 0 2.4cqh;
  padding-top: 1.2cqh;
}
.to-talk {
  color: #a63314;
  font-weight: 650;
  font-size: var(--note);
  display: flex;
  text-align: left;
  align-items: center;
  gap: 0.4em;
  min-height: 44px;
}
.to-talk time {
  display: inline-block;
  font-variant-numeric: tabular-nums;
}
.day-words {
  margin: auto 0 2.4cqh;
  padding-block: 1cqh;
}
.day-words li {
  display: grid;
  align-items: center;
  grid-template-columns: auto 1fr auto;
  gap: 0.85em;
  padding-block: 1.5cqh;
}
.day-words time {
  font-size: var(--note);
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
.day-words b {
  position: relative;
  font-size: var(--headline);
  padding-left: 0.8em;
}
.day-words b::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  translate: 0 -50%;
  width: 0.38em;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--accent);
}
.day-words + .print .roll {
  margin-bottom: 0;
}
.share i,
.roll > div {
  --color: #f94b24;
}
.share i:nth-child(2n),
.roll > div:nth-child(2n) {
  --color: #624ddd;
}
.share i:nth-child(3n),
.roll > div:nth-child(3n) {
  --color: #108980;
}
.share i {
  display: grid;
  place-items: center;
  font: 800 clamp(17px, 6 * var(--u), 32px)/1 system-ui;
  letter-spacing: -0.045em;
  color: white;
  height: 100%;
  background: var(--color);
  border-radius: 100px 100px 100px 8px;
  box-shadow: inset -1px 0 #fff5e4;
}
.share i:nth-child(2n) {
  border-radius: 100px 100px 8px 100px;
}
.print {
  margin-bottom: auto;
  overflow: auto;
  scrollbar-width: none;
  flex: 0 1 auto;
  min-height: 0;
}
.print:has(.many) {
  margin-top: auto;
}
.roll.many > div {
  padding-block: 1.3cqh;
  border: none;
}
.roll.many i {
  position: absolute;
  bottom: 0;
  height: 3px;
  background: var(--color);
  border-radius: 6px;
}
.roll {
  gap: 0;
  grid-template-columns: minmax(0, 1fr);
  margin: 0 auto 1.7em;
}
.roll > div {
  border-bottom: 1px solid #34231f2b;
  padding-block: 1.85cqh;
  align-items: center;
}
.roll b {
  white-space: nowrap;
  font-weight: 650;
}
.roll small {
  color: var(--color);
  font-size: 1.25em;
}
.print:has([aria-expanded='true']) {
  padding: 0.8em 1.2em;
  background: #fffcf3;
  border-radius: 20px;
}
.print :deep(button) {
  color: #502d20;
}
.keyword strong.long {
  font-size: clamp(23px, 8.6 * var(--u), 44px);
}
.tracks.list {
  order: -1;
  flex-direction: column;
  margin: auto 0;
  gap: 1cqh;
  border: none;
  padding: 1.3cqh 0;
}
[data-page='words']:has(.list) :is(h2, .chapter-label, .shared) {
  order: -2;
}
.tracks.list button {
  flex: auto;
  flex-direction: row;
  gap: 0.75em;
  padding: 0.63em 0.92em;
  border-radius: 3px 1.4em 1.4em 1.4em;
  background: #ffffffad;
  font-size: var(--note);
}
.tracks.list b {
  flex: 1;
  text-align: left;
}
.tracks.list [aria-pressed='true'] {
  background: var(--accent);
  color: white;
}
.tracks.list [aria-pressed='true'] small {
  color: inherit;
}
.tracks.list [aria-pressed='true'] b {
  text-decoration: none;
}
@container (height<695px) {
  .chapter .cloud {
    min-height: 14cqh;
    margin-block: 1.5cqh;
  }
  .tracks.list button {
    min-height: 38px;
    padding-block: 0.4em;
  }
  .tracks.list {
    gap: 0.75cqh;
  }
  .day-words li,
  .day-words + .print .roll > div {
    padding-block: 0.7cqh;
  }
  .day-words {
    margin-bottom: 0.4cqh;
  }
  .chapter {
    padding-block: 1.6cqh 1cqh;
  }
  [data-page='overview'] {
    padding: 0;
  }
  .atlas {
    margin: 0.7cqh 0;
    gap: 0.3cqh 3%;
  }
  .atlas button > span {
    height: 7.6cqh;
  }
  .atlas b {
    margin-bottom: 0.28em;
  }
  .clock {
    margin-top: 3cqh;
  }
  .duet {
    gap: 3.5cqh;
  }
  .share {
    height: 11cqh;
  }
  .roll {
    margin-bottom: 0.5em;
  }
}
@container (width < 520px) and (height < 630px) {
  [data-page='words']:has(.list button:nth-child(5)) {
    padding-block: 0;
  }
  .tracks.list {
    padding-block: 0.7cqh;
    gap: 0.5cqh;
  }
  .tracks.list button {
    min-height: 34px;
  }
  .shared {
    margin-top: 1cqh;
  }
}
@container (width >= 520px) and (height < 540px) {
  .chapter {
    width: 100%;
    display: grid;
    grid-template-columns: 44% 51%;
    grid-template-rows: auto auto auto auto auto;
    column-gap: 5%;
    align-content: center;
    padding: 0;
  }
  .chapter > * {
    grid-column: 1;
    min-width: 0;
  }
  .chapter :is(.atlas, .dial, .ladder, .print, .duet, .week-ring, .tracks.list) {
    grid-area: 1/2/-1/3;
    align-self: center;
    min-height: 0;
    max-height: calc(100cqh - var(--top) - var(--bottom));
    margin: 0;
    overflow: auto;
  }
  .chapter .atlas {
    grid-template-columns: repeat(4, 1fr);
    gap: 1cqh 3%;
  }
  .atlas button > span {
    height: 10cqh;
  }
  .atlas button {
    font-size: 10px;
  }
  .chapter[data-page='words'] {
    grid-template-rows: auto auto auto auto;
  }
  .chapter .cloud {
    grid-area: 1/2/4/3;
    margin: 0;
    min-height: 32cqh;
    align-self: stretch;
  }
  .chapter .tracks:not(.list) {
    grid-area: 4/2/5/3;
  }
  .chapter .timeline.expanded {
    grid-area: 1/2/-1/3;
  }
  .chapter .keyword strong {
    font-size: 30px;
  }
  .chapter[data-page='words'] .chapter-label {
    margin-bottom: 0.28em;
  }
  .shared {
    margin-top: 1cqh;
  }
  .shared p {
    margin-top: 0.25em;
  }
  .chapter .print {
    width: 100%;
  }
  .chapter .day-words {
    grid-column: 2;
    grid-row: 1/4;
  }
  .chapter .day-words + .print {
    grid-row: 4/-1;
  }
  .chapter[data-page='rhythm'] .dial {
    height: 40cqh;
    overflow: visible;
  }
  .clock {
    margin-top: 1.8cqh;
  }
  .dial + p {
    margin-top: 2cqh;
  }
  .chapter .tracks.list {
    width: 100%;
  }
  .tracks.list button {
    min-height: 34px;
    padding: 0.25em 0.6em;
  }
  .chapter .duet {
    padding: 1.4cqh 0 2.35cqh;
  }
  .duet > div {
    padding: 1.7cqh 8%;
  }
  .duet b {
    font-size: 8cqh;
  }
  .chapter .ladder {
    padding-bottom: 4cqh;
  }
  .chapter .print:has([aria-expanded='true']) {
    padding: 0.4em 1em;
  }
  .chapter .week-ring {
    justify-self: center;
  }
  .share {
    margin-top: 2cqh;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .scopes {
    animation: appear 0.55s 0.6s ease-out backwards;
  }
  .scopes + .dial i {
    transition: height 0.32s ease-out;
  }
  [data-page='peak']:has(.day-words, .to-talk) > p,
  .to-talk,
  .day-words > small {
    animation: appear 0.55s 0.58s ease-out backwards;
  }
  .atlas button {
    animation: appear 0.48s calc(0.65s + var(--month) * 0.042s) ease-out backwards;
  }
  .atlas button:has(.origin) {
    animation-delay: 0.6s;
  }
  .dial i {
    transform-origin: center;
    animation: grow 0.58s calc(0.52s + var(--hour) * 0.026s) ease-out backwards;
  }
  .duet > div {
    animation: reply 0.62s 0.64s cubic-bezier(0.2, 0.75, 0.2, 1) backwards;
  }
  .duet .mine {
    animation-delay: 0.96s;
  }
  .ladder div,
  .day-words li,
  .roll > div,
  .share i {
    animation: reply 0.5s calc(0.67s + var(--rank) * 0.075s) ease-out backwards;
  }
  .shared,
  .cloud,
  .week-ring {
    animation: reply 0.7s 0.52s ease-out backwards;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
  }
  @keyframes reply {
    from {
      opacity: 0;
      transform: translateY(14px) scale(0.94);
    }
  }
}
</style>
