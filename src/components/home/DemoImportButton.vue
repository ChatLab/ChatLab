<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChatType } from '@/types/base'
import { getSessionRoute } from '@/routes/session'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'
import { getChatlabSiteLocalePath } from '@/utils/chatlabSiteLocale'
import { useImportService } from '@/services'
import { getSessionGapThreshold } from '@/composables/useUiConfig'

const { t } = useI18n()
const router = useRouter()
const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()
const isImporting = ref(false)
const stage = ref<'downloading' | 'importing'>('downloading')
const error = ref<string | null>(null)

async function handleImportViaService() {
  // Demo assets are available in Chinese and English; other interface locales use the English version.
  const demoLocale = getChatlabSiteLocalePath(settingsStore.locale) === 'cn' ? 'cn' : 'en'
  return useImportService().importDemo(
    demoLocale,
    (progress) => {
      stage.value = progress.stage
    },
    { sessionGapThreshold: getSessionGapThreshold() }
  )
}

async function handleImport() {
  isImporting.value = true
  error.value = null
  stage.value = 'downloading'

  try {
    const result = await handleImportViaService()

    if (result.success && result.groupSessionId) {
      await sessionStore.loadSessions()
      await router.push(getSessionRoute({ type: ChatType.GROUP, id: result.groupSessionId }))
    } else {
      error.value = result.error || t('home.demo.failed')
    }
  } catch (e) {
    error.value = String(e)
  } finally {
    isImporting.value = false
  }
}
</script>

<template>
  <div class="flex flex-col items-center gap-2">
    <UButton
      :trailing-icon="isImporting ? undefined : 'i-heroicons-chevron-right-20-solid'"
      :loading="isImporting"
      :disabled="isImporting"
      @click="handleImport"
    >
      {{
        isImporting
          ? stage === 'downloading'
            ? t('home.demo.downloading')
            : t('home.demo.importing')
          : t('home.demo.viewExample')
      }}
    </UButton>

    <p v-if="error" class="text-xs text-red-500 dark:text-red-400">
      {{ error }}
    </p>
  </div>
</template>
