import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PreferencesManager } from './preferences'

function createTempSystemDir(): string {
  return mkdtempSync(join(tmpdir(), 'chatlab-preferences-'))
}

function readPreferencesFile(systemDir: string): any {
  return JSON.parse(readFileSync(join(systemDir, 'preferences.json'), 'utf-8'))
}

test('refuses to overwrite unreadable preferences and recovers in the same process', (t) => {
  const dir = createTempSystemDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manager = new PreferencesManager(dir)
  const file = manager.getFilePath()
  writeFileSync(file, '{invalid')
  assert.deepEqual(manager.load().pinnedSessionIds, [])
  assert.equal(manager.save({ pinnedSessionIds: ['p'] }).success, false)
  assert.equal(readFileSync(file, 'utf8'), '{invalid')
  writeFileSync(file, JSON.stringify({ customKeywordTemplates: [{ id: 't', name: 'saved', keywords: [] }] }))
  assert.equal(manager.load().customKeywordTemplates[0]?.id, 't')
  assert.equal(manager.save({ pinnedSessionIds: ['p'] }).success, true)
  assert.equal(readPreferencesFile(dir).customKeywordTemplates[0].id, 't')
})

test('a failed disk write leaves both cached and reloaded preferences at the last saved value', (t) => {
  const dir = createTempSystemDir()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manager = new PreferencesManager(dir)
  assert.equal(manager.save({ pinnedSessionIds: ['saved'] }).success, true)
  const before = readFileSync(manager.getFilePath(), 'utf8')
  t.mock.method(manager as unknown as { writePreferences: () => void }, 'writePreferences', () => {
    throw new Error('Disk full')
  })
  assert.equal(manager.save({ pinnedSessionIds: ['unsaved'] }).success, false)
  assert.equal(readFileSync(manager.getFilePath(), 'utf8'), before)
  assert.deepEqual(manager.loadStrict().pinnedSessionIds, ['saved'])
  assert.deepEqual(new PreferencesManager(dir).loadStrict().pinnedSessionIds, ['saved'])
})

test('migrates dismissed owner prompts to owner insight exclusions', () => {
  const systemDir = createTempSystemDir()
  try {
    writeFileSync(
      join(systemDir, 'preferences.json'),
      JSON.stringify({ ownerPromptDismissedSessionIds: ['chat-1', 'chat-1', 42] })
    )

    const loaded = new PreferencesManager(systemDir).load()
    const saved = readPreferencesFile(systemDir)

    assert.deepEqual(loaded.ownerExcludedSessionIds, ['chat-1'])
    assert.deepEqual(saved.ownerExcludedSessionIds, ['chat-1'])
    assert.equal('ownerPromptDismissedSessionIds' in saved, false)
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('migrates old built-in desensitize rules out of preferences with a backup', () => {
  const systemDir = createTempSystemDir()
  try {
    writeFileSync(
      join(systemDir, 'preferences.json'),
      JSON.stringify({
        aiPreprocessConfig: {
          desensitizeRules: [
            {
              id: 'api_key_prefix',
              label: 'API Key',
              pattern: 'sk-[A-Za-z0-9]+',
              replacement: '[API Key]',
              enabled: false,
              builtin: true,
              locales: [],
            },
            {
              id: 'custom_staff_id',
              label: 'Staff ID',
              pattern: 'EMP-\\d+',
              replacement: '[Staff ID]',
              enabled: true,
              builtin: false,
              locales: [],
            },
          ],
        },
      })
    )

    const prefs = new PreferencesManager(systemDir).load()
    const saved = readPreferencesFile(systemDir)
    const backupsDir = join(systemDir, 'backups')

    assert.equal(prefs.aiPreprocessConfig.desensitizeRulesSchemaVersion, 2)
    assert.deepEqual(prefs.aiPreprocessConfig.desensitizeBuiltinRuleOverrides, {
      api_key_prefix: false,
    })
    assert.deepEqual(
      prefs.aiPreprocessConfig.desensitizeRules.map((rule) => rule.id),
      ['custom_staff_id']
    )
    assert.equal(saved.aiPreprocessConfig.desensitizeRules[0].id, 'custom_staff_id')
    assert.deepEqual(saved.aiPreprocessConfig.desensitizeBuiltinRuleOverrides, {
      api_key_prefix: false,
    })
    assert.equal(
      saved.aiPreprocessConfig.desensitizeRules.some((rule: any) => rule.builtin),
      false
    )
    assert.equal(existsSync(backupsDir), true)
    assert.equal(
      readdirSync(backupsDir).some((name) => name.startsWith('preferences-pre-desensitize-groups-')),
      true
    )
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('sanitizes built-in desensitize rule bodies on save', () => {
  const systemDir = createTempSystemDir()
  try {
    const manager = new PreferencesManager(systemDir)
    const result = manager.save({
      aiPreprocessConfig: {
        dataCleaning: true,
        mergeConsecutive: true,
        mergeWindowSeconds: 180,
        blacklistKeywords: [],
        denoise: true,
        desensitize: true,
        anonymizeNames: false,
        desensitizeRulesSchemaVersion: 2,
        desensitizeBuiltinRuleOverrides: {
          api_key_prefix: true,
          url: false,
        },
        desensitizeRules: [
          {
            id: 'api_key_prefix',
            label: 'API Key',
            pattern: 'sk-[A-Za-z0-9]+',
            replacement: '[API Key]',
            enabled: true,
            builtin: true,
            locales: [],
          },
          {
            id: 'custom_staff_id',
            label: 'Staff ID',
            pattern: 'EMP-\\d+',
            replacement: '[Staff ID]',
            enabled: true,
            builtin: false,
            locales: [],
          },
        ],
      },
    })

    const saved = readPreferencesFile(systemDir)

    assert.equal(result.success, true)
    assert.deepEqual(saved.aiPreprocessConfig.desensitizeBuiltinRuleOverrides, {
      api_key_prefix: true,
      url: false,
    })
    assert.deepEqual(
      saved.aiPreprocessConfig.desensitizeRules.map((rule: any) => rule.id),
      ['custom_staff_id']
    )
    assert.equal(JSON.stringify(saved).includes('sk-[A-Za-z0-9]+'), false)
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('persists thinkingLevels across save/load cycle', () => {
  const systemDir = createTempSystemDir()
  try {
    const manager = new PreferencesManager(systemDir)

    const result = manager.save({ thinkingLevels: { 'cfg1:model-a': 'high' } })
    assert.equal(result.success, true)

    // Disk must contain the value (regression: mergeDefaults whitelist must not strip it)
    const saved = readPreferencesFile(systemDir)
    assert.equal(saved.thinkingLevels?.['cfg1:model-a'], 'high')

    // Cache-invalidated reload must return the persisted value
    manager.invalidateCache()
    const loaded = manager.load()
    assert.equal(loaded.thinkingLevels['cfg1:model-a'], 'high')
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('merges thinkingLevels across multiple saves without losing earlier entries', () => {
  const systemDir = createTempSystemDir()
  try {
    const manager = new PreferencesManager(systemDir)

    manager.save({ thinkingLevels: { 'cfg1:model-a': 'high' } })
    manager.save({ thinkingLevels: { 'cfg2:model-b': 'off' } })

    manager.invalidateCache()
    const loaded = manager.load()
    assert.equal(loaded.thinkingLevels['cfg1:model-a'], 'high')
    assert.equal(loaded.thinkingLevels['cfg2:model-b'], 'off')
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('loads thinkingLevels as empty object when field is absent in legacy preferences file', () => {
  const systemDir = createTempSystemDir()
  try {
    // Write a legacy preferences.json that has no thinkingLevels field
    writeFileSync(
      join(systemDir, 'preferences.json'),
      JSON.stringify({ aiGlobalSettings: { maxMessagesPerRequest: 500, allowProactiveMemory: false } })
    )

    const loaded = new PreferencesManager(systemDir).load()
    assert.deepEqual(loaded.thinkingLevels, {})
    assert.deepEqual(loaded.assistantUpgradeSkippedVersions, {})
    // Existing fields must survive the migration
    assert.equal(loaded.aiGlobalSettings.maxMessagesPerRequest, 500)
    assert.equal(loaded.aiGlobalSettings.chartAutoMode, 'suggest')
    assert.equal('allowProactiveMemory' in loaded.aiGlobalSettings, false)
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('ignores legacy context compression preferences now that compression is automatic', () => {
  const systemDir = createTempSystemDir()
  try {
    writeFileSync(
      join(systemDir, 'preferences.json'),
      JSON.stringify({
        aiGlobalSettings: {
          maxMessagesPerRequest: 500,
          contextCompression: {
            enabled: false,
            tokenThresholdPercent: 95,
            bufferSizePercent: 50,
            maxToolResultPercent: 80,
          },
        },
      })
    )

    const loaded = new PreferencesManager(systemDir).load()

    assert.equal(loaded.aiGlobalSettings.maxMessagesPerRequest, 500)
    assert.equal('contextCompression' in loaded.aiGlobalSettings, false)
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('persists and normalizes skipped assistant upgrade versions', () => {
  const systemDir = createTempSystemDir()
  try {
    writeFileSync(
      join(systemDir, 'preferences.json'),
      JSON.stringify({
        assistantUpgradeSkippedVersions: {
          general_cn: 2,
          invalid_zero: 0,
          invalid_string: '3',
        },
      })
    )

    const manager = new PreferencesManager(systemDir)
    assert.deepEqual(manager.load().assistantUpgradeSkippedVersions, { general_cn: 2 })

    const result = manager.save({
      assistantUpgradeSkippedVersions: {
        general_cn: 2,
        general_en: 3,
      },
    })
    assert.equal(result.success, true)

    manager.invalidateCache()
    assert.deepEqual(manager.load().assistantUpgradeSkippedVersions, {
      general_cn: 2,
      general_en: 3,
    })
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})

test('replaces built-in desensitize overrides with an empty map on save', () => {
  const systemDir = createTempSystemDir()
  try {
    const manager = new PreferencesManager(systemDir)
    assert.equal(
      manager.save({
        aiPreprocessConfig: {
          dataCleaning: true,
          mergeConsecutive: true,
          mergeWindowSeconds: 180,
          blacklistKeywords: [],
          denoise: true,
          desensitize: true,
          anonymizeNames: false,
          desensitizeRulesSchemaVersion: 2,
          desensitizeBuiltinRuleOverrides: {
            api_key_prefix: false,
          },
          desensitizeRules: [],
        },
      }).success,
      true
    )

    assert.equal(
      manager.save({
        aiPreprocessConfig: {
          dataCleaning: true,
          mergeConsecutive: true,
          mergeWindowSeconds: 180,
          blacklistKeywords: [],
          denoise: true,
          desensitize: true,
          anonymizeNames: false,
          desensitizeRulesSchemaVersion: 2,
          desensitizeBuiltinRuleOverrides: {},
          desensitizeRules: [],
        },
      }).success,
      true
    )

    const saved = readPreferencesFile(systemDir)

    assert.deepEqual(saved.aiPreprocessConfig.desensitizeBuiltinRuleOverrides, {})
  } finally {
    rmSync(systemDir, { recursive: true, force: true })
  }
})
