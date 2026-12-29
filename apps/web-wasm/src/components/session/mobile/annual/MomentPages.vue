<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import dayjs from 'dayjs'
import type { AchievementResult } from '@openchatlab/core'
import type { AnnualReport } from '../useAnnualReport'
import AchievementMedal from '../../achievements/AchievementMedal.vue'
import { catalog } from '../../achievements/catalog'

const { scene, report, moments } = defineProps<{
  scene: string
  report: AnnualReport
  moments: NonNullable<AchievementResult['moments']>
}>()
const { t } = useI18n()
const { language, pair } = report
const { stickers, replies, link, shower, memberIds, sync, newYear } = moments
const people = pair.map((person) => ({ ...person, id: memberIds.indexOf(person.memberId) }))
const right = (p: number) => p === people[1].id
const name = (p: number) => people[Number(right(p))].name
const date = (ts: number) => dayjs.unix(ts).format('YYYY.MM.DD')
const time = (ts: number) => dayjs.unix(ts).format('HH:mm')
const stamp = (ts: number) => date(ts) + ' ' + time(ts)
const format = (n: number) => n.toLocaleString(language)
const selected = ref(0)
const chain = replies?.kind === 'chain'
const edges =
  replies?.edges.map(([from, to], i) => {
    const person = chain && i % 2 ? 1 - replies.person : replies.person
    return {
      from,
      to,
      reverse: !right(person),
      label: name(1 - person) + ' ' + stamp(from) + ' → ' + name(person) + ' ' + stamp(to),
    }
  }) ?? []
const edge = computed(() => edges[selected.value])
const dots =
  stickers && stickers.count > 28
    ? [
        ...Array.from({ length: 13 }, (_, i) => i + 1),
        0,
        ...Array.from({ length: 14 }, (_, i) => stickers.count - 13 + i),
      ]
    : stickers?.count
const linkDays = link && dayjs.unix(link.returned).startOf('day').diff(dayjs.unix(link.sent).startOf('day'), 'day')
const newYearMedal = newYear?.kind === 'midnight' ? 'H032' : 'C056'
const medal = (
  {
    stickers: stickers?.medal && 'M016',
    quotes: replies?.medal && 'P065',
    shower: 'P140',
    newYear: newYear?.medal && newYearMedal,
  } as Record<string, string | false | undefined>
)[scene]
const crossing = scene === 'newYear'
const clocks = people.map((person) => {
  const ts =
    !crossing && sync
      ? sync.kind === 'close' && sync.first !== person.id
        ? sync.reply
        : sync.time
      : report.timeFilter.startTs
  const d = dayjs.unix(ts)
  return {
    ...person,
    ts,
    clock: d.format('HH:mm:ss'),
    hour: ((d.hour() % 12) + d.minute() / 60) * 30,
    minute: (d.minute() + d.second() / 60) * 6,
    second: d.second() * 6,
  }
})
const title =
  medal &&
  (language.startsWith('zh') ? catalog[medal][language === 'zh-CN' ? 3 : 2] : t('browser.achievements.names.' + medal))
</script>

<template>
  <div class="moment" :class="{ crossing }">
    <template v-if="scene === 'stickers' && stickers">
      <header>
        <div class="chapter-label">{{ date(stickers.startTs) }} · {{ t('browser.report.moments.relay') }}</div>
        <h2 class="chapter-title">
          <i18n-t keypath="browser.report.moments.stickers" scope="global">
            <template #count>
              <strong>{{ format(stickers.count) }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic relay">
        <div class="names">
          <div v-for="person in people" :key="person.id" :class="{ warm: right(person.id) }">
            <b class="truncate" :title="person.name">{{ person.name }}</b>
            {{
              t('browser.report.moments.sent', {
                count: format(Math.floor((stickers.count + Number(person.id === stickers.first)) / 2)),
              })
            }}
          </div>
        </div>
        <div class="strip" aria-hidden="true">
          <i
            v-for="(n, i) in dots"
            :key="n"
            :class="{ warm: right((stickers.first + n - 1) % 2), omitted: !n }"
            :style="{ '--delay': i * 0.035 + 's' }"
          >
            {{ n || '…' }}
          </i>
        </div>
        <p class="span">
          {{ time(stickers.startTs) }} —
          {{ date(stickers.endTs) !== date(stickers.startTs) ? date(stickers.endTs) : '' }} {{ time(stickers.endTs) }}
        </p>
      </div>
    </template>

    <template v-else-if="scene === 'quotes' && replies">
      <header>
        <div class="chapter-label">{{ date(edges[0].to) }} · {{ t('browser.report.moments.quotes') }}</div>
        <h2 class="chapter-title">
          <i18n-t :keypath="chain ? 'browser.report.moments.chain' : 'browser.report.moments.batch'" scope="global">
            <template #from>
              <span class="actor truncate" :class="{ warm: right(replies.person) }" :title="name(replies.person)">
                {{ name(replies.person) }}
              </span>
            </template>
            <template #to>
              <span class="actor truncate" :class="{ warm: !right(replies.person) }" :title="name(1 - replies.person)">
                {{ name(1 - replies.person) }}
              </span>
            </template>
            <template #count>
              <strong>{{ edges.length }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic thread" :class="{ chain }">
        <div class="names">
          <b v-for="p in people" :key="p.id" :class="{ warm: right(p.id) }" class="truncate" :title="p.name">
            {{ p.name }}
          </b>
        </div>
        <button
          v-for="(item, i) in edges"
          :key="i"
          type="button"
          class="edge"
          :class="{ reverse: item.reverse }"
          :aria-pressed="selected === i"
          :aria-label="item.label"
          :style="{ '--delay': i * 0.08 + 's' }"
          @click="selected = i"
        >
          <time v-if="!chain || !i" class="origin">{{ time(item.from) }}</time>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path :d="chain ? 'M0 0 L100 100' : 'M0 50 H100'" vector-effect="non-scaling-stroke" />
          </svg>
          <time class="answer">{{ time(item.to) }}</time>
        </button>
        <p class="span" aria-live="polite">
          {{ edge.reverse ? stamp(edge.to) + ' ← ' + stamp(edge.from) : stamp(edge.from) + ' → ' + stamp(edge.to) }}
        </p>
      </div>
    </template>

    <template v-else-if="scene === 'sharedLink' && link">
      <header>
        <div class="chapter-label">{{ report.year }} · {{ t('browser.report.moments.link') }}</div>
        <h2 class="chapter-title">{{ t('browser.report.moments.returned') }}</h2>
      </header>
      <div class="graphic shares">
        <div
          v-for="(ts, i) in [link.sent, link.returned]"
          :key="ts"
          :class="{ warm: right(i ? 1 - link.first : link.first) }"
        >
          <span class="share-icon"><UIcon name="i-heroicons-link" /></span>
          <div>
            <b class="truncate" :title="name(i ? 1 - link.first : link.first)">
              {{ name(i ? 1 - link.first : link.first) }}
            </b>
            <time>{{ date(ts) }} · {{ time(ts) }}</time>
          </div>
        </div>
      </div>
      <p class="chapter-detail">
        {{
          linkDays
            ? t('browser.report.moments.later', { count: format(linkDays) }, linkDays)
            : t('browser.report.moments.sameDay')
        }}
      </p>
    </template>

    <template v-else-if="scene === 'shower' && shower">
      <header>
        <div class="chapter-label">{{ report.year }} · {{ t('browser.report.moments.tomorrow') }}</div>
        <h2 class="chapter-title">
          <i18n-t keypath="browser.report.moments.shower" scope="global">
            <template #name>
              <span class="actor truncate" :class="{ warm: right(shower.person) }" :title="name(shower.person)">
                {{ name(shower.person) }}
              </span>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic leaves" :class="{ warm: right(shower.person) }">
        <div v-for="(ts, i) in [shower.said, shower.returned]" :key="ts">
          <b>{{ t(i ? 'browser.report.moments.next' : 'browser.report.moments.said') }}</b>
          <time>
            <span>{{ dayjs.unix(ts).format('YYYY.MM') }}</span>
            <strong>{{ dayjs.unix(ts).format('DD') }}</strong>
            {{ time(ts) }}
          </time>
        </div>
      </div>
    </template>
    <template v-else-if="(crossing && newYear) || (scene === 'sync' && sync)">
      <header>
        <div class="chapter-label">
          {{ crossing ? report.year + '.01.01' : date(clocks[0].ts) }} ·
          {{ t(crossing ? 'browser.report.moments.turn' : 'browser.report.moments.timing') }}
        </div>
        <h2 class="chapter-title">
          <template v-if="crossing">
            {{ t(newYear?.kind === 'midnight' ? 'browser.report.moments.midnight' : 'browser.report.moments.windows') }}
          </template>
          <i18n-t
            v-else-if="sync?.kind === 'close'"
            keypath="browser.report.moments.close"
            scope="global"
            :plural="sync.reply - sync.time"
          >
            <template #n>
              <strong>{{ sync.reply - sync.time }}</strong>
            </template>
          </i18n-t>
          <template v-else>{{ t('browser.report.moments.same') }}</template>
        </h2>
      </header>
      <div v-if="crossing && newYear?.kind === 'windows'" class="graphic midnight">
        <div class="names">
          <b v-for="p in people" :key="p.id" class="truncate" :class="{ warm: right(p.id) }" :title="p.name">
            {{ p.name }}
          </b>
        </div>
        <div v-for="(counts, i) in [newYear.before, newYear.after]" :key="i" class="window">
          <time>
            {{ i ? report.year + '.01.01' : report.year - 1 + '.12.31' }} · {{ i ? '00:00 – 00:09' : '23:50 – 23:59' }}
          </time>
          <b v-for="p in people" :key="p.id" :class="{ warm: right(p.id) }">
            {{ t('browser.sessions.messages', { count: format(counts[p.id]) }, counts[p.id]) }}
          </b>
        </div>
      </div>
      <div v-else class="graphic clocks">
        <div v-for="p in clocks" :key="p.id" :class="{ warm: right(p.id) }">
          <b class="truncate" :title="p.name">{{ p.name }}</b>
          <svg viewBox="-60 -60 120 120" aria-hidden="true">
            <circle r="57" fill="currentColor" opacity=".09" />
            <path
              v-for="n in 60"
              :key="n"
              :d="n % 5 ? 'M0 -52v3' : 'M0 -52v8'"
              :transform="'rotate(' + 6 * n + ')'"
              :stroke-width="n % 5 ? 0.8 : 2.4"
              :opacity="n % 5 ? 0.48 : 1"
            />
            <path d="M0 0V-25" stroke-width="5" :transform="'rotate(' + p.hour + ')'" />
            <path d="M0 0V-38" stroke-width="3" :transform="'rotate(' + p.minute + ')'" />
            <g :transform="'rotate(' + p.second + ')'">
              <path d="M0 9V-47" stroke-width="1.4" />
              <circle cy="-47" r="3.6" fill="currentColor" />
            </g>
            <circle r="3" fill="currentColor" />
          </svg>
          <time>{{ p.clock }}</time>
          <small v-if="date(clocks[0].ts) !== date(clocks[1].ts)">{{ date(p.ts) }}</small>
        </div>
      </div>
      <p v-if="!crossing && sync?.kind === 'close'" class="chapter-detail">
        {{ t('browser.report.moments.previous', { time: dayjs.unix(sync.previous).format('YYYY.MM.DD HH:mm:ss') }) }}
      </p>
      <p v-else-if="!crossing && sync?.kind === 'same' && sync.count > 1" class="chapter-detail">
        {{ t(newYear ? 'browser.report.moments.extra' : 'browser.report.moments.total', { n: format(sync.count) }) }}
      </p>
    </template>
    <footer v-if="medal" class="chapter-detail badge">
      <AchievementMedal :id="medal" />
      <div>
        <b>{{ title }}</b>
        <p v-if="medal === 'P140'">{{ t('browser.report.moments.tenth') }}</p>
      </div>
    </footer>
  </div>
</template>
<style scoped>
.moment {
  --speaker: #4b3dc2;
  width: var(--measure);
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding-block: 4.4cqh 2.4cqh;
  text-align: left;
  font-size: var(--note);
  line-height: 1.42;
  font-variant-numeric: tabular-nums;
}
.warm {
  --speaker: #bb381a;
}
.chapter-label {
  font-weight: 650;
  color: var(--accent);
  margin-bottom: 0.6em;
}
h2 {
  font-size: var(--headline);
  font-weight: 750;
  line-height: 1.35;
  letter-spacing: -0.035em;
  white-space: pre-line;
  text-wrap: balance;
}
strong {
  font:
    820 var(--figure)/1.1 system-ui,
    sans-serif;
  color: var(--accent);
  letter-spacing: -0.045em;
}
.actor {
  display: inline-block;
  vertical-align: bottom;
  max-width: 6em;
  color: var(--speaker);
}
.graphic {
  min-width: 0;
  margin-block: auto;
  padding: 2.5cqh 0;
}
.chapter-detail,
.span {
  color: var(--muted);
}
.span {
  text-align: center;
  margin-top: 2.3cqh;
  white-space: nowrap;
}
.names {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1em;
  margin-bottom: 2cqh;
}
.names > * {
  min-width: 0;
  color: var(--speaker);
}
.names b {
  display: block;
  font-size: 1.14em;
}
.names > :last-child {
  text-align: right;
}
.strip {
  display: grid;
  padding-inline: 0.22em;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 1.1cqh 0.24em;
}
.strip i {
  background: #5a4bd1;
  color: white;
  display: grid;
  place-items: center;
  font-style: normal;
  font-weight: 780;
  border: 2px solid white;
  box-shadow: 0 3px 0 #24104714;
  aspect-ratio: 1;
  border-radius: 50% 50% 50% 12%;
  rotate: -7deg;
}
.strip .warm {
  background: #d94420;
  border-radius: 50% 50% 12% 50%;
  rotate: 7deg;
}
.strip .omitted {
  background: none;
  border: 0;
  box-shadow: none;
  color: var(--muted);
  rotate: none;
}
.edge {
  position: relative;
  width: 100%;
  height: clamp(38px, 6.5cqh, 64px);
  display: flex;
  align-items: center;
  cursor: pointer;
}
.edge time {
  position: absolute;
  left: 0;
  min-width: 23%;
  text-align: center;
  font-weight: 650;
  color: var(--speaker);
}
.edge .answer,
.edge.reverse .origin {
  left: auto;
  right: 0;
  color: #b4381b;
}
.edge.reverse .answer {
  left: 0;
  right: auto;
  color: var(--speaker);
}
.edge svg {
  width: 52%;
  height: 100%;
  margin: auto;
  overflow: visible;
  color: #44317559;
  stroke-width: 1.6px;
  stroke: currentColor;
}
.edge.reverse svg {
  scale: -1 1;
}
.edge::after {
  content: '';
  position: absolute;
  width: 0.6em;
  height: 0.6em;
  border-top: 2px solid;
  border-right: 2px solid;
  right: 24%;
  rotate: 45deg;
  color: #b4381b;
}
.edge.reverse::after {
  left: 24%;
  rotate: -135deg;
  color: var(--speaker);
}
.edge[aria-pressed='true'] svg {
  color: #5142c6;
  stroke-width: 2.5px;
}
.edge[aria-pressed='true'] time,
.chain .edge:has(+ .edge[aria-pressed='true']) .answer {
  font-weight: 830;
  background: #fff;
  border-radius: 1em;
}
.chain .names {
  margin-bottom: 3.5cqh;
}
.chain .edge {
  height: min(4.2cqh, 42px);
}
.chain .origin {
  top: 0;
  translate: 0 -50%;
}
.chain .answer {
  bottom: 0;
  translate: 0 50%;
}
.chain .edge::after {
  bottom: 0;
  translate: 50% 50%;
  border: 0;
  border-radius: 50%;
  background: currentColor;
}
.chain .reverse::after {
  translate: -50% 50%;
}
.chain .span {
  margin-top: 4cqh;
}
.shares {
  display: grid;
  gap: 9cqh;
}
.shares > div {
  display: flex;
  gap: 1em;
  align-items: center;
  min-width: 0;
  color: var(--speaker);
}
.shares .warm {
  flex-direction: row-reverse;
  text-align: right;
}
.shares > div > div {
  min-width: 0;
}
.shares b {
  display: block;
  font-size: 1.4em;
}
.shares time {
  color: var(--muted);
}
.shares .share-icon {
  flex: none;
  font-size: var(--figure);
  display: grid;
  place-items: center;
  height: 1.45em;
  width: 1.45em;
  padding: 0.26em;
  border-radius: 50% 50% 50% 8%;
  color: white;
  background: var(--speaker);
}
.shares .warm .share-icon {
  border-radius: 50% 50% 8% 50%;
}
.leaves {
  display: grid;
  grid-template-columns: 1fr 1fr;
  text-align: center;
  gap: 1.2em;
}
.leaves b {
  color: var(--speaker);
}
.leaves time {
  margin-top: 1.25em;
  display: block;
  background: #fffdf7;
  border-radius: 0.75em;
  padding-bottom: 1em;
  font-size: 1.15em;
  font-weight: 660;
  overflow: hidden;
  box-shadow:
    0 4px 0 #f3ede6,
    0 8px 0 #e4ddd5,
    0 9px 22px #49305e17;
}
.leaves time span {
  color: white;
  background: var(--speaker);
  display: block;
  padding: 0.38em 0;
}
.leaves strong {
  color: #261f33;
  display: block;
  margin-block: 0.23em;
}
.badge {
  --medal-size: clamp(40px, 7.2cqh, 72px);
  display: flex;
  gap: 1em;
  align-items: center;
}
.badge b {
  font-size: 1.24em;
  color: #252038;
}
.crossing {
  --speaker: #bcb7ff;
}
.crossing .warm {
  --speaker: #ffb98c;
}
.crossing .badge b {
  color: var(--accent);
}
.clocks,
.window {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1em;
  text-align: center;
}
.clocks > div,
.window b {
  color: var(--speaker);
  font-size: 1.14em;
}
.clocks b,
.clocks small {
  display: block;
}
.clocks svg {
  width: 100%;
  max-width: 29cqh;
  margin: 2.5cqh auto;
  stroke: currentColor;
  stroke-linecap: round;
}
.clocks time {
  display: block;
  font-size: clamp(19px, 6.5 * var(--u), 32px);
  font-weight: 740;
  letter-spacing: -0.04em;
}
.midnight .names > * {
  text-align: center;
}
.window {
  padding-block: 3.5cqh;
  gap: 1.4cqh 1em;
}
.window + .window {
  border-top: 1px dashed #ffdca994;
}
.window time {
  grid-column: 1/-1;
  color: var(--muted);
}
.window b {
  font-size: 1.4em;
}
@container (height < 720px) {
  .moment {
    padding-block: 1.5cqh;
  }
  .graphic {
    padding-block: 1.2cqh;
  }
  .span {
    margin-top: 1.3cqh;
  }
  .edge {
    height: 5.9cqh;
  }
  .chain .edge {
    height: 3.6cqh;
  }
  .chain .names {
    margin-bottom: 2.5cqh;
  }
  .strip {
    gap: 0.7cqh 0.35em;
  }
}
@container (width >= 520px) and (height < 540px) {
  .moment {
    display: grid;
    width: 100%;
    grid-template-columns: 43% 52%;
    column-gap: 5%;
    align-content: safe center;
    row-gap: 4cqh;
    padding: 0;
  }
  .graphic {
    grid-area: 1/2/3/3;
    align-self: center;
    padding: 0;
  }
  .edge {
    height: 9cqh;
  }
  .chain .edge {
    height: 5cqh;
  }
  .chain .names {
    margin-bottom: 1em;
  }
  .strip {
    max-width: 74cqh;
    margin: auto;
    gap: 0.18em;
  }
  .shares {
    gap: 12cqh;
  }
  .leaves {
    gap: 0.75em;
  }
  .thread .span {
    font-size: max(12px, 0.92em);
  }
}
@container (width >= 520px) and (height <= 365px) {
  .actor {
    max-width: 4em;
  }
  .moment h2 {
    font-size: 18px;
    line-height: 1.28;
  }
  .moment .badge {
    --medal-size: 36px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .graphic {
    animation: arrive 0.48s 0.6s ease-out backwards;
  }
  .strip i,
  .edge {
    animation: arrive 0.34s calc(0.7s + var(--delay)) ease-out backwards;
  }
  .shares > div:last-child {
    animation: arrive 0.58s 1.16s ease-out backwards;
  }
  .clocks time,
  .window,
  .midnight .names {
    animation: arrive 0.52s 0.94s ease-out backwards;
  }
  .window + .window {
    animation-delay: 1.29s;
  }
  .leaves > div:last-child time {
    animation: turn 0.64s 1.1s ease-out backwards;
    transform-origin: top;
  }
  .moment .badge {
    animation: arrive 0.5s 1.78s ease-out backwards;
  }
  @keyframes arrive {
    from {
      opacity: 0;
      translate: 0 0.8em;
    }
  }
  @keyframes turn {
    from {
      opacity: 0;
      transform: perspective(700px) rotateX(70deg);
    }
  }
}
</style>
