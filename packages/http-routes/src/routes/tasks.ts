import type { FastifyInstance, FastifyReply } from 'fastify'

// A dropped socket only cancels delivery. The handler may still be writing data
// or releasing a file, so close waits for the handler itself.
const scopes = new WeakMap<FastifyInstance, ReturnType<typeof createScope>>()
export function getRouteTasks(server: FastifyInstance) {
  let scope = scopes.get(server)
  if (!scope) {
    scope = createScope(server)
    scopes.set(server, scope)
  }
  return scope
}

function createScope(server: FastifyInstance) {
  const pending = new Map<AbortController, Promise<void>>()
  let closing = false
  server.addHook('preClose', async () => {
    closing = true
    for (const controller of pending.keys()) controller.abort()
    await Promise.all(pending.values())
  })
  return async function run<T>(reply: FastifyReply, handler: (controller: AbortController) => Promise<T>) {
    if (closing) return reply.code(503).send({ error: 'Server closing' })
    const controller = new AbortController()
    const done = Promise.withResolvers<void>()
    pending.set(controller, done.promise)
    try {
      return await handler(controller)
    } finally {
      pending.delete(controller)
      done.resolve()
    }
  }
}
