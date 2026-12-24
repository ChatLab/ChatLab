import { request, listen } from '../ipc'
export type { ApiServerConfig, ApiServerStatus } from '../../shared/ipc'
export const apiServerApi = {
  getConfig: request('api:getConfig'),
  getStatus: request('api:getStatus'),
  setEnabled: request('api:setEnabled'),
  setPort: request('api:setPort'),
  regenerateToken: request('api:regenerateToken'),
  onStartupError: listen('api:startupError'),
  onImportCompleted: listen('api:importCompleted'),
}
