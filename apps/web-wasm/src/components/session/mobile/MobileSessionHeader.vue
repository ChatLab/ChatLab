<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import logo from '@/assets/images/logo.svg'
import ImportArea from '@/components/import/ImportArea.vue'
import { useImportStore } from '@/stores/import'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import type { AnalysisSession } from '@/types/base'

const props = defineProps<{ session: AnalysisSession }>()
const analysis = defineModel<boolean>('analysis', { required: true })
const music = defineModel<boolean>('music')
const { t, locale } = useI18n()
const sessionStore = useSessionStore()
const layout = useLayoutStore()
const router = useRouter()
const choosing = ref(false)
const importing = ref(false)
const importStore = useImportStore()
const importArea = ref<InstanceType<typeof ImportArea> | null>(null)

watch(importArea, (area) => area?.openFileDialog(), { flush: 'post' })

function choose(item: AnalysisSession) {
  choosing.value = false
  if (item.id === props.session.id) return
  void router.push({
    name: item.type === 'private' ? 'private-chat' : 'group-chat',
    params: { id: item.id },
  })
}
function add() {
  choosing.value = false
  importing.value = true
}

function manage() {
  choosing.value = false
  layout.toggleSidebar()
}
</script>

<template>
  <header class="mobile-header" :class="analysis ? 'bg-white dark:bg-page-dark' : 'report-header'">
    <button
      type="button"
      class="flex min-w-0 items-center gap-1.5 font-semibold"
      aria-haspopup="dialog"
      :aria-expanded="choosing"
      @click="choosing = true"
    >
      <img :src="logo" alt="" class="size-[22px] shrink-0" />
      <span class="truncate">{{ session.name }}</span>
      <UIcon name="i-heroicons-chevron-down" class="size-4 shrink-0" />
    </button>
    <button
      v-if="!analysis"
      type="button"
      class="ml-auto grid size-11 shrink-0 place-items-center"
      :aria-label="t('browser.report.music')"
      :aria-pressed="!!music"
      @click="music = !music"
    >
      <UIcon :name="music ? 'i-heroicons-speaker-wave' : 'i-heroicons-speaker-x-mark'" class="size-5" />
    </button>
    <button
      type="button"
      class="grid size-11 shrink-0 place-items-center"
      :class="{ 'ml-auto': analysis }"
      :aria-label="t('browser.report.add')"
      aria-haspopup="dialog"
      @click="add"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" class="size-[23px]">
        <circle cx="12" cy="12" r="9.2" />
        <path d="M12 7.6v8.8M7.6 12h8.8" />
      </svg>
    </button>
    <button
      type="button"
      class="switch-view flex shrink-0 items-center gap-1.5 text-sm font-semibold"
      :aria-description="analysis ? t('browser.report.previewHint') : undefined"
      @click="analysis = !analysis"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" class="size-5">
        <path v-if="analysis" d="M12 6C9 3 4 4 2 5v14q6-2 10 1 4-3 10-1V5c-3-1-7-2-10 1v14" />
        <path v-else d="M4 19V11m7 8V4m7 15V8" stroke-width="3" />
      </svg>
      {{ t(analysis ? 'browser.report.title' : 'browser.report.analysis') }}
    </button>
  </header>

  <UModal
    v-model:open="choosing"
    :title="t('browser.report.switch')"
    :ui="{
      content:
        'top-[calc(58px+env(safe-area-inset-top))] -translate-y-0 w-[93vw] max-w-md max-h-[calc(100dvh-84px-env(safe-area-inset-top))] rounded-[20px] divide-none',
      header: 'min-h-12 py-1 px-5',
      body: 'p-2 pt-0 sm:p-2',
      footer: 'px-4 py-2 justify-between',
    }"
  >
    <template #body>
      <button
        v-for="item in sessionStore.sessions"
        :key="item.id"
        type="button"
        class="flex w-full items-center gap-3 rounded-[14px] p-3 text-left aria-current:bg-primary-50 dark:aria-current:bg-primary-500/10"
        :aria-current="item.id === session.id ? 'true' : undefined"
        @click="choose(item)"
      >
        <span
          class="grid size-10 shrink-0 place-items-center overflow-hidden font-semibold"
          :class="
            item.type === 'group'
              ? 'rounded-xl bg-amber-100 text-amber-900'
              : 'rounded-full bg-indigo-100 text-indigo-900'
          "
        >
          <img
            v-if="item.memberAvatar || item.groupAvatar"
            :src="item.memberAvatar || item.groupAvatar || ''"
            alt=""
            class="size-full object-cover"
          />
          <template v-else>{{ Array.from(item.name)[0] }}</template>
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[15px] font-semibold">{{ item.name }}</span>
          <span class="block truncate text-xs text-muted">
            {{ t(item.type === 'group' ? 'browser.sessions.group' : 'browser.sessions.private') }} ·
            {{ t('browser.sessions.messages', { count: item.messageCount.toLocaleString(locale) }, item.messageCount) }}
          </span>
        </span>
        <UIcon v-if="item.id === session.id" name="i-heroicons-check" class="size-5 shrink-0 text-primary-500" />
      </button>
    </template>
    <template #footer>
      <UButton variant="ghost" color="neutral" class="min-h-11" icon="i-heroicons-bars-3" @click="manage">
        {{ t('layout.manage') }}
      </UButton>
      <UButton variant="ghost" class="min-h-11" icon="i-heroicons-plus" @click="add">
        {{ t('browser.report.add') }}
      </UButton>
    </template>
  </UModal>

  <USlideover
    v-model:open="importing"
    side="bottom"
    :title="t('browser.report.add')"
    :dismissible="!importStore.isBusy"
    :close="!importStore.isBusy"
    :ui="{ content: 'rounded-t-3xl max-h-[90dvh]', body: 'pb-[calc(20px+env(safe-area-inset-bottom))]' }"
  >
    <template #body>
      <ImportArea
        ref="importArea"
        :backend-features="false"
        class="[&_.min-w-80]:min-w-0"
        @cancel.capture="importing = false"
      />
    </template>
  </USlideover>
</template>

<style scoped>
.mobile-header {
  display: flex;
  align-items: center;
  gap: 2px;
  color: light-dark(#26233e, #fff1ed);
  flex: none;
  padding: calc(8px + env(safe-area-inset-top)) 4vw 8px 5vw;
  z-index: 5;
}
.report-header:has(+ .annual .active:not(.cover)) {
  color: #29223f;
}
.report-header:has(
  + .annual
    :is(
      .hush,
      .talk,
      .night,
      .history,
      .ticket.private,
      .rhythm:not(.private),
      .replies,
      .letters,
      .media,
      .topics:not(.private),
      .newYear,
      .folded
    ).active
) {
  color: #fff8ec;
}
.mobile-header button {
  min-height: 44px;
  -webkit-tap-highlight-color: transparent;
}
@media (prefers-reduced-motion: no-preference) {
  .report-header:has(+ .annual .moving) {
    transition: color 0.25s 0.28s;
  }
  .report-header {
    animation: show-controls 0.3s 0.7s ease-out backwards;
  }
}
@keyframes show-controls {
  from {
    opacity: 0;
  }
}
.mobile-header button:active {
  opacity: 0.7;
}
.mobile-header svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.switch-view:before {
  content: '';
  height: 15px;
  width: 1px;
  background: currentColor;
  opacity: 0.23;
  margin-right: 5px;
}
</style>
