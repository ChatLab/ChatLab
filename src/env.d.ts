/// <reference types="vite/client" />
/// <reference types="@nuxt/icon/client" />

declare const __IS_ELECTRON__: boolean | undefined
declare const __IS_WEB_WASM__: boolean | undefined

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  // 使用 Record<string, never> 避免 {} 被 ESLint 判定为过宽类型。
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}
