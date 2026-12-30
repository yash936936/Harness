import { LocalApiRouteError, type LocalApiMutationRoute, type LocalApiHandler } from './local-api.js'
import type { ExternalMemorySetupService } from '../bundles/memory-external/setup.js'
import { ExternalMemoryError } from '../bundles/memory-external/types.js'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function createExternalMemoryReadRoutes(service: ExternalMemorySetupService): Readonly<Record<string, LocalApiHandler>> {
  return { '/api/v1/external-memory': () => service.status() }
}

export function createExternalMemoryMutationRoutes(service: ExternalMemorySetupService): Readonly<Record<string, LocalApiMutationRoute>> {
  const action = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn() }
    catch (error) {
      if (error instanceof TypeError) throw new LocalApiRouteError(400, 'invalid_request', 'external memory request is invalid')
      if (error instanceof ExternalMemoryError) throw new LocalApiRouteError(409, 'conflict', error.message)
      if (error instanceof Error && /consent is required|not configured|expired or unknown|already/i.test(error.message)) {
        throw new LocalApiRouteError(409, 'conflict', error.message)
      }
      throw error
    }
  }
  return {
    '/api/v1/external-memory/test': {
      validate: (value) => record(value) && ['transport','endpoint','apiKey','searchTool','writeTool'].every((key) => key in value) &&
        Object.keys(value).every((key) => ['transport','endpoint','apiKey','searchTool','writeTool'].includes(key)),
      handle: ({ request }) => action(() => service.test(request.body)),
    },
    '/api/v1/external-memory/save': {
      validate: (value) => record(value) && Object.keys(value).length === 1 && typeof value.testId === 'string',
      handle: ({ request }) => action(() => service.save(request.body)),
    },
    '/api/v1/external-memory/consent/grant': {
      validate: (value) => record(value) && Object.keys(value).length === 1 && value.confirm === true,
      handle: ({ request }) => action(() => service.grantConsent(request.body)),
    },
    '/api/v1/external-memory/consent/revoke': {
      validate: (value) => record(value) && Object.keys(value).length === 1 && value.confirm === true,
      handle: ({ request }) => action(() => service.revokeConsent(request.body)),
    },
    '/api/v1/external-memory/enable': {
      validate: (value) => record(value) && Object.keys(value).length === 1 && typeof value.enabled === 'boolean',
      handle: ({ request }) => action(() => service.setEnabled(request.body)),
    },
    '/api/v1/external-memory/auto-write': {
      validate: (value) => record(value) && Object.keys(value).length === 1 && typeof value.enabled === 'boolean',
      handle: ({ request }) => action(() => service.setAutoWrite(request.body)),
    },
    '/api/v1/external-memory/remove': {
      validate: (value) => record(value) && Object.keys(value).length === 1 && value.confirm === true,
      handle: ({ request }) => action(() => service.remove(request.body)),
    },
  }
}
