import { request } from '../ipc'
export type { ProxyConfig, ProxyMode } from '../../shared/ipc'
export const networkApi = {
  getProxyConfig: request('network:getProxyConfig'),
  saveProxyConfig: request('network:saveProxyConfig'),
  testProxyConnection: request('network:testProxyConnection'),
}
const setDataDir = request('cache:setDataDir')
export const cacheApi = {
  selectDataDir: request('cache:selectDataDir'),
  setDataDir: (path: string | null, migrate = true) => setDataDir({ path, migrate }),
}
