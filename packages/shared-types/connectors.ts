export type ConnectorText = Record<string, string>
export type ConnectorValue = string | number | boolean

export interface ConnectorInfo {
  id: string
  version: string
  name: ConnectorText
  description?: ConnectorText
  author?: string
  iconUrl?: string
  platforms: string[]
  os: string[]
  permissions: string[]
  source: string
  checksum: string
  enabled?: boolean
}

export interface ConnectorField {
  key: string
  type: 'string' | 'secret' | 'number' | 'boolean' | 'select' | 'directory' | 'file' | 'info'
  label: ConnectorText
  description?: ConnectorText
  placeholder?: ConnectorText
  required?: boolean
  secret?: boolean
  defaultValue?: ConnectorValue
  options?: Array<{ value: string; label: ConnectorText }>
  visibleWhen?: { key: string; equals: ConnectorValue }
}

export interface ConnectorStep {
  flowId: string
  status: 'configure' | 'form' | 'confirm' | 'qrcode' | 'oauth' | 'done'
  fields: ConnectorField[]
  checks?: Array<{
    label: ConnectorText
    status: 'pass' | 'warn' | 'fail'
    message?: ConnectorText
    actionHint?: ConnectorText
  }>
  blocked?: boolean
  title?: ConnectorText
  description?: ConnectorText
  qrData?: string
  pollIntervalMs?: number
  authorizeUrl?: string
  suggestedName?: string
}

export interface ConnectorChat {
  id: string
  name: string
  type: 'group' | 'private'
  platform: string
}

export interface ConnectorChatPage {
  sessions: ConnectorChat[]
  page?: { hasMore: boolean; nextCursor?: string }
}
