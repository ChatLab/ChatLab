import { PARSER_FORMAT_IDS } from '@openchatlab/parser'

const SYSTEM_SENDER_ID = 'SYSTEM'
export const SYSTEM_MEMBER_NAME = '系统消息'
const RESERVED_SYSTEM_SENDER_FORMATS = new Set<string>([PARSER_FORMAT_IDS.CHATLAB, PARSER_FORMAT_IDS.CHATLAB_JSONL])

export function normalizeSystemMemberName(
  formatId: string,
  platformId: string,
  name: string | undefined
): string | undefined {
  return RESERVED_SYSTEM_SENDER_FORMATS.has(formatId) && platformId === SYSTEM_SENDER_ID ? SYSTEM_MEMBER_NAME : name
}

export function shouldPreserveFallbackMultiplicity(formatId: string, preserveJsonlOccurrences = false): boolean {
  return (
    formatId === PARSER_FORMAT_IDS.WEFLOW ||
    formatId === PARSER_FORMAT_IDS.ECHOTRACE ||
    (formatId === PARSER_FORMAT_IDS.CHATLAB_JSONL && preserveJsonlOccurrences)
  )
}
