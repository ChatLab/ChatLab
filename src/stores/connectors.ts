import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { ConnectorInfo, ConnectorText } from '@openchatlab/shared-types'
import type { DataSource } from './apiServer'
import { fetchWithAuth } from '@/services/utils/http'

export interface ConnectedSource extends Omit<DataSource, 'baseUrl' | 'token'> {
  connectorId: string
  accountKey: string
  syncMode: 'scheduled' | 'manual'
}

export const sourcePath = '/automation/data-sources'

export function connectorText(value: ConnectorText | undefined, locale: string) {
  return value?.[locale] || value?.['en-US'] || value?.['zh-CN'] || ''
}

// Use the same authenticated transport for the internal desktop server and CLI Web.
export async function connectorRequest<T = unknown>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST'
): Promise<T> {
  const multi = body instanceof FormData
  const response = await fetchWithAuth('/_web' + path, {
    method,
    headers: multi ? { 'X-ChatLab-Connector': '1' } : body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: multi ? body : JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok || result?.success === false)
    throw new Error(typeof result?.error === 'string' ? result.error : 'CONNECTOR_FAILED')
  return result
}

export const useConnectorStore = defineStore('connectors', () => {
  const installed = ref<ConnectorInfo[]>([])
  const sources = ref<ConnectedSource[]>([])
  const canInstall = ref(false)
  async function loadSources() {
    sources.value = installed.value.length
      ? await connectorRequest<ConnectedSource[]>(sourcePath + '?kind=connector')
      : []
  }
  async function refresh() {
    const data = await connectorRequest<{ connectors: ConnectorInfo[]; canInstall: boolean }>('/connectors')
    installed.value = data.connectors.filter((item) => item.enabled)
    canInstall.value = data.canInstall
    await loadSources()
  }
  return { installed, sources, canInstall, refresh, loadSources }
})
