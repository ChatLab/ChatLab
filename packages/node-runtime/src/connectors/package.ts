import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ZipArchiveReader } from '../import/archive/archive-reader'
import { ConnectorError, inspectConnector } from './manifest'

const MAX_ENTRIES = 2000
const MAX_BYTES = 256 * 1024 * 1024

// Materialize only regular files into a new, private directory. Never follow archive links or run hooks.
export async function stagePackage(input: string, stage: string, appVersion: string) {
  const source = path.resolve(input)
  const stageRoot = fs.realpathSync(stage)
  const names = new Set<string>()
  let bytes = 0
  const invalid = new ConnectorError('INVALID_PACKAGE', 'Expected a safe local directory, .clb-plugin or .zip package.')

  function destination(name: string, directory: boolean, size: number) {
    const key = name.normalize('NFC').toLowerCase()
    bytes += size
    if (
      names.has(key) ||
      names.size >= MAX_ENTRIES ||
      bytes > MAX_BYTES ||
      name
        .split('/')
        .some(
          (part) => !part || /[\\:*?"<>|\p{Cc}]|[. ]$/u.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
        )
    )
      throw invalid
    names.add(key)
    const file = path.join(stage, name)
    fs.mkdirSync(directory ? file : path.dirname(file), { recursive: true, mode: 0o700 })
    return file
  }

  async function copyDirectory(prefix: string) {
    const dir = path.join(source, prefix)
    if (fs.realpathSync(dir) === stageRoot) throw invalid
    for (const item of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const name = prefix + item.name
      const file = path.join(dir, item.name)
      if (item.isDirectory()) {
        destination(name, true, 0)
        await copyDirectory(name + '/')
      } else if (item.isFile()) {
        await fs.promises.copyFile(file, destination(name, false, fs.lstatSync(file).size), fs.constants.COPYFILE_EXCL)
      } else throw invalid
    }
  }

  try {
    const stat = fs.lstatSync(source)
    if (stat.isDirectory()) await copyDirectory('')
    else if (stat.isFile() && /\.(clb-plugin|zip)$/i.test(source)) {
      const zip = new ZipArchiveReader(source, {
        maxEntries: MAX_ENTRIES,
        maxEntryBytes: MAX_BYTES,
        maxCompressionRatio: 200,
      })
      await zip.visitEntries(async (entry, open) => {
        const unixMode = entry.unixMode ?? 0
        const kind = unixMode & 0o170000
        if (kind && kind !== (entry.isDirectory ? 0o040000 : 0o100000)) throw invalid
        const target = destination(entry.name.replace(/\/$/, ''), entry.isDirectory, entry.uncompressedSize)
        if (!entry.isDirectory) {
          // Keep only the owner's execute bit for bundled helpers.
          const mode = 0o600 | (unixMode & 0o100)
          await pipeline(await open(), fs.createWriteStream(target, { flags: 'wx', mode }))
        }
      })
    } else throw invalid
  } catch {
    throw invalid
  }

  const top = fs.readdirSync(stage, { withFileTypes: true })
  const root = top.length === 1 && top[0].isDirectory() ? path.join(stage, top[0].name) : stage
  const { id, version, name, description, author, icon, iconUrl, platforms, permissions, os, type, command } =
    inspectConnector(root, appVersion)
  if (type === 'binary' && process.platform !== 'win32') fs.chmodSync(command, 0o755)
  const checksum = await packageChecksum(root)
  return {
    root,
    info: {
      id,
      version,
      name,
      description,
      author,
      icon,
      iconUrl,
      platforms,
      permissions,
      os,
      type,
      source: path.basename(source),
      checksum,
    },
  }
}

// Hash the actual installed tree, including filenames and helpers, independently of ZIP order and timestamps.
export async function packageChecksum(root: string) {
  const hash = createHash('sha256')
  async function visit(prefix: string) {
    const names = await fs.promises.readdir(path.join(root, prefix))
    for (const name of names.sort()) {
      const relative = prefix + name
      const file = path.join(root, relative)
      const stat = await fs.promises.lstat(file)
      if (stat.isDirectory()) {
        hash.update(relative + '/\0')
        await visit(relative + '/')
      } else if (stat.isFile()) {
        hash.update(relative + '\0' + stat.size + '\0')
        for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
      } else throw new ConnectorError('INVALID_PACKAGE')
    }
  }
  await visit('')
  return hash.digest('hex')
}
