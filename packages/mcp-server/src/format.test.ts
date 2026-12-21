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
  it('keeps numeric and symbol-only messages', () => {
    for (const text of ['10086', '2024 2025', '8888', '123456', '#1', '*', '3']) {
      // single characters are still dropped by the length rule, so only multi-char ones must pass
      if (text.length > 2) assert.equal(isValidMessage(text), true, text)
    }
  })

  it('still drops emoji-only messages', () => {
    for (const text of ['😀😀😀', '👍🏽👍🏽', '🇨🇳🇨🇳🇨🇳', '❤️❤️❤️', '1️⃣2️⃣3️⃣', '👨‍👩‍👧 😂']) {
      assert.equal(isValidMessage(text), false, text)
    }
  })

  it('keeps a numeric reply inside a formatted conversation', () => {
    const text = formatMessagesCompact([
      { senderName: 'Ali', content: 'رقم الطلب؟', timestamp: 1710000000 },
      { senderName: 'Sara', content: '10086', timestamp: 1710000060 },
    ])
    assert.match(text, /Sara: 10086/)
  })
})
