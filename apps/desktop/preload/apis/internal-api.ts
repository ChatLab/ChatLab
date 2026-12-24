import { request, send, subscribe } from '../ipc'

export const internalApi = {
  getEndpoint: request('internal-api:getEndpoint'),
  setInteractive: (ready: boolean) => send('app:interactive', ready),
  onPrepareExit(flush: () => Promise<boolean>) {
    const stop = subscribe('app:prepareExit', async (id) => {
      const saved = await flush().catch(() => false)
      send('app:preferencesFlushed', id, saved)
    })
    send('app:preferencesReady')
    return stop
  },
}
