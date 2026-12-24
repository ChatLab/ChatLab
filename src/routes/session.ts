import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import type { AnalysisSession } from '@/types/base'

/** Only chat routes own a primary session. Panels may display records from other sources. */
export function getRouteSessionId(route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params'>): string | null {
  if (route.name !== 'group-chat' && route.name !== 'private-chat') return null
  const id = route.params.id
  return typeof id === 'string' ? id.trim() || null : null
}

export function getSessionRoute({ type, id }: Pick<AnalysisSession, 'type' | 'id'>) {
  return { name: type === 'private' ? 'private-chat' : 'group-chat', params: { id } }
}

export async function deleteSessionAndLeave(
  router: Router,
  id: string,
  deleteSession: (id: string) => Promise<boolean>
) {
  const deleted = await deleteSession(id)
  if (deleted && getRouteSessionId(router.currentRoute.value) === id) {
    await router.replace('/')
  }
}
