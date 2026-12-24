import type { SecurityApi } from '../../shared/types'
import { request, listen } from '../ipc'
export const securityApi: SecurityApi = {
  getConfig: request('app-lock:getConfig'),
  getState: request('app-lock:getState'),
  lock: request('app-lock:lock'),
  unlock: request('app-lock:unlock'),
  setPassword: request('app-lock:setPassword'),
  changePassword: request('app-lock:changePassword'),
  resetPassword: request('app-lock:resetPassword'),
  updateConfig: request('app-lock:updateConfig'),
  onLockStateChanged: listen('app-lock-state-changed'),
}
