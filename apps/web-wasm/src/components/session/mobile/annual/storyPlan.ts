import dayjs from 'dayjs'
import type { AchievementResult } from '@openchatlab/core'
import type { AnnualReport } from '../useAnnualReport'

export function storyPlan(
  data: AnnualReport,
  isPrivate: boolean,
  chosenWord = '',
  moments?: AchievementResult['moments'],
  readThrough = ''
) {
  const pages = ['cover', 'meeting', 'overview']
  const days = data.activeDays
  const ticket = days > 1 && (data.showMonth || data.week)
  const late = data.lateDays.some((dates) => dates.length)
  if (data.months.filter((m) => m.count).length > 1) pages.push('seasons')
  if (data.months.some((m) => m.representative)) pages.push('topics')
  if (data.words.length) pages.push('words')
  else if (days > 1 && (!isPrivate || (data.weekend > 0 && data.weekend < data.total))) pages.push('weekend')

  if (!isPrivate) {
    if (data.voices.length > 1) pages.push('voices')
    const talk = data.conversation
    if (talk && talk.endTs - talk.startTs >= 60) pages.push('talk')
    pages.push('rhythm')
    if (late) pages.push('night')
    if (ticket) pages.push('ticket')
    pages.push('peak')
    return pages
  }

  // If a moment's usual place has passed, show it just after the current page.
  const delayed: string[] = []
  function moment(scene: string) {
    if (readThrough && !pages.includes(readThrough)) delayed.push(scene)
    else pages.push(scene)
  }

  const trail = data.trail?.term.word
  if (trail && trail !== (data.dictionary ?? data.words[0])?.word && trail !== chosenWord) pages.push('wordTrail')
  if (data.habit) pages.push('habits')
  if (data.voices.length > 1 && (days > 1 || data.segments)) pages.push('voices')
  if (data.compareReplies) pages.push('replies')
  if (data.longMessages) pages.push('letters')
  if (data.media) pages.push('media')
  const pair = data.pair.length === 2
  if (pair && data.pair.every((p) => p.emoji && p.emoji.count >= 2)) pages.push('emoji')
  const relay = moments?.stickers
  const peakRelay = relay && dayjs.unix(relay.startTs).format('YYYY-MM-DD') === data.peakDay.date
  if (relay && !peakRelay) moment('stickers')
  if (moments?.sync) moment('sync')

  if (data.peakHour.messageCount < data.total) pages.push('rhythm')
  if (pair && data.nightReply) pages.push('hush')
  const greetings =
    pair && (data.mutualMornings.some((dates) => dates.length) || data.mutualNights.some((dates) => dates.length))
  if (greetings || late) pages.push('night')
  if (moments?.shower) moment('shower')

  if (ticket) pages.push('ticket')
  if (days > 1) pages.push('peak')
  if (peakRelay) moment('stickers')
  if (moments?.newYear) moment('newYear')
  if (delayed.length) {
    const anchor = pages.indexOf(readThrough)
    const afterRelay = readThrough === 'peak' && peakRelay
    pages.splice(anchor < 0 ? pages.length : anchor + (afterRelay ? 2 : 1), 0, ...delayed)
  }

  if (data.history) {
    pages.push('history')
    if (data.history.reply) pages.push('oldReply')
    else if (data.history.dates.length) pages.push('almanac')
  }
  return pages
}
