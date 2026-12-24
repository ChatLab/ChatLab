import { request } from '../ipc'
export type { ProxyConfig, ProxyMode } from '../../shared/ipc'
export const networkApi = {
  getProxyConfig: request('network:getProxyConfig'),
  saveProxyConfig: request('network:saveProxyConfig'),
  testProxyConnection: request('network:testProxyConnection'),
}
export const cacheApi = {
  selectDataDir: request('cache:selectDataDir'),
}
