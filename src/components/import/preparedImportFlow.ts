/** A selection owns its handle until cancellation or a hand-off to the import. */
export function createImportSelection(releaseSource: (sourceId: string) => Promise<void>) {
  let generation = 0
  let pending: string | undefined
  async function release(id?: string) {
    if (!id) return
    try {
      await releaseSource(id)
    } catch {
      // Expiration or shutdown will collect the file if the transport is gone.
    }
  }
  function take() {
    const id = pending
    pending = undefined
    return id
  }
  function clear() {
    generation++
    void release(take())
  }
  function start() {
    clear()
    const current = generation
    return {
      isCurrent: () => current === generation,
      keep(id: string) {
        if (current !== generation) {
          void release(id)
          return false
        }
        pending = id
        return true
      },
    }
  }
  return { start, take, clear, release }
}
