<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useColorMode, useMediaQuery } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { useRoute } from 'vue-router'
import { useToast } from '@/composables/useToast'
import { useI18n } from 'vue-i18n'
import Sidebar from '@/components/common/Sidebar.vue'
import { initializeAppRuntime } from '@/bootstrap/app-initialization'
import { initPreferencesSync } from '@/composables/usePreferencesSync'
import { resolvePageTransitionKey } from '@/routes/page-transition-key'
import { useBrowserRuntimeService } from '@/services/browser-runtime/service'
import { initServices } from '@/services/registry'
import { reportError } from '@/services/log-report'
import { useLayoutStore } from '@/stores/layout'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'
import { StartupLoading, UiButton, UiIcon } from '@/components/UI'
import { PLATFORM_CAPABILITIES } from '@/utils/platform-capabilities'
import WebSettingsModal from './components/settings/WebSettingsModal.vue'

const { t } = useI18n()
const toast = useToast()
const onUnsaved = (retry: () => void) =>
  toast.fail(t('common.saveFailed'), {
    actions: [{ label: t('common.retry'), onClick: retry }],
    duration: 6000,
  })
const route = useRoute()
const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()
const layoutStore = useLayoutStore()
const { isInitialized, sessions } = storeToRefs(sessionStore)
const initError = ref<string | null>(null)
const pageTransitionKey = computed(() => resolvePageTransitionKey(route))
const shouldShowSidebar = computed(() => route.path !== '/' || sessions.value.length > 0)
const isNarrowViewport = useMediaQuery('(max-width: 767px)')
const useSessionDrawer = computed(
  () => isNarrowViewport.value && (route.name === 'group-chat' || route.name === 'private-chat')
)

watch(
  [isNarrowViewport, () => route.path],
  ([isNarrow]) => {
    if (isNarrow) layoutStore.isSidebarCollapsed = true
  },
  { immediate: true }
)

useColorMode({
  emitAuto: true,
  initialValue: 'light',
})

const tooltip = { delayDuration: 100 }
const toaster = {
  position: 'top-center' as const,
  ui: { viewport: 'max-md:top-[calc(62px+env(safe-area-inset-top))]' },
  progress: false,
  duration: 2000,
}

let initInProgress = false

async function initializeApp() {
  if (initInProgress || isInitialized.value) return
  initInProgress = true
  initError.value = null

  try {
    await initializeAppRuntime({
      capabilities: PLATFORM_CAPABILITIES,
      initializeServices: () => initServices(),
      checkBrowserCapabilities: () => useBrowserRuntimeService().checkCapabilities(),
      initializePreferences: () => initPreferencesSync({ onUnsaved }),
      initializeLocale: () => settingsStore.initLocale(),
      loadSessions: () => sessionStore.loadSessions({ throwOnError: true }),
    })
  } catch (error) {
    console.error('Web WASM application initialization failed', error)
    initError.value =
      error instanceof Error && 'code' in error && error.code === 'OPFS_WORKSPACE_BUSY'
        ? t('common.webWasmWorkspaceBusy')
        : error instanceof Error
          ? error.message
          : String(error)
    reportError(initError.value, error instanceof Error ? error.stack : undefined)
  } finally {
    initInProgress = false
  }
}

onMounted(() => {
  void initializeApp()
})
</script>

<template>
  <UApp :tooltip="tooltip" :toaster="toaster">
    <div class="relative flex h-dvh w-full overflow-hidden bg-page-bg dark:bg-page-dark">
      <template v-if="!isInitialized">
        <div class="flex h-full w-full items-center justify-center">
          <div v-if="initError" class="flex flex-col items-center justify-center gap-3 px-6 text-center">
            <UiIcon name="i-heroicons-exclamation-triangle" class="h-8 w-8 text-red-500" />
            <p class="text-sm text-gray-700 dark:text-gray-300">{{ t('common.initFailed') }}</p>
            <p class="max-w-sm text-xs text-gray-500">{{ initError }}</p>
            <UiButton size="sm" variant="soft" @click="initializeApp">
              {{ t('common.retry') }}
            </UiButton>
          </div>
          <StartupLoading v-else />
        </div>
      </template>
      <template v-else>
        <USlideover
          v-if="useSessionDrawer"
          :open="!layoutStore.isSidebarCollapsed"
          :title="t('browser.sessions.title')"
          side="left"
          :transition="false"
          :ui="{ content: 'w-72 max-w-full' }"
          @update:open="layoutStore.isSidebarCollapsed = !$event"
        >
          <template #content>
            <Sidebar :backend-features="false" insight-enabled settings-enabled />
          </template>
        </USlideover>
        <Sidebar v-else-if="shouldShowSidebar" :backend-features="false" insight-enabled settings-enabled />
        <main class="relative flex-1 overflow-hidden">
          <router-view v-slot="{ Component }">
            <Transition name="page-fade" mode="out-in">
              <component :is="Component" :key="pageTransitionKey" />
            </Transition>
          </router-view>
        </main>
        <WebSettingsModal />
      </template>
    </div>
  </UApp>
</template>

<style scoped>
.page-fade-enter-active,
.page-fade-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.page-fade-enter-from {
  opacity: 0;
  transform: translateY(10px);
}

.page-fade-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
</style>
