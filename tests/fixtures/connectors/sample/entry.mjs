import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import manifest from './manifest.json' with { type: 'json' }

const sessions = [
  { id: 'one', name: 'Example private chat', type: 'private', platform: 'sample' },
  { id: 'group', name: 'Example group', type: 'group', platform: 'sample' },
]
const members = [
  { platformId: 'self', accountName: 'Alex' },
  { platformId: 'friend', accountName: 'Sam', groupNickname: 'Sky' },
]
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
const input = createInterface({ input: process.stdin })
let active

// Stream an overlapping page, including two distinct messages sent in the same second.
function* records(session, indices) {
  yield {
    _type: 'header',
    chatlab: { version: '0.0.2', exportedAt: 1700000100 },
    meta: {
      name: session.name,
      platform: session.platform,
      type: session.type,
      ownerId: 'self',
      sourceSessionId: session.id,
    },
  }
  for (const member of members) yield { _type: 'member', ...member }
  for (const index of indices) {
    const member = members[index === 1 ? 0 : 1]
    yield {
      _type: 'message',
      sender: member.platformId,
      accountName: member.accountName,
      groupNickname: member.groupNickname,
      timestamp: 1700000000 + Math.floor(index / 2),
      type: 0,
      content: 'Sample ' + index,
      ...(index < 4 ? { platformMessageId: String(index) } : {}),
    }
  }
}

input.on('line', async (line) => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'notifications/cancel') {
    if (active?.id === params.requestId) active.controller.abort()
    return
  }
  if (method === 'initialize') {
    send({
      id,
      result: {
        protocolVersion: '1',
        plugin: { id: manifest.id, version: manifest.version },
        capabilities: manifest.capabilities,
        chatlabFormatVersions: ['0.0.2'],
      },
    })
  } else if (method === 'preflight' && manifest.capabilities.preflight) {
    send({
      id,
      result: {
        status: 'ready',
        checks: [],
        dynamicOptions: { accounts: [{ value: 'work', label: { 'en-US': 'Work' } }] },
      },
    })
  } else if (method === 'setup.step' && manifest.capabilities.setup) {
    send({
      id,
      result:
        params.action === 'start'
          ? {
              status: 'form',
              stepId: 'verify',
              title: { 'en-US': 'Verify' },
              fields: [{ type: 'secret', key: 'code', label: { 'en-US': 'Code' }, required: true }],
            }
          : {
              status: 'done',
              accountKey: params.context.config.accountKey,
              secretsPatch: { credential: params.input.code },
            },
    })
  } else if (
    manifest.capabilities.setup &&
    (method === 'sessions.list' || method === 'session.export') &&
    !params.context.secrets.credential
  ) {
    send({ id, error: { code: -32801, message: 'Authorization required' } })
  } else if (method === 'sessions.list') {
    send({ id, result: { sessions: sessions.filter((s) => s.name.includes(params.query?.keyword ?? '')) } })
  } else if (method === 'session.export') {
    const session = sessions.find((item) => item.id === params.remoteSessionId)
    if (!session) return send({ id, error: { code: -32805, message: 'Session not found' } })
    const indices =
      params.mode === 'full'
        ? [1, 2, 3]
        : params.cursor === 'first'
          ? session.type === 'private'
            ? [1, 2, 3]
            : [3, 4, 5]
          : []
    active = { id, controller: new AbortController() }
    try {
      const files = []
      if (indices.length) {
        send({ method: 'notifications/progress', params: { requestId: id, stage: 'exporting', total: indices.length } })
        function* lines() {
          for (const row of records(session, indices)) yield JSON.stringify(row) + '\n'
        }
        await pipeline(lines(), createWriteStream(join(params.outputDir, 'chat.jsonl')), {
          signal: active.controller.signal,
        })
        files.push('chat.jsonl')
      }
      send({
        id,
        result: {
          files,
          nextCursor: params.mode === 'full' ? 'first' : 'second',
          stats: { exportedMessages: indices.length },
        },
      })
    } catch (error) {
      send({ id, error: { code: error.name === 'AbortError' ? -32800 : -32810, message: 'Export interrupted' } })
    } finally {
      active = undefined
    }
  } else if (method === 'shutdown') {
    send({ id, result: { ok: true } })
    input.close()
  } else {
    send({ id, error: { code: -32601, message: 'Method not found' } })
  }
})
