<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  ConnectorInfo,
  ConnectorField,
  ConnectorStep,
  ConnectorValue,
  ConnectorChat,
  ConnectorChatPage,
} from '@openchatlab/shared-types'
import {
  useConnectorStore,
  connectorText,
  connectorRequest,
  sourcePath,
  type ConnectedSource,
} from '@/stores/connectors'
import { useApiServerStore } from '@/stores/apiServer'
import { useSessionStore } from '@/stores/session'
import { reportError } from '@/services/log-report'

const props = defineProps<{ plugin: ConnectorInfo; initialSource?: ConnectedSource }>()
const emit = defineEmits<{ close: [] }>()
const { t, te, locale } = useI18n()
const store = useConnectorStore()
const sessionStore = useSessionStore()
const apiServerStore = useApiServerStore()
const api = '/connectors/' + props.plugin.id + '/'
const view = ref<'setup' | 'select' | 'manage' | 'disconnect'>(props.initialSource ? 'manage' : 'setup')
const step = shallowRef<ConnectorStep>()
const values = ref<Record<string, ConnectorValue>>({})
const busy = ref(false)
const error = ref('')
const name = ref(props.initialSource?.name || '')
const sourceId = ref(props.initialSource?.id)
const source = computed(() => store.sources.find((s) => s.id === sourceId.value))
const frequency = ref(
  props.initialSource?.syncMode === 'scheduled' ? props.initialSource.intervalMinutes : props.initialSource ? 0 : -1
)
const frequencies = computed(() => [
  ...(source.value ? [] : [{ label: t('settings.connectors.once'), value: -1 }]),
  { label: t('settings.connectors.manual'), value: 0 },
  ...[...new Set([5, 15, 60, source.value?.intervalMinutes ?? 15])].map((value) => ({
    label: t('settings.connectors.every', { minutes: value }),
    value,
  })),
])
const keyword = ref('')
const category = ref('all')
const chats = ref<ConnectorChat[]>([])
const selected = ref(new Map<string, string>())
const next = ref<string>()
const running = ref(false)
const progress = ref<{ sessionName: string; current: number }>()
const active = computed(() => running.value || !!progress.value)
let poll: ReturnType<typeof setTimeout> | undefined
let qr: ReturnType<typeof setTimeout> | undefined
let disposed = false

function reason(code: string) {
  const key = 'settings.connectors.errors.' + code
  return /^[A-Z_]+$/.test(code) && te(key) ? t(key) : t('settings.connectors.failed')
}

async function attempt(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = reason(e instanceof Error ? e.message : '')
    reportError('Connector request failed')
  } finally {
    busy.value = false
  }
}

function visible(field: ConnectorField) {
  return !field.visibleWhen || values.value[field.visibleWhen.key] === field.visibleWhen.equals
}
function submit() {
  return attempt(async () => {
    const previous = step.value
    const result = await connectorRequest<ConnectorStep>(
      api + (previous ? 'step' : 'start'),
      previous ? { flowId: previous.flowId, input: values.value } : { allowRun: true }
    )
    if (disposed) {
      if (!previous) await connectorRequest(api + 'cancel', { flowId: result.flowId })
      return
    }
    step.value = result
    values.value = Object.fromEntries(
      result.fields.map((f) => [f.key, f.defaultValue ?? (f.type === 'boolean' ? false : '')])
    )
    if (result.status === 'done') {
      name.value = result.suggestedName || ''
      await selectChats()
    } else if (result.status === 'qrcode') {
      qr = setTimeout(submit, result.pollIntervalMs)
    }
  })
}

async function selectChats() {
  view.value = 'select'
  if (source.value) {
    name.value = source.value.name
    frequency.value = source.value.syncMode === 'scheduled' ? source.value.intervalMinutes : 0
  }
  keyword.value = ''
  category.value = 'all'
  selected.value = new Map(source.value?.sessions.map((s) => [s.remoteSessionId, s.name]))
  chats.value = []
  next.value = undefined
  await discover()
}
async function discover(cursor?: string) {
  const page = await connectorRequest<ConnectorChatPage>(api + 'sessions', {
    flowId: step.value?.flowId,
    sourceId: sourceId.value,
    keyword: keyword.value.trim(),
    type: category.value,
    cursor,
  })
  const map = new Map((cursor ? chats.value : []).map((s) => [s.id, s]))
  for (const s of page.sessions) {
    if (category.value === 'all' || s.type === category.value) map.set(s.id, s)
  }
  chats.value = [...map.values()]
  next.value = page.page?.hasMore ? page.page.nextCursor : undefined
}
function toggle(item: ConnectorChat) {
  if (!selected.value.delete(item.id)) selected.value.set(item.id, item.name)
}

async function updateProgress() {
  if (disposed) return
  try {
    const list =
      await connectorRequest<Array<{ sourceId?: string; sessionName: string; current: number; done: boolean }>>(
        '/automation/sync-progress'
      )
    const id = sourceId.value ?? step.value?.flowId
    const before = progress.value
    progress.value = list.find((p) => p.sourceId === id && !p.done)
    if (sourceId.value && (before || !progress.value)) await store.loadSources()
  } catch {
    error.value = t('settings.connectors.failed')
  }
  if (!disposed && (running.value || sourceId.value)) poll = setTimeout(updateProgress, active.value ? 750 : 3000)
}

async function cancelSync() {
  const id = sourceId.value ?? step.value?.flowId
  if (!id) return
  try {
    await connectorRequest(sourcePath + '/' + id + '/cancel', {})
  } catch {
    error.value = t('settings.connectors.failed')
  }
}
function sync() {
  return attempt(async () => {
    running.value = true
    try {
      if (sourceId.value) await apiServerStore.preparePull(sourceId.value)
      await connectorRequest(sourcePath + '/' + sourceId.value + '/pull-all', {})
    } finally {
      running.value = false
      progress.value = undefined
      await apiServerStore.checkPullResults()
    }
  })
}

function apply() {
  return attempt(async () => {
    const settings = {
      intervalMinutes: frequency.value > 0 ? frequency.value : 15,
      syncMode: frequency.value > 0 ? 'scheduled' : 'manual',
      name: name.value.trim(),
    }
    if (source.value) {
      const ds = source.value
      const base = sourcePath + '/' + ds.id
      const add = [...selected.value]
        .filter(([id]) => !ds.sessions.some((s) => s.remoteSessionId === id))
        .map(([remoteSessionId, name]) => ({ remoteSessionId, name }))
      await connectorRequest(base, { ...settings, enabled: true }, 'PATCH')
      if (add.length) {
        await apiServerStore.preparePull(ds.id)
        await connectorRequest(base + '/sessions', { sessions: add })
      }
      for (const item of ds.sessions) {
        if (!selected.value.has(item.remoteSessionId))
          await connectorRequest(base + '/sessions/' + item.id, undefined, 'DELETE')
      }
    } else {
      const once = frequency.value === -1
      running.value = once
      if (once) void updateProgress()
      try {
        if (!once && step.value?.flowId) await apiServerStore.preparePull(step.value.flowId)
        const result = await connectorRequest<ConnectedSource>(api + 'connect', {
          flowId: step.value?.flowId,
          mode: once ? 'once' : settings.syncMode,
          ids: [...selected.value.keys()],
          intervalMinutes: settings.intervalMinutes,
          name: settings.name,
        })
        step.value = undefined
        if (once) {
          emit('close')
          return
        }
        sourceId.value = result.id
      } finally {
        running.value = false
        if (once) {
          clearTimeout(poll)
          progress.value = undefined
          // One-off sources are transient and have no persisted subscription result.
          await sessionStore.refreshSessionData(null)
        }
      }
    }
    view.value = 'manage'
    await store.loadSources()
    clearTimeout(poll)
    void updateProgress()
  })
}
function disconnect() {
  return attempt(async () => {
    await connectorRequest(sourcePath + '/' + sourceId.value, undefined, 'DELETE')
    await store.loadSources()
    close()
  })
}
function close() {
  if (running.value && !sourceId.value) {
    void cancelSync()
    return
  }
  emit('close')
}
onMounted(() => {
  if (sourceId.value) void updateProgress()
  else void submit()
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(qr)
  clearTimeout(poll)
  if (!step.value) return
  if (running.value) void cancelSync()
  else
    void connectorRequest(api + 'cancel', { flowId: step.value.flowId }).catch(() =>
      reportError('Could not cancel connector setup')
    )
})
</script>
<template>
  <UModal
    open
    :title="connectorText(plugin.name, locale)"
    :description="source?.name || t('settings.connectors.connect')"
    :ui="{ content: 'z-[101]', overlay: 'z-[100]' }"
    :dismissible="!running"
    :close="!running"
    @update:open="!$event && close()"
  >
    <template #body>
      <div class="space-y-4 text-sm">
        <template v-if="view === 'setup' && step">
          <div
            v-for="(check, i) in step.checks"
            :key="i"
            :class="check.status === 'fail' ? 'text-error' : check.status === 'warn' ? 'text-warning' : 'text-muted'"
          >
            {{ connectorText(check.label, locale) }} {{ connectorText(check.message, locale) }}
            {{ connectorText(check.actionHint, locale) }}
          </div>
          <h4 v-if="step.title" class="font-medium">{{ connectorText(step.title, locale) }}</h4>
          <p v-if="step.description" class="text-muted">{{ connectorText(step.description, locale) }}</p>
          <template v-if="step.qrData">
            <img
              v-if="/^data:image\/png;base64,/i.test(step.qrData)"
              class="mx-auto size-52"
              :src="step.qrData"
              :alt="connectorText(step.title, locale)"
            />
            <p v-else class="break-all">{{ step.qrData }}</p>
          </template>
          <a
            v-if="step.authorizeUrl"
            :href="step.authorizeUrl"
            rel="noreferrer noopener"
            target="_blank"
            class="block break-all text-primary underline"
          >
            {{ step.authorizeUrl }}
          </a>
          <div v-for="field in step.fields.filter(visible)" :key="field.key" class="space-y-1.5">
            <label class="block text-sm">
              {{ connectorText(field.label, locale) }}{{ field.required ? ' *' : '' }}
            </label>
            <p v-if="field.description" class="text-xs text-muted">{{ connectorText(field.description, locale) }}</p>
            <USelect
              v-if="field.type === 'select'"
              :items="field.options?.map((o) => ({ value: o.value, label: connectorText(o.label, locale) })) ?? []"
              :model-value="String(values[field.key] || '') || undefined"
              class="w-full"
              :ui="{ content: 'z-[110]' }"
              @update:model-value="values[field.key] = String($event)"
            />
            <USwitch
              v-else-if="field.type === 'boolean'"
              :model-value="!!values[field.key]"
              @update:model-value="values[field.key] = $event"
            />
            <UInput
              v-else-if="field.type !== 'info'"
              class="w-full"
              :type="field.secret ? 'password' : field.type === 'number' ? 'number' : 'text'"
              autocomplete="off"
              :model-value="String(values[field.key] ?? '')"
              :placeholder="connectorText(field.placeholder, locale)"
              @update:model-value="
                values[field.key] = field.type === 'number' && $event !== '' ? Number($event) : String($event)
              "
              @keydown.enter="submit"
            />
          </div>
        </template>
        <template v-if="view === 'select'">
          <div class="flex gap-2">
            <UInput
              v-model="keyword"
              class="min-w-0 flex-1"
              :placeholder="t('settings.api.dataSources.discovery.searchPlaceholder')"
              @keydown.enter="attempt(() => discover())"
            />
            <USelect
              v-model="category"
              :ui="{ content: 'z-[110]' }"
              :items="[
                { value: 'all', label: t('settings.api.dataSources.discovery.typeAll') },
                { value: 'private', label: t('settings.api.dataSources.discovery.typePrivate') },
                { value: 'group', label: t('settings.api.dataSources.discovery.typeGroup') },
              ]"
              @update:model-value="attempt(() => discover())"
            />
            <UButton variant="soft" :disabled="busy" @click="attempt(() => discover())">
              {{ t('settings.api.dataSources.discovery.search') }}
            </UButton>
          </div>
          <div class="max-h-60 overflow-y-auto rounded-lg border border-default p-1">
            <button
              v-for="item in chats"
              :key="item.id"
              class="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-elevated"
              :disabled="busy"
              role="checkbox"
              :aria-checked="selected.has(item.id)"
              @click="toggle(item)"
            >
              <UIcon
                :name="selected.has(item.id) ? 'i-heroicons-check-circle-solid' : 'i-heroicons-stop'"
                class="size-5 shrink-0"
                :class="selected.has(item.id) ? 'text-primary' : 'text-muted'"
              />
              <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
              <span class="text-xs text-muted">
                {{
                  t(
                    item.type === 'group'
                      ? 'settings.api.dataSources.discovery.typeGroup'
                      : 'settings.api.dataSources.discovery.typePrivate'
                  )
                }}
              </span>
            </button>
            <p v-if="!chats.length && !busy" class="p-4 text-center text-muted">
              {{ t('settings.api.dataSources.discovery.found', { count: 0 }) }}
            </p>
            <UButton v-if="next" variant="ghost" :disabled="busy" @click="attempt(() => discover(next))">
              {{ t('settings.api.dataSources.discovery.loadMore') }}
            </UButton>
          </div>
          <UInput
            v-if="frequency !== -1"
            v-model="name"
            class="w-full"
            :placeholder="t('settings.api.dataSources.form.name')"
          />
          <USelect v-model="frequency" :items="frequencies" :ui="{ content: 'z-[110]' }" class="w-full" />
          <p v-if="frequency > 0" class="text-xs text-muted">{{ t('settings.connectors.runtime') }}</p>
        </template>
        <template v-if="view === 'manage' && source">
          <div class="flex items-center justify-between gap-2">
            <span>
              {{ t('settings.connectors.count', { count: source.sessions.length }) }} ·
              {{
                source.syncMode === 'manual'
                  ? t('settings.connectors.manual')
                  : t('settings.connectors.every', { minutes: source.intervalMinutes })
              }}
            </span>
            <UButton size="sm" variant="soft" :disabled="busy || active" @click="attempt(selectChats)">
              {{ t('settings.connectors.edit') }}
            </UButton>
          </div>
          <div class="max-h-64 divide-y divide-default overflow-y-auto">
            <div
              v-for="session in source.sessions"
              :key="session.id"
              class="flex items-center justify-between gap-2 py-2"
            >
              <span class="truncate">{{ session.name }}</span>
              <span v-if="session.lastStatus === 'error'" class="text-right text-xs text-error">
                {{ reason(session.lastError) }}
              </span>
              <span v-else-if="session.lastPullAt" class="shrink-0 text-xs text-muted">
                {{ new Date(session.lastPullAt * 1000).toLocaleString(locale) }} · +{{ session.lastNewMessages }}
              </span>
              <span v-else class="text-xs text-muted">{{ t('settings.connectors.pending') }}</span>
            </div>
          </div>
        </template>
        <p v-if="view === 'disconnect'">
          {{ t('settings.api.dataSources.deleteConfirm.message', { name: source?.name }) }}
        </p>
        <div v-if="active" class="flex items-center gap-1.5 text-primary">
          <UIcon name="i-heroicons-arrow-path" class="size-4 shrink-0 animate-spin" />
          <span class="truncate">{{ t('settings.api.dataSources.syncing') }} {{ progress?.sessionName }}</span>
          <span v-if="progress" class="shrink-0">+{{ progress.current }}</span>
        </div>
        <p v-else-if="busy" class="text-muted">{{ t('common.loading') }}</p>
        <p v-if="error" role="alert" class="text-error">{{ error }}</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <template v-if="active">
          <UButton color="neutral" variant="outline" @click="cancelSync">
            {{ t('settings.connectors.cancelSync') }}
          </UButton>
        </template>
        <template v-else-if="view === 'manage'">
          <UButton color="error" variant="ghost" class="mr-auto" :disabled="busy" @click="view = 'disconnect'">
            {{ t('settings.connectors.disconnect') }}
          </UButton>
          <UButton :loading="busy" @click="sync">
            {{
              t(source?.sessions.some((s) => s.lastStatus === 'error') ? 'common.retry' : 'settings.connectors.sync')
            }}
          </UButton>
        </template>
        <template v-else-if="view === 'disconnect'">
          <UButton color="neutral" variant="ghost" @click="view = 'manage'">{{ t('common.cancel') }}</UButton>
          <UButton color="error" :loading="busy" @click="disconnect">{{ t('settings.connectors.disconnect') }}</UButton>
        </template>
        <template v-else>
          <UButton color="neutral" variant="ghost" @click="close">{{ t('common.cancel') }}</UButton>
          <UButton v-if="view === 'select'" :loading="busy" :disabled="!selected.size" @click="apply">
            {{ t(source ? 'common.save' : 'settings.connectors.import') }} ({{ selected.size }})
          </UButton>
          <UButton
            v-else-if="step?.status !== 'qrcode' || error"
            :disabled="step?.blocked"
            :loading="busy"
            @click="submit"
          >
            {{ t(error ? 'common.retry' : step?.status === 'confirm' ? 'common.confirm' : 'settings.connectors.next') }}
          </UButton>
        </template>
      </div>
    </template>
  </UModal>
</template>
