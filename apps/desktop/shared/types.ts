export type AppLockState = 'unlocked' | 'locked'

export type AppLockErrorCode =
  | 'busy'
  | 'locked'
  | 'disabled'
  | 'invalid-pin'
  | 'password-already-set'
  | 'password-not-set'
  | 'same-password'
  | 'wrong-password'
  | 'too-many-attempts'
  | 'save-failed'
  | 'invalid-config'
  | 'internal-error'

export interface AppLockConfig {
  enabled: boolean
  idleTimeoutMinutes: number
  lockOnStartup: boolean
}

export interface AppLockConfigUpdate {
  idleTimeoutMinutes?: number
  lockOnStartup?: boolean
}

export interface AppLockResult {
  success: boolean
  error?: AppLockErrorCode
}

export interface AppLockUnlockResult extends AppLockResult {
  wrongPassword?: boolean
  retryAfterSeconds?: number
}

export interface SecurityApi {
  getConfig: () => Promise<AppLockConfig>
  getState: () => Promise<AppLockState>
  lock: () => Promise<AppLockResult>
  unlock: (password: string) => Promise<AppLockUnlockResult>
  setPassword: (newPassword: string) => Promise<AppLockResult>
  changePassword: (oldPassword: string, newPassword: string) => Promise<AppLockResult>
  resetPassword: () => Promise<AppLockResult>
  updateConfig: (updates: AppLockConfigUpdate) => Promise<AppLockResult & { config?: AppLockConfig }>
  onLockStateChanged: (callback: (locked: boolean) => void) => () => void
}
