import { existsSync, readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import * as sqliteVec from 'sqlite-vec'
import { isRuntimeVersionAtLeast } from '@openchatlab/node-runtime'
import { createServer, registerWebAssets } from './http/server'
import { resolveCliPath } from './paths'
import { resolveNativeBinding } from './runtime'

/** Verify the installed CLI runtime without starting sync, binding a port or reading user data. */
export async function checkInstallation(webRoot = resolveCliPath('dist-cli-web')) {
  const { engines } = JSON.parse(readFileSync(resolveCliPath('package.json'), 'utf8'))
  if (!isRuntimeVersionAtLeast(process.versions.node, engines.node.replace(/^>=\s*/, ''))) {
    throw new Error(`Node.js ${engines.node} is required`)
  }

  const db = new Database(':memory:', { nativeBinding: resolveNativeBinding() })
  let sqlite: string
  let vector: string
  try {
    sqlite = db.prepare('SELECT sqlite_version()').pluck().get() as string
    sqliteVec.load(db)
    vector = db.prepare('SELECT vec_version()').pluck().get() as string
  } finally {
    db.close()
  }

  if (!existsSync(webRoot)) throw new Error('Missing CLI Web directory: dist-cli-web')
  const server = createServer({ token: '', tcpHost: '127.0.0.1', requireAuth: false })
  try {
    await registerWebAssets(server, webRoot)
    const page = await server.inject('/')
    if (page.statusCode !== 200 || !page.headers['content-type']?.includes('text/html')) {
      throw new Error(`Cannot serve CLI Web index.html (HTTP ${page.statusCode})`)
    }

    // Check Vite's entry script, module preloads and stylesheets, not just the presence of the directory.
    const assets = new Set<string>()
    let hasEntry = false
    for (const [tag] of page.body.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      const url = /\s(?:src|href)=["']([^"']+)["']/i.exec(tag)?.[1]
      if (!url || !/\.(js|css)$/.test(url)) continue
      if (/^<script\b/i.test(tag) && url.endsWith('.js')) hasEntry = true
      assets.add(url)
    }
    if (!hasEntry) throw new Error('Missing CLI Web entry script in index.html')
    for (const url of assets) {
      const asset = await server.inject(url)
      // Missing assets can return HTTP 200 with index.html through the SPA fallback.
      const mime = url.endsWith('.js') ? 'javascript' : 'text/css'
      if (asset.statusCode !== 200 || !asset.headers['content-type']?.includes(mime) || !asset.rawPayload.length) {
        throw new Error(`Missing or invalid CLI Web asset: ${url}`)
      }
    }
    return { sqlite, vector, assets: assets.size }
  } finally {
    await server.close()
  }
}
