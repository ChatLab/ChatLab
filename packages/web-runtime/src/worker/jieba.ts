/// <reference types="vite/client" />
import dictionaryUrl from '@node-rs/jieba/dict.txt?url'

// Vite emits the same default dictionary used by the native runtime as a hashed asset.
export async function loadJieba(signal: AbortSignal) {
  const [{ Jieba }, dictionary] = await Promise.all([
    import('@node-rs/jieba'),
    fetch(dictionaryUrl, { signal, cache: 'force-cache' }).then(async (response) => {
      if (!response.ok) throw new Error(`Jieba dictionary download failed (${response.status})`)
      return new Uint8Array(await response.arrayBuffer())
    }),
  ])
  signal.throwIfAborted()
  return Jieba.withDict(dictionary)
}
