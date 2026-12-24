import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { registerAdapter } from '@/services/registry'
import { useAssistantStore } from './assistant'
import { CHART_CAPABILITY_SKILL_ID } from '@openchatlab/core'
import { useSkillStore, type SkillSummary } from './skill'
import { createChatDraft, snapshotInput, snapshotSkill } from './aiChatDraft'

const localSkill: SkillSummary = {
  id: 'local_summary',
  name: 'Local Summary',
  description: 'Summarize the current chat',
  tags: ['summary'],
  chatScope: 'all',
  tools: [],
}

describe('AI catalogs and input drafts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps the new language in both markets when the previous catalog arrives last', async () => {
    const catalog = (name: string) => ({ success: true, data: [{ id: 'item', name, path: '/item.md' }] })
    const english = Promise.withResolvers<ReturnType<typeof catalog>>()
    registerAdapter('platform', {
      fetchRemoteConfig: async (url: string) => (url.includes('/en/') ? english.promise : catalog('中文')),
    })
    const markets = [useAssistantStore(), useSkillStore()]
    const pending = markets.map((store) => store.fetchCloudCatalog('en-US'))
    await Promise.all(markets.map((store) => store.fetchCloudCatalog('zh-CN')))
    english.resolve(catalog('English'))
    await Promise.all(pending)
    for (const store of markets) assert.equal(store.cloudCatalog[0].name, '中文')
  })

  it('filters each input independently and keeps the chart available in its locale', async () => {
    const store = useSkillStore()
    store.skills = [
      localSkill,
      { ...localSkill, id: 'private', chatScope: 'private' },
      { ...localSkill, id: 'group', chatScope: 'group' },
    ]
    const privateSkills = store.getAvailableSkills('private', 'zh-CN')
    const groupSkills = store.getAvailableSkills('group', 'en-US')
    assert.deepEqual(
      privateSkills.map((skill) => skill.id),
      [CHART_CAPABILITY_SKILL_ID, localSkill.id, 'private']
    )
    assert.deepEqual(
      groupSkills.map((skill) => skill.id),
      [CHART_CAPABILITY_SKILL_ID, localSkill.id, 'group']
    )
    assert.equal(privateSkills[0].name, '绘图助手')
    assert.equal(groupSkills[0].name, 'Chart Assistant')
    const config = await store.getSkillConfig(CHART_CAPABILITY_SKILL_ID, 'en-US')
    assert.deepEqual(config?.tools, ['render_chart', 'get_schema'])
    assert.equal(config?.prompt, '')
  })

  it('submits a one-shot chart with its mentions and keeps newer input on delayed acceptance', () => {
    const chart = useSkillStore().getAvailableSkills('private', 'en-US')[0]
    const draft = reactive(createChatDraft())
    draft.skillId = chart.id
    draft.text = 'Plot @Jo'
    draft.mentions = [{ key: 'contact:jo', entityRef: { type: 'contact', contactKey: 'jo', displayName: 'Jo' } }]
    const first = snapshotInput(draft, chart)
    assert.equal(first.skill?.id, CHART_CAPABILITY_SKILL_ID)
    assert.equal(first.entityRefs[0].displayName, 'Jo')
    assert.equal(draft.text, 'Plot @Jo')
    draft.text = 'Second question'
    first.onAccepted()
    assert.equal(draft.text, 'Second question')
    assert.equal(draft.skillId, chart.id)
    const second = snapshotInput(draft, chart)
    second.onAccepted()
    assert.equal(draft.skillId, null)
    assert.equal(draft.text, '')
    assert.deepEqual(draft.mentions, [])
    draft.skillId = chart.id
    draft.text = 'Keep my draft'
    snapshotSkill(draft, chart).onAccepted?.()
    assert.equal(draft.skillId, null)
    assert.equal(draft.text, 'Keep my draft')
  })
})
