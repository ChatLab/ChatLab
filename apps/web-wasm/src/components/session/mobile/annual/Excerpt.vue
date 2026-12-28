<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { WebRuntimeTaskResult } from '@openchatlab/web-runtime'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { reportError } from '@/services/log-report'

const props = defineProps<{
  sessionId: string
  range: { startTs: number; endTs: number }
  rightSpeakerId?: string
  paper?: boolean
}>()
const { t } = useI18n()
const previews = shallowRef<WebRuntimeTaskResult<'analysis.reportMessages'>>()
const show = ref(false),
  busy = ref(false),
  failed = ref(false)
const controller = new AbortController()
async function toggleMessages() {
  if (show.value || previews.value) {
    show.value = !show.value
    return
  }
  busy.value = true
  failed.value = false
  try {
    const data = await useBrowserRuntimeRpc().request(
      'analysis.reportMessages',
      { sessionId: props.sessionId, range: props.range },
      { signal: controller.signal }
    )
    previews.value = data.slice(0, 3)
    show.value = !!data.length
  } catch (error) {
    if (!controller.signal.aborted) {
      failed.value = true
      reportError('Failed to load annual report excerpts', error instanceof Error ? error.stack : undefined)
    }
  } finally {
    busy.value = false
  }
}
onBeforeUnmount(() => controller.abort())
</script>
<template>
  <div v-if="show" class="excerpts">
    <div v-for="message in previews" :key="message.id" :class="{ right: message.senderPlatformId === rightSpeakerId }">
      <small class="truncate">{{ message.senderName }} · {{ dayjs.unix(message.timestamp).format('HH:mm') }}</small>
      <b class="line-clamp-2">{{ message.content }}</b>
    </div>
  </div>
  <slot v-else />
  <button type="button" :aria-expanded="show" :disabled="busy || previews?.length === 0" @click="toggleMessages">
    <UIcon :name="show ? (paper ? 'i-lucide-users' : 'i-lucide-arrow-left') : 'i-lucide-messages-square'" />
    {{
      busy
        ? t('common.loading')
        : failed
          ? t('common.retry')
          : previews?.length === 0
            ? t('browser.report.noText')
            : t(show ? (paper ? 'browser.report.backToNames' : 'common.back') : 'browser.report.readDay')
    }}
  </button>
</template>
<style scoped>
button {
  cursor: pointer;
  margin: 1em auto 0;
  padding: 0.55em;
  display: flex;
  align-items: center;
  gap: 0.5em;
  min-height: 42px;
  color: var(--accent);
  font-size: max(13px, 0.88em);
}
.excerpts {
  text-align: left;
}
.excerpts > div {
  width: 85%;
  margin: 0.65em 0;
}
.excerpts .right {
  text-align: right;
  margin-left: auto;
}
.excerpts b {
  font-weight: 500;
  overflow-wrap: anywhere;
  line-height: 1.35;
}
.excerpts small {
  display: block;
  color: var(--muted);
  font-size: max(11px, 0.8em);
}
button:disabled {
  cursor: auto;
}
@media (prefers-reduced-motion: no-preference) {
  .excerpts > div {
    animation: pop 0.4s ease-out backwards;
  }
  .excerpts > div:nth-child(2) {
    animation-delay: 0.12s;
  }
  .excerpts > div:nth-child(3) {
    animation-delay: 0.24s;
  }
  @keyframes pop {
    from {
      opacity: 0;
      translate: 0 0.8em;
    }
  }
}
</style>
