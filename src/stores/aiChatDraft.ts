import type { AIEntityRef } from '@openchatlab/shared-types'
import type { MentionedMemberContext, SendMessageOptions } from './aiChat'
import type { SkillSummary } from './skill'

export interface EditorNode {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  content?: EditorNode[]
}

interface DraftMention {
  key: string
  mentionedMember?: MentionedMemberContext
  entityRef?: AIEntityRef
}

export interface ChatDraft {
  key: symbol
  text: string
  document?: EditorNode
  mentions: DraftMention[]
  skillId: string | null
}

// A new conversation gets its own input. Promoting a draft to a saved ID keeps it intact.
export function createChatDraft(): ChatDraft {
  return { key: Symbol('chat-input'), text: '', mentions: [], skillId: null }
}

export function snapshotSkill(draft: ChatDraft, skill: SkillSummary | undefined): SendMessageOptions {
  if (!skill) return {}
  const { id, name } = skill
  const { text, mentions } = draft
  return {
    skill: { id, name },
    onAccepted() {
      if (draft.text === text && draft.mentions === mentions && draft.skillId === id) draft.skillId = null
    },
  }
}

export function snapshotInput(draft: ChatDraft, skill: SkillSummary | undefined) {
  const { text, mentions, skillId } = draft
  return {
    content: text.trim(),
    skill: skill ? { id: skill.id, name: skill.name } : undefined,
    mentionedMembers: mentions.flatMap(({ mentionedMember }) =>
      mentionedMember ? [{ ...mentionedMember, aliases: [...mentionedMember.aliases] }] : []
    ),
    entityRefs: mentions.flatMap(({ entityRef }) => (entityRef ? [{ ...entityRef }] : [])),
    onAccepted() {
      if (draft.text !== text || draft.mentions !== mentions || draft.skillId !== skillId) return
      draft.text = ''
      draft.document = undefined
      draft.mentions = []
      draft.skillId = null
    },
  }
}
