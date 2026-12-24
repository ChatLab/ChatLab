import assert from 'node:assert/strict'
import { mkdirSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it } from 'node:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { ArchiveImportSourceManager, DatabaseManager, NodePathProvider } from '@openchatlab/node-runtime'

import { writeZipFixture } from '../../../../../../packages/node-runtime/src/import/archive/test-utils'
import { registerImportRoutes } from './import'

function createTakeoutZip(zipPath: string): void {
  writeZipFixture(zipPath, [
    {
      name: 'Takeout/Google Chat/Users/User sample/user_info.json',
      content: JSON.stringify({
        user: { email: 'owner@example.com', name: 'Owner', user_type: 'Human' },
      }),
    },
    {
      name: 'Takeout/Google Chat/Groups/DM sample/group_info.json',
      content: JSON.stringify({
        members: [
          { email: 'owner@example.com', name: 'Owner', user_type: 'Human' },
          { email: 'other@example.com', name: 'Other User', user_type: 'Human' },
        ],
      }),
    },
    {
      name: 'Takeout/Google Chat/Groups/DM sample/messages.json',
      content: JSON.stringify({ messages: [] }),
    },
  ])
}

function multipartPayload(fileName: string, file: Buffer): { payload: Buffer; contentType: string } {
  const boundary = '----chatlab-import-source-test'
  const header = Buffer.from(
    [
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${fileName}"`,
      'Content-Type: application/zip',
      '',
      '',
    ].join('\r\n')
  )
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`)
  return {
    payload: Buffer.concat([header, file, footer]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

describe('CLI Web archive import source routes', () => {
  it('uploads once, reuses the source for imports, and releases idempotently', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chatlab-import-source-route-'))
    const app = Fastify()
    try {
      const zipPath = join(dir, 'takeout.zip')
      createTakeoutZip(zipPath)
      await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } })

      const manager = new ArchiveImportSourceManager({ tempRoot: join(dir, 'sources') })
      const importedManifests: string[] = []
      const receivedThresholds: Array<number | undefined> = []
      registerImportRoutes(app, {} as any, {
        sourceManager: manager,
        runPreparedImport: async (manifestPath, _onProgress, sessionGapThreshold) => {
          importedManifests.push(readFileSync(manifestPath, 'utf8'))
          receivedThresholds.push(sessionGapThreshold)
          return { success: true, sessionId: `session-${importedManifests.length}` }
        },
      })

      const body = multipartPayload('takeout.zip', readFileSync(zipPath))
      const prepare = await app.inject({
        method: 'POST',
        url: '/_web/import-sources',
        headers: { 'content-type': body.contentType },
        payload: body.payload,
      })
      assert.equal(prepare.statusCode, 200)
      const prepared = prepare.json()
      assert.equal(prepared.success, true)
      assert.equal(prepared.source.platform, 'google-chat')
      assert.equal(prepared.source.chats[0].chatId, 'Groups/DM sample')

      for (let index = 0; index < 2; index++) {
        const response = await app.inject({
          method: 'POST',
          url: `/_web/import-sources/${prepared.source.sourceId}/import`,
          payload: { chatId: 'Groups/DM sample', sessionGapThreshold: 7200 },
        })
        assert.equal(response.statusCode, 200)
        assert.match(response.body, /event: done/)
        assert.match(response.body, new RegExp(`session-${index + 1}`))
      }
      assert.equal(importedManifests.length, 2)
      assert.deepEqual(receivedThresholds, [7200, 7200])

      for (let index = 0; index < 2; index++) {
        const response = await app.inject({
          method: 'DELETE',
          url: `/_web/import-sources/${prepared.source.sourceId}`,
        })
        assert.equal(response.statusCode, 200)
      }
    } finally {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('returns stable errors for unsupported archives and missing sources', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chatlab-import-source-errors-'))
    const app = Fastify()
    try {
      await app.register(multipart)
      const manager = new ArchiveImportSourceManager({ tempRoot: join(dir, 'sources') })
      registerImportRoutes(app, {} as any, {
        sourceManager: manager,
        runPreparedImport: async () => ({ success: true, sessionId: 'unused' }),
      })

      const body = multipartPayload('invalid.zip', Buffer.from('not a zip'))
      const prepare = await app.inject({
        method: 'POST',
        url: '/_web/import-sources',
        headers: { 'content-type': body.contentType },
        payload: body.payload,
      })
      assert.equal(prepare.statusCode, 400)
      assert.equal(prepare.json().error, 'error.archive_corrupt')

      const missing = await app.inject({
        method: 'POST',
        url: '/_web/import-sources/missing/import',
        payload: { chatId: 'Groups/DM sample' },
      })
      assert.equal(missing.statusCode, 200)
      assert.match(missing.body, /error\.import_source_not_found/)
    } finally {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

it('uses only the uploaded file and valid chat indices until the selection ends', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(multipart)
  let now = 0
  const manager = new ArchiveImportSourceManager({ now: () => now, ttlMs: 60000 })
  const calls: { file: string; options: Record<string, unknown> }[] = []
  registerImportRoutes(app, {} as any, {
    sourceManager: manager,
    runAutoImport: async (file, options) => {
      calls.push({ file, options: { ...options } })
      return { success: true, sessionId: 'chat' }
    },
  })
  const prepare = async (text: string) => {
    const { payload, contentType } = multipartPayload('result.json', Buffer.from(text))
    const response = await app.inject({
      method: 'POST',
      url: '/_web/import-sources?kind=file',
      headers: { 'content-type': contentType },
      payload,
    })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().source
  }
  const telegram = JSON.stringify({
    about: 'Telegram',
    chats: { list: [1, 2].map((id) => ({ id, name: 'Chat ' + id, type: 'personal_chat', messages: [] })) },
  })
  const source = await prepare(telegram)
  assert.equal(source.kind, 'file')
  assert.equal(source.format.multiChat, true)
  assert.deepEqual(
    source.chats.map((chat: { index: number }) => chat.index),
    [0, 1]
  )
  assert.equal('filePath' in source, false)
  const run = async (id: string, payload: object) =>
    (await app.inject({ method: 'POST', url: '/_web/import-sources/' + id + '/import', payload })).body
  for (const invalid of [{}, { chatId: 'legacy:0' }, { chatIndex: 2 }, { chatIndex: '0' }]) {
    assert.match(await run(source.sourceId, invalid), /error\.no_chat_selected/)
  }
  for (const chatIndex of [1, 0]) {
    assert.match(
      await run(source.sourceId, {
        chatIndex,
        sessionGapThreshold: 60,
        filePath: '/other',
        isMerged: true,
        skipDedup: true,
      }),
      /event: done/
    )
  }
  assert.deepEqual(
    calls.map((c) => c.options.chatIndex),
    [1, 0]
  )
  const file = calls[0].file
  assert.equal(calls[1].file, file)
  assert.equal(readFileSync(file, 'utf8'), telegram)
  assert.equal(calls[0].options.sessionGapThreshold, 60)
  for (const key of ['filePath', 'isMerged', 'skipDedup']) assert.equal(key in calls[0].options, false)
  await app.inject({ method: 'DELETE', url: '/_web/import-sources/' + source.sourceId })
  assert.equal(existsSync(dirname(file)), false)
  assert.match(await run(source.sourceId, { chatIndex: 0 }), /error\.import_source_not_found/)

  const manual = await prepare('unrecognized')
  assert.equal(manual.format, null)
  assert.match(await run(manual.sourceId, { formatId: 'unsupported' }), /error\.unrecognized_format/)
  assert.match(await run(manual.sourceId, { formatId: 'chatlab' }), /event: done/)
  assert.equal(calls[2].options.formatId, 'chatlab')
  now += 60001
  assert.match(await run(manual.sourceId, {}), /error\.import_source_expired/)
  assert.equal(existsSync(dirname(calls[2].file)), false)
  assert.equal(calls.length, 3)
})

it('reuses the preview file but checks current messages and target existence at confirmation', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'chatlab-confirm-'))
  const paths = new NodePathProvider(root)
  paths.getCacheDir = () => join(root, 'cache')
  mkdirSync(paths.getDatabaseDir())
  const db = new DatabaseManager(paths, { runtime: { kind: 'cli', version: '0.38.0' } })
  const app = Fastify()
  t.after(async () => {
    await app.close()
    db.closeAll()
    rmSync(root, { recursive: true, force: true })
  })
  await app.register(multipart)
  let now = 0
  const manager = new ArchiveImportSourceManager({ now: () => now, ttlMs: 60000 })
  registerImportRoutes(app, db, { sourceManager: manager })
  const upload = async (url: string, times: number[]) => {
    const fixture = {
      chatlab: { version: '0.0.2', exportedAt: 1711468800 },
      meta: { name: 'Fixture', platform: 'qq', type: 'group', groupId: 'group' },
      members: [{ platformId: 'a', accountName: 'Alice' }],
      messages: times.map((ts) => ({
        sender: 'a',
        accountName: 'Alice',
        timestamp: ts,
        type: 0,
        content: 'Message ' + ts,
      })),
    }
    const { payload, contentType } = multipartPayload('chat.json', Buffer.from(JSON.stringify(fixture)))
    const res = await app.inject({ method: 'POST', url, headers: { 'content-type': contentType }, payload })
    assert.equal(res.statusCode, 200, res.body)
    return res
  }
  const create = await upload('/_web/import', [120])
  assert.match(create.body, /event: done/)
  const [id] = db.listSessionIds()
  const append = '/_web/sessions/' + id + '/import/incremental'
  const analyze = append + '/analyze'
  const post = (url: string, sourceId: string) =>
    app.inject({
      method: 'POST',
      url,
      payload: { sourceId, sessionId: 'other', filePath: '/ignored', skipDedup: true },
    })
  const prepare = async (times: number[]) => {
    const { sourceId } = (await upload('/_web/import-sources?kind=file', times)).json().source
    const path = await manager.withSource(sourceId, async (source) => {
      assert.equal(source.kind, 'file')
      return source.filePath
    })
    assert.ok(existsSync(path))
    return { sourceId, path }
  }
  const release = async ({ sourceId, path }: { sourceId: string; path: string }) => {
    await app.inject({ method: 'DELETE', url: '/_web/import-sources/' + sourceId })
    assert.equal(existsSync(dirname(path)), false)
  }

  const source = await prepare([180, 240])
  const preview = await post(analyze, source.sourceId)
  assert.equal(preview.json().newMessageCount, 2, preview.body)
  assert.match((await upload(append, [180])).body, /"newMessageCount":1/)
  const confirm = await post(append, source.sourceId)
  assert.match(confirm.body, /event: done/)
  assert.match(confirm.body, /"newMessageCount":1/)
  assert.deepEqual(db.open(id)?.prepare('SELECT ts FROM message ORDER BY ts').all(), [
    { ts: 120 },
    { ts: 180 },
    { ts: 240 },
  ])
  await release(source)
  assert.equal((await post(analyze, source.sourceId)).json().error, 'error.import_source_not_found')

  const expired = await prepare([300])
  assert.equal((await post(analyze, expired.sourceId)).json().newMessageCount, 1)
  now += 60001
  assert.equal((await post(append, expired.sourceId)).json().error, 'error.import_source_expired')
  assert.equal(existsSync(expired.path), false)

  const removed = await prepare([300])
  assert.equal((await post(analyze, removed.sourceId)).json().newMessageCount, 1)
  assert.ok(db.deleteSessionDatabaseFiles(id))
  const missing = await post(append, removed.sourceId)
  assert.match(missing.body, /event: error/)
  assert.match(missing.body, /error\.session_not_found/)
  assert.equal(existsSync(db.getDbPath(id)), false)
  assert.deepEqual(db.listSessionIds(), [])
  await release(removed)
})
