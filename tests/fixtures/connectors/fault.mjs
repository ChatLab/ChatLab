import { join, relative } from 'node:path'
import { symlinkSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'

const fault = process.argv[2]
const input = createInterface({ input: process.stdin })
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
const jsonl = (timestamp) =>
  '{"_type":"header","chatlab":{"version":"0.0.2","exportedAt":1},"meta":{"name":"Test","type":"private","platform":"sample"}}\n' +
  `{"_type":"message","sender":"a","accountName":"A","timestamp":${timestamp},"type":0,"content":"Synthetic"}\n`
let state
input.on('line', (line) => {
  const { method, id, params } = JSON.parse(line)
  if (method === 'initialize') {
    state = params.paths.stateDir
    writeFileSync(join(state, 'pid'), String(process.pid))
    send({
      id,
      result: {
        protocolVersion: '1',
        plugin: { id: 'example.sample', version: '1.0.0' },
        capabilities: { cancel: true },
        chatlabFormatVersions: fault === 'version' ? ['0.0.1'] : ['0.0.2'],
      },
    })
  } else if (method === 'shutdown') {
    send({ id, result: { ok: true } })
    if (fault === 'shutdown') setInterval(() => {}, 5000)
    input.close()
  } else if (method === 'notifications/cancel') {
    writeFileSync(join(state, 'cancelled'), String(params.requestId))
    if (fault !== 'timeout') send({ id: params.requestId, error: { code: -32800, message: 'Cancelled' } })
  } else if (method === 'session.export') {
    writeFileSync(join(state, 'output'), params.outputDir)
    if (fault === 'crash') {
      if (process.platform !== 'win32') {
        const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 3000)'], { stdio: 'ignore' })
        writeFileSync(join(state, 'helper'), String(helper.pid))
        helper.unref()
      }
      process.exit(2)
    }
    if (fault === 'noise') return process.stdout.write('private diagnostic\n')
    if (fault === 'oversize') return process.stdout.write('x'.repeat(4 * 1024 * 1024 + 1))
    if (fault === 'wrong-id') return send({ id: id + 1, result: {} })
    if (fault === 'cancel' || fault === 'timeout') {
      send({ method: 'notifications/progress', params: { requestId: id, stage: 'exporting' } })
      return
    }
    if (fault === 'error') return send({ id, error: { code: -32810, message: params.context.secrets.value } })
    if (fault === 'split-files' || fault === 'split-pages' || fault === 'ordered-pages') {
      const files = fault === 'split-files' ? ['a.jsonl', 'b.jsonl'] : ['a.jsonl']
      const hasMore = fault !== 'split-files' && !params.cursor
      const timestamp = fault === 'ordered-pages' && params.cursor ? 2 : 1
      for (const name of files) writeFileSync(join(params.outputDir, name), jsonl(timestamp))
      return send({
        id,
        result: { files, hasMore, nextCursor: hasMore ? 'page2' : 'done', stats: { exportedMessages: files.length } },
      })
    }
    const file = join(params.outputDir, 'bad.jsonl')
    const outside = join(state, 'outside.jsonl')
    if (fault === 'symlink' || fault === 'escape') {
      writeFileSync(outside, jsonl(1))
      if (fault === 'symlink') symlinkSync(outside, file)
    }
    if (fault === 'invalid') writeFileSync(file, '{"_type":"message","timestamp":1700000000000}\n')
    send({
      id,
      result: {
        files: [fault === 'escape' ? relative(params.outputDir, outside) : 'bad.jsonl'],
        stats: { exportedMessages: 1 },
      },
    })
  }
})
