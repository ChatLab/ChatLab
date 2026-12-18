import type { ConnectorStep, ConnectorField, ConnectorValue } from '@openchatlab/shared-types'
import { ConnectorError, isRecord, isText, localized } from './manifest'
import type { ConnectorService } from './connector-service'
import type { ConnectorOptions } from './stdio-client'

export interface SetupState {
  context: Required<ConnectorOptions>['context']
  step: ConnectorStep
  stepId?: string
  accountKey?: string
}

function invalid(): never {
  throw new ConnectorError('PROTOCOL_ERROR')
}
function scalar(value: unknown): value is ConnectorValue {
  return (
    typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
  )
}

// Only host-rendered controls cross the boundary. Secret defaults and arbitrary plugin properties stay out.
function fields(raw: unknown, preflight: Record<string, unknown> = {}): ConnectorField[] {
  if (!Array.isArray(raw)) return invalid()
  const keys = new Set<string>()
  return raw.map((item) => {
    if (
      !isRecord(item) ||
      !isText(item.key) ||
      Object.hasOwn(Object.prototype, item.key) ||
      keys.has(item.key) ||
      !localized(item.label)
    )
      return invalid()
    keys.add(item.key)
    const type = item.type as ConnectorField['type']
    if (!['string', 'secret', 'number', 'boolean', 'select', 'file', 'directory', 'info'].includes(type))
      return invalid()
    const secret = type === 'secret' || item.secret === true
    const options =
      isText(item.dynamicOptionsKey) && isRecord(preflight.dynamicOptions)
        ? preflight.dynamicOptions[item.dynamicOptionsKey]
        : item.options
    const suggested = isRecord(preflight.suggestedConfig) ? preflight.suggestedConfig[item.key] : undefined
    const initial = suggested ?? item.defaultValue
    const condition = item.visibleWhen
    return {
      key: item.key,
      type,
      secret,
      label: item.label,
      required: item.required === true,
      description: localized(item.description) ? item.description : undefined,
      placeholder: localized(item.placeholder) ? item.placeholder : undefined,
      defaultValue: !secret && scalar(initial) ? initial : undefined,
      visibleWhen:
        isRecord(condition) && isText(condition.key) && scalar(condition.equals)
          ? { key: condition.key, equals: condition.equals }
          : undefined,
      options: Array.isArray(options)
        ? options.map((option) => {
            if (!isRecord(option) || !isText(option.value) || !localized(option.label)) return invalid()
            return { value: option.value, label: option.label }
          })
        : undefined,
    }
  })
}

export async function startSetup(service: ConnectorService, flowId: string): Promise<ConnectorStep> {
  const result: Record<string, unknown> = service.pkg.preflight
    ? await service.preflight()
    : { status: 'ready', checks: [] }
  if (!Array.isArray(result.checks)) return invalid()
  const checks: NonNullable<ConnectorStep['checks']> = result.checks.map((item) => {
    if (
      !isRecord(item) ||
      !localized(item.label) ||
      (item.status !== 'pass' && item.status !== 'warn' && item.status !== 'fail')
    )
      return invalid()
    return {
      label: item.label,
      status: item.status,
      message: localized(item.message) ? item.message : undefined,
      actionHint: localized(item.actionHint) ? item.actionHint : undefined,
    }
  })
  const form = fields(service.pkg.fields ?? [], result)
  if (!service.pkg.setup && !form.some((f) => f.key === 'accountKey' && !f.secret))
    form.unshift({
      key: 'accountKey',
      type: 'string',
      required: true,
      label: { 'en-US': 'Account ID', 'zh-CN': '账号 ID', 'zh-TW': '帳號 ID', 'ja-JP': 'アカウント ID' },
    })
  return {
    flowId,
    status: 'configure',
    fields: form,
    checks,
    blocked: result.status !== 'ready' || checks.some((c) => c.status === 'fail'),
  }
}

export async function advanceSetup(
  service: ConnectorService,
  state: SetupState,
  values: unknown
): Promise<ConnectorStep> {
  const { context, step } = state
  const { flowId } = step
  if (step.blocked || state.accountKey || !isRecord(values)) throw new ConnectorError('CONFIG_INVALID')
  const first = step.status === 'configure'
  const input: Record<string, ConnectorValue> = {}
  for (const field of step.fields) {
    const { key, visibleWhen } = field
    if (field.type === 'info' || (visibleWhen && values[visibleWhen.key] !== visibleWhen.equals)) continue
    const value = values[key] ?? field.defaultValue
    if ((value === undefined || value === '') && !field.required) continue
    if (
      !scalar(value) ||
      (field.required && typeof value === 'string' && !value.trim()) ||
      (field.type === 'select' && !field.options?.some((option) => option.value === value)) ||
      (field.type === 'number'
        ? typeof value !== 'number'
        : field.type === 'boolean'
          ? typeof value !== 'boolean'
          : typeof value !== 'string')
    )
      throw new ConnectorError('CONFIG_INVALID')
    input[key] = value
  }
  if (first) {
    context.config = {}
    context.secrets = {}
    for (const field of step.fields) {
      if (!Object.hasOwn(input, field.key)) continue
      if (field.secret) context.secrets[field.key] = String(input[field.key])
      else context.config[field.key] = input[field.key]
    }
  }
  const result: Record<string, unknown> = service.pkg.setup
    ? await service.setupStep({
        stepId: state.stepId,
        flowId,
        action: first ? 'start' : step.status === 'qrcode' ? 'poll' : 'submit',
        input,
      })
    : { status: 'done', accountKey: context.config.accountKey }
  if (result.status === 'done') {
    if (!isText(result.accountKey) || result.accountKey.includes('\0')) throw new ConnectorError('CONFIG_INVALID')
    if (result.secretsPatch !== undefined) {
      if (!isRecord(result.secretsPatch) || !Object.values(result.secretsPatch).every((v) => typeof v === 'string'))
        return invalid()
      context.secrets = { ...context.secrets, ...(result.secretsPatch as Record<string, string>) }
    }
    state.accountKey = result.accountKey
    context.config = {
      ...context.config,
      ...(isRecord(result.configPatch) ? result.configPatch : {}),
      accountKey: result.accountKey,
    }
    return {
      flowId,
      status: 'done',
      fields: [],
      suggestedName: isText(result.suggestedName) ? result.suggestedName : result.accountKey,
    }
  }
  if (!isText(result.stepId) || !localized(result.title)) return invalid()
  const common = {
    flowId,
    title: result.title,
    description: localized(result.description) ? result.description : undefined,
  }
  const status = result.status
  let next: ConnectorStep
  if (status === 'form' || status === 'confirm')
    next = { ...common, status, fields: status === 'form' ? fields(result.fields) : [] }
  else if (status === 'qrcode' && isText(result.qrData)) {
    next = {
      ...common,
      status,
      fields: [],
      qrData: result.qrData,
      pollIntervalMs: Math.max(1000, Number(result.pollIntervalMs) || 2000),
    }
  } else if (
    status === 'oauth' &&
    isText(result.authorizeUrl) &&
    URL.canParse(result.authorizeUrl) &&
    new URL(result.authorizeUrl).protocol === 'https:'
  ) {
    next = {
      ...common,
      status,
      authorizeUrl: result.authorizeUrl,
      fields: [
        {
          key: 'code',
          type: 'secret',
          secret: true,
          required: true,
          label: { 'en-US': 'Authorization code', 'zh-CN': '授权码', 'zh-TW': '授權碼', 'ja-JP': '認証コード' },
        },
      ],
    }
  } else return invalid()
  state.stepId = result.stepId
  return next
}
