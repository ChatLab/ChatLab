<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ConnectorInfo } from '@openchatlab/shared-types'
import { useConnectorStore, connectorText, connectorRequest, type ConnectedSource } from '@/stores/connectors'
import { reportError } from '@/services/log-report'
import ConnectorWizard from './ConnectorWizard.vue'

const props = defineProps<{ settings?: boolean; active?: boolean }>()
const { t, te, locale } = useI18n()
const store = useConnectorStore()
const input = ref<HTMLInputElement>()
const pending = shallowRef<File>()
const current = ref<ConnectorInfo>()
const source = ref<ConnectedSource>()
const view = ref<'preview' | 'installed' | 'uninstall' | 'account'>()
const error = ref('')
const busy = ref(false)
const rows = computed(() => {
  if (!props.settings && !props.active) return []
  return store.installed.map((plugin) => ({
    plugin,
    sources: store.sources.filter((s) => s.connectorId === plugin.id),
  }))
})
function label(plugin: ConnectorInfo) {
  return connectorText(plugin.name, locale.value)
}

async function perform(fn: () => Promise<void>) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    await fn()
  } catch (e) {
    const key = 'settings.connectors.errors.' + (e instanceof Error ? e.message : '')
    error.value = t(te(key) ? key : 'settings.connectors.failed')
    reportError('Connector management request failed')
  } finally {
    busy.value = false
  }
}
function close() {
  view.value = undefined
  pending.value = undefined
  error.value = ''
}
function connect(plugin: ConnectorInfo, ds?: ConnectedSource) {
  current.value = plugin
  source.value = ds
  error.value = ''
  view.value = 'account'
}
function select(event: Event) {
  const picker = event.target as HTMLInputElement
  if (picker.files?.[0]) void preview(picker.files[0])
  picker.value = ''
}
function upload(file: File, checksum?: string) {
  const data = new FormData()
  data.append('package', file)
  return connectorRequest<ConnectorInfo>(
    '/connectors/' + (checksum ? 'install?checksum=' + encodeURIComponent(checksum) : 'preview'),
    data
  )
}
function preview(file: File) {
  return perform(async () => {
    const info = await upload(file)
    pending.value = file
    current.value = info
    view.value = 'preview'
  })
}
function install() {
  return perform(async () => {
    current.value = await upload(pending.value!, current.value!.checksum)
    pending.value = undefined
    view.value = 'installed'
    await store.refresh()
  })
}
function uninstall() {
  return perform(async () => {
    await connectorRequest('/connectors/' + current.value!.id, undefined, 'DELETE')
    close()
    await store.refresh()
  })
}
function confirmUninstall(plugin: ConnectorInfo) {
  current.value = plugin
  view.value = 'uninstall'
  error.value = ''
}
onMounted(() => perform(store.refresh))
defineExpose({ preview })
</script>
<template>
  <div
    v-if="settings || rows.length || error || view"
    :class="settings ? 'space-y-3' : 'mx-auto w-full max-w-md space-y-4'"
  >
    <template v-if="settings">
      <input ref="input" type="file" hidden accept=".clb-plugin" @change="select" />
      <UButton
        icon="i-heroicons-arrow-up-tray"
        :disabled="!store.canInstall"
        :loading="busy && !view"
        @click="input?.click()"
      >
        {{ t('settings.connectors.fromLocal') }}
      </UButton>
      <p v-if="!busy && !store.canInstall && !error" class="text-xs text-muted">
        {{ t('settings.connectors.errors.LOCAL_ONLY') }}
      </p>
    </template>
    <p v-if="error && !view" role="alert" class="text-sm text-error">{{ error }}</p>

    <section
      v-for="{ plugin, sources } in rows"
      :key="plugin.id"
      class="divide-y divide-default text-sm"
      :class="
        settings
          ? 'rounded-xl border border-default bg-default/60 px-4'
          : 'rounded-3xl bg-white/80 px-5 shadow-elevated ring-1 ring-gray-900/[0.04] backdrop-blur-md dark:bg-card-dark dark:ring-white/[0.06]'
      "
    >
      <div class="flex items-center gap-3" :class="settings ? 'py-2.5' : 'py-4'">
        <img
          v-if="plugin.iconUrl"
          :src="plugin.iconUrl"
          alt=""
          class="shrink-0 rounded-md object-contain"
          :class="settings ? 'size-6' : 'size-8'"
        />
        <div
          v-else-if="!settings"
          class="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
        >
          <UIcon name="i-heroicons-puzzle-piece" class="size-5" />
        </div>
        <div class="min-w-0 flex-1 truncate" :class="{ 'text-base font-semibold': !settings }">
          {{ label(plugin) }}
          <span v-if="settings" class="ml-1 text-xs text-muted">v{{ plugin.version }}</span>
        </div>
        <UButton size="sm" variant="soft" :icon="settings ? undefined : 'i-heroicons-plus'" @click="connect(plugin)">
          {{ t('settings.connectors.connect') }}
        </UButton>
        <UButton
          v-if="settings && store.canInstall"
          color="neutral"
          size="sm"
          variant="ghost"
          @click="confirmUninstall(plugin)"
        >
          {{ t('settings.connectors.uninstall') }}
        </UButton>
      </div>
      <div v-for="ds in sources" :key="ds.id" class="flex items-center gap-3" :class="settings ? 'py-2.5' : 'py-4'">
        <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
          <span class="truncate" :class="{ 'mb-1 w-full font-medium': !settings }">{{ ds.name || ds.accountKey }}</span>
          <span class="text-xs text-muted">
            {{ t('settings.connectors.count', { count: ds.sessions.length }) }} ·
            {{
              !ds.enabled
                ? t('settings.api.dataSources.disabled')
                : ds.syncMode === 'manual'
                  ? t('settings.connectors.manual')
                  : t('settings.connectors.every', { minutes: ds.intervalMinutes })
            }}
          </span>
          <span v-if="ds.sessions.some((s) => s.lastStatus === 'error')" class="text-xs text-error">
            {{ t('settings.connectors.syncError') }}
          </span>
        </div>
        <UButton
          size="sm"
          color="neutral"
          :variant="settings ? 'outline' : 'ghost'"
          :trailing-icon="settings ? undefined : 'i-heroicons-chevron-right'"
          @click="connect(plugin, ds)"
        >
          {{ t('settings.connectors.manage') }}
        </UButton>
      </div>
    </section>

    <ConnectorWizard v-if="view === 'account' && current" :plugin="current" :initial-source="source" @close="close" />
    <UModal
      v-else-if="view && current"
      open
      :dismissible="!busy"
      :close="!busy"
      :ui="{ content: 'z-[101]', overlay: 'z-[100]' }"
      :title="t('settings.connectors.' + view)"
      @update:open="!$event && close()"
    >
      <template #body>
        <div class="space-y-3 text-sm">
          <div class="flex items-center gap-2">
            <img v-if="current.iconUrl" :src="current.iconUrl" class="size-8 rounded-lg object-contain" alt="" />
            <strong class="break-all">{{ label(current) }}</strong>
            <span class="text-muted">v{{ current.version }}</span>
          </div>
          <template v-if="view === 'preview'">
            <p v-if="current.description" class="break-words">{{ connectorText(current.description, locale) }}</p>
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 break-all">
              <dt class="text-muted">{{ t('settings.connectors.source') }}</dt>
              <dd>
                {{ pending?.name }}
                <span v-if="current.author">· {{ current.author }}</span>
              </dd>
              <dt class="text-muted">{{ t('settings.connectors.platform') }}</dt>
              <dd>{{ current.platforms.join(', ') }} · {{ current.os.join(', ') }}</dd>
              <dt class="text-muted">{{ t('settings.connectors.permissions') }}</dt>
              <dd>
                {{
                  current.permissions
                    .map((p) => t('settings.connectors.permission.' + p.replace('.', '_')))
                    .join(', ') || '—'
                }}
              </dd>
            </dl>
            <p class="rounded-lg bg-warning/10 p-3 text-warning">{{ t('settings.connectors.risk') }}</p>
          </template>
          <p v-if="view === 'uninstall'">{{ t('settings.connectors.keep') }}</p>
          <p v-if="error" role="alert" class="text-error">{{ error }}</p>
        </div>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" :disabled="busy" @click="close">
            {{ t(view === 'installed' ? 'settings.connectors.later' : 'common.cancel') }}
          </UButton>
          <UButton v-if="view === 'preview'" :loading="busy" @click="install">
            {{ t('settings.connectors.install') }}
          </UButton>
          <UButton v-else-if="view === 'uninstall'" color="error" :loading="busy" @click="uninstall">
            {{ t('settings.connectors.uninstall') }}
          </UButton>
          <UButton v-else :disabled="busy" @click="connect(current)">{{ t('settings.connectors.connect') }}</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
