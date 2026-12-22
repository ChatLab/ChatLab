/**
 * Regression for: messages made only of digits ("10086", "2024", "8888") were
 * dropped as emoji-only noise because \p{Emoji} matches ASCII digits, '#' and '*'.
 * The MCP chat-history tools then returned conversations with numbers, codes and
 * vote replies silently missing.
 *
 * Run: npx tsx --test packages/mcp-server/src/format.test.ts
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isValidMessage, formatMessagesCompact } from './format'

describe('isValidMessage', () => {
  it('keeps numeric messages, including two-character codes', () => {
    for (const text of ['10086', '2024 2025', '8888', '123456', '#1', '42']) {
      assert.equal(isValidMessage(text), true, text)
    }
  })

  it('still drops other messages of one or two characters', () => {
    for (const text of ['3', '#', '*', '##', '??', '嗯', 'hi', '👍']) {
      assert.equal(isValidMessage(text), false, text)
    }
  })

  it('still drops emoji-only messages', () => {
    for (const text of ['😀😀😀', '👍🏽👍🏽', '🇨🇳🇨🇳🇨🇳', '❤️❤️❤️', '1️⃣2️⃣3️⃣', '👨‍👩‍👧 😂']) {
      assert.equal(isValidMessage(text), false, text)
    }
  })

  it('keeps numeric replies inside a formatted conversation', () => {
    const text = formatMessagesCompact([
      { senderName: 'Ali', content: 'رقم الطلب؟', timestamp: 1710000000 },
      { senderName: 'Sara', content: '10086', timestamp: 1710000060 },
      { senderName: 'Omar', content: '#1', timestamp: 1710000120 },
    ])
    assert.match(text, /Sara: 10086/)
    assert.match(text, /Omar: #1/)
  })
})
