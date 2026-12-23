// Repeat the first ID after a full parser batch, with a different sender and a later timestamp.
export function deduplicationJsonl(): string {
  const base = { _type: 'message', sender: 'alice', accountName: 'Alice', timestamp: 100, type: 0, content: 'hi' }
  const reply = { ...base, timestamp: 101, content: 'reply' }
  return [
    {
      _type: 'header',
      chatlab: { version: '0.0.2', exportedAt: 120 },
      meta: { name: 'Dedup', platform: 'custom', type: 'group' },
    },
    { _type: 'member', platformId: 'silent', accountName: 'Silent' },
    { ...base, platformMessageId: 'first' },
    ...Array(4999).fill({ ...base, platformMessageId: 'second' }),
    { ...base, sender: 'duplicate-only', accountName: 'Duplicate', timestamp: 999, platformMessageId: 'first' },
    { ...reply, replyToMessageId: 'first' },
    { ...reply, replyToMessageId: 'second' },
    { ...reply, replyToMessageId: 'first' },
    { ...base, timestamp: 102, content: null },
    { ...base, timestamp: 102, content: '' },
    { ...base, timestamp: 102, content: 'null' },
  ]
    .map((row) => JSON.stringify(row))
    .join('\n')
}

export const readMessages =
  'SELECT platform_message_id AS id, reply_to_message_id AS reply, content FROM message ORDER BY message.id'
export const retainedMessages = [
  { id: 'first', reply: null, content: 'hi' },
  { id: 'second', reply: null, content: 'hi' },
  { id: null, reply: 'first', content: 'reply' },
  { id: null, reply: 'second', content: 'reply' },
  { id: null, reply: null, content: null },
  { id: null, reply: null, content: 'null' },
]
