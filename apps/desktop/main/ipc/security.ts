import type { IpcContext } from './types'
import {
  changePassword,
  getLockConfig,
  getLockState,
  lockApp,
  resetAppLockPassword,
  setPassword,
  unlockApp,
  updateLockConfig,
} from '../security/lock-manager'

export function registerSecurityHandlers(ctx: IpcContext): void {
  ctx.handle('app-lock:getConfig', getLockConfig)
  ctx.handle('app-lock:getState', getLockState)
  ctx.handle('app-lock:lock', lockApp)
  ctx.handle('app-lock:unlock', (_event, password: unknown) => unlockApp(password))
  ctx.handle('app-lock:setPassword', (_event, password: unknown) => setPassword(password))
  ctx.handle('app-lock:changePassword', (_event, oldPassword: unknown, newPassword: unknown) =>
    changePassword(oldPassword, newPassword)
  )
  ctx.handle('app-lock:resetPassword', resetAppLockPassword)
  ctx.handle('app-lock:updateConfig', (_event, updates: unknown) => updateLockConfig(updates))
}
