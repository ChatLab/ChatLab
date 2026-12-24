import type { RouteLocationNormalizedLoaded } from 'vue-router'

/** Only chat routes own a primary session. Panels may display records from other sources. */
export function getRouteSessionId(route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params'>): string | null {
  if (route.name !== 'group-chat' && route.name !== 'private-chat') return null
  const id = route.params.id
  return typeof id === 'string' ? id.trim() || null : null
}
