<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { reportError } from '@/services/log-report'
import type { AnnualReport } from '../useAnnualReport'

const props = defineProps<{
  report: AnnualReport
  habit: NonNullable<AnnualReport['habit']>
  sessionId: string
  active: boolean
}>()
const { t } = useI18n()
const emit = defineEmits<{ reveal: [] }>()
const { report, habit } = props
const { pair, year, language } = report
const lines = ref<string[]>()
const revealed = ref(false)
const busy = ref(false)
const failed = ref(false)
const controller = new AbortController()
const total = habit.items.reduce((n, item) => n + item.count, 0)
const masked = computed(() => habit.kind === 'phrases' && !lines.value)
const action = computed(() => {
  if (busy.value) return t('common.loading')
  if (failed.value) return t('common.retry')
  if (revealed.value) return t('browser.report.vocabulary.hide')
  return t(masked.value ? 'browser.report.vocabulary.peek' : 'browser.report.vocabulary.reveal')
})
// The order comes from the clues, not from the two sides of the chat.
const order = [0, 1].sort((a, b) =>
  habit.kind === 'phrases'
    ? habit.items[a].id - habit.items[b].id
    : habit.items[a].ending.localeCompare(habit.items[b].ending, language)
)

async function advance() {
  if (busy.value) return
  if (revealed.value) {
    lines.value = undefined
    revealed.value = false
  } else if (habit.kind === 'endings' || lines.value) {
    revealed.value = true
    if (habit.kind === 'phrases') emit('reveal')
  } else {
    busy.value = true
    failed.value = false
    try {
      const messages = await useBrowserRuntimeRpc().request(
        'analysis.reportMessages',
        {
          sessionId: props.sessionId,
          range: { ...report.timeFilter, messageIds: [habit.items[0].id, habit.items[1].id] },
        },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      const byId = new Map(messages.map((m) => [m.id, m.content]))
      if (!habit.items.every((item) => byId.has(item.id))) {
        failed.value = true
        return
      }
      lines.value = habit.items.map((item) => byId.get(item.id)!)
    } catch (error) {
      if (controller.signal.aborted) return
      failed.value = true
      reportError('Failed to read annual phrases', error instanceof Error ? error.stack : undefined)
    } finally {
      busy.value = false
    }
  }
}
function close() {
  controller.abort()
  lines.value = undefined
  revealed.value = false
}
watch(
  () => props.active,
  (active) => {
    if (!active) close()
  }
)
onBeforeUnmount(close)
</script>

<template>
  <div class="habits-page">
    <header>
      <div class="chapter-label">{{ year }} · {{ t('browser.report.vocabulary.habits') }}</div>
      <h2 class="chapter-title">
        {{ t(habit.kind === 'phrases' ? 'browser.report.vocabulary.guess' : 'browser.report.vocabulary.ending') }}
      </h2>
      <p>
        {{
          habit.kind === 'phrases'
            ? t('browser.report.vocabulary.total', { count: total.toLocaleString(language) })
            : t('browser.report.vocabulary.last')
        }}
      </p>
    </header>
    <button type="button" class="clues" :class="{ revealed }" :aria-busy="busy" @click="advance">
      <span class="dialogue" aria-live="polite">
        <span v-for="i in order" :key="i" class="line" :class="{ right: i === 1 }">
          <span class="bubble">
            <template v-if="habit.kind === 'endings'">
              <small>…</small>
              {{ habit.items[i].ending }}
            </template>
            <template v-else-if="lines">{{ lines[i] }}</template>
            <span v-else class="mask" aria-hidden="true"><i v-for="n in habit.items[i].length" :key="n" /></span>
          </span>
          <span class="author">
            <template v-if="revealed">
              <b class="truncate" :title="pair[i].name">{{ pair[i].name }}</b>
              {{ t('browser.report.expression.uses', { count: habit.items[i].count.toLocaleString(language) }) }}
            </template>
          </span>
        </span>
      </span>
      <span class="chapter-detail">
        <span v-if="failed" role="alert">{{ t('common.loadFailed') }}</span>
        <span class="action">
          <UIcon :name="revealed ? 'i-lucide-eye-off' : masked ? 'i-lucide-messages-square' : 'i-lucide-eye'" />
          {{ action }}
        </span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.habits-page {
  width: var(--measure);
  height: 100%;
  display: flex;
  flex-direction: column;
  text-align: left;
  padding: 4.4cqh 0 2.4cqh;
}
.chapter-label {
  font-size: var(--note);
  font-weight: 650;
  color: var(--accent);
  letter-spacing: 0.055em;
}
h2 {
  font-size: var(--headline);
  line-height: 1.3;
  font-weight: 750;
  letter-spacing: -0.035em;
  margin: 0.45em 0;
  white-space: pre-line;
  text-wrap: balance;
}
p,
.author,
.chapter-detail {
  font-size: var(--note);
  color: var(--muted);
}
.clues,
.dialogue {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  align-items: center;
}
.clues {
  cursor: pointer;
  min-height: min-content;
}
.dialogue {
  justify-content: center;
  gap: 3.5cqh;
  padding: 2.6cqh 0;
}
.line {
  display: flex;
  width: 100%;
  flex-direction: column;
  align-items: center;
  gap: 0.6em;
}
.bubble {
  display: flex;
  justify-content: center;
  align-items: center;
  font-size: clamp(20px, 7.6 * var(--u), 38px);
  letter-spacing: -0.03em;
  line-height: 1.35;
  min-width: 46%;
  max-width: 95%;
  padding: 0.65em 0.85em;
  border-radius: 1em;
  font-weight: 750;
  color: #352c5c;
  background: #fffdfa;
  box-shadow: 0 12px 30px #3d1a6410;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.bubble small {
  letter-spacing: 0.15em;
  opacity: 0.65;
}
.mask {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.16em;
  min-height: 1.35em;
  max-width: 100%;
}
.mask i {
  width: 0.38em;
  aspect-ratio: 1;
  background: #8176ab;
  border-radius: 50%;
}
.author {
  display: flex;
  min-height: 1.4em;
  max-width: 92%;
  align-items: center;
  gap: 0.7em;
  white-space: nowrap;
}
.revealed .line {
  align-items: flex-start;
}
.revealed .right {
  align-items: flex-end;
}
.revealed .bubble {
  color: white;
  background: var(--accent);
  border-top-left-radius: 0.12em;
}
.revealed .right .bubble {
  background: #b0391e;
  border-radius: 1em 0.12em 1em 1em;
}
.action {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 0.5em;
  font-weight: 650;
  padding: 0 1.5em;
  min-height: 46px;
  color: white;
  background: #29243c;
  border-radius: 28px;
}
@container (height < 695px) {
  .habits-page {
    padding-block: 1.6cqh;
  }
  .dialogue {
    gap: 1.5cqh;
  }
  .bubble {
    font-size: 21px;
  }
}
@container (width >= 520px) and (height < 540px) {
  .habits-page {
    display: grid;
    width: 100%;
    grid-template-columns: 42% 54%;
    gap: 4%;
    align-items: center;
    padding: 0;
  }
  .dialogue {
    padding: 0 0 1cqh;
  }
  .line {
    gap: 0.15em;
  }
  .bubble {
    font-size: 17px;
    padding: 0.4em 0.8em;
  }
  .action {
    min-height: 38px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  header p,
  .line {
    animation: show 0.6s 0.7s ease-out backwards;
  }
  .line + .line {
    animation-delay: 0.89s;
  }
  .revealed .bubble {
    animation: show 0.32s ease-out;
  }
  @keyframes show {
    from {
      opacity: 0;
      transform: translateY(7px);
    }
  }
}
</style>
