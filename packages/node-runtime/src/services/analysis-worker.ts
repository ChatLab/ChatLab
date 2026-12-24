import type { Worker } from 'node:worker_threads'

// A snapshot can be returned before the thread releases its SQLite handles.
export class AnalysisWorkers {
  private readonly exits = new Set<Promise<void>>()
  private closing?: Promise<void>
  private readonly failures: unknown[] = []

  get closed() {
    return !!this.closing
  }

  run<T, P>(create: () => Worker, signal: AbortSignal, onProgress: (progress: P) => void, name: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.closed || signal.aborted) return reject(new Error(name + ' worker aborted'))
      const worker = create()
      const exit = Promise.withResolvers<void>()
      this.exits.add(exit.promise)
      const release = () => {
        this.exits.delete(exit.promise)
        exit.resolve()
      }
      let settled = false
      const finish = (error?: Error, snapshot?: T, exited = false) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', abort)
        if (error) reject(error)
        else resolve(snapshot!)
        if (!exited)
          void worker.terminate().then(release, (error) => {
            this.failures.push(error)
            release()
          })
      }
      const abort = () => finish(new Error(name + ' worker aborted'))
      signal.addEventListener('abort', abort, { once: true })
      worker.on('message', (message: { type: string; progress?: P; snapshot?: T; error?: string }) => {
        if (settled) return
        if (message.type === 'progress' && message.progress) onProgress(message.progress)
        if (message.type === 'success' && message.snapshot) finish(undefined, message.snapshot)
        if (message.type === 'error') finish(new Error(message.error ?? name + ' worker failed'))
      })
      worker.once('error', (error) => finish(error instanceof Error ? error : new Error(String(error))))
      worker.once('exit', (code) => {
        finish(new Error(name + ' worker exited with code ' + code), undefined, true)
        release()
      })
    })
  }
  close(): Promise<void> {
    return (this.closing ??= Promise.all(this.exits).then(() => {
      if (this.failures.length) throw new AggregateError(this.failures, 'Analysis worker termination failed')
    }))
  }
}
