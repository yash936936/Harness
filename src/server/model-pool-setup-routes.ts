import { LocalApiRouteError, type LocalApiMutationRoute } from './local-api.js'
import type { ModelPoolProviderSetupService } from './model-pool-setup.js'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function idBody(value: unknown): value is { id: string } {
  return record(value) && Object.keys(value).length === 1 && typeof value.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,57}$/.test(value.id)
}
function confirmation(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 1 && value.confirm === true
}
function saveBody(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 4 && typeof value.testId === 'string' &&
    value.testId.length > 0 && value.bindingConsent === true && value.projectHostConsent === true && value.projectConsent === true
}
function testBody(value: unknown): boolean {
  return record(value) && Object.keys(value).length > 0 && value.acknowledgeRemote === true
}
function updateBody(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 2 && typeof value.id === 'string' && record(value.changes)
}
function idConfirmation(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 2 && typeof value.id === 'string' &&
    /^[a-z0-9][a-z0-9._-]{0,57}$/.test(value.id) && value.confirm === true
}
function hostConfirmation(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 2 && typeof value.host === 'string' &&
    value.host.length > 0 && value.confirm === true
}
function hostBody(value: unknown): boolean {
  return record(value) && Object.keys(value).length === 1 && typeof value.host === 'string'
}

export function createModelPoolSetupMutationRoutes(
  service: ModelPoolProviderSetupService,
): Readonly<Record<string, LocalApiMutationRoute>> {
  return {
    '/api/v1/model-pool/providers/test': {
      validate: testBody,
      handle: ({ request }) => modelPoolSetupAction(() => service.test(request.body)),
    },
    '/api/v1/model-pool/providers/save': {
      validate: saveBody,
      handle: ({ request }) => modelPoolSetupAction(() => service.save(request.body)),
    },
    '/api/v1/model-pool/entry/update': {
      validate: updateBody,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        const body = request.body as { id: string; changes: Record<string, unknown> }
        await service.updateEntry(body.id, body.changes)
        return { updated: true, id: body.id }
      }),
    },
    '/api/v1/model-pool/entry/delete': {
      validate: idBody,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        const body = request.body as { id: string }
        await service.deleteEntry(body.id)
        return { deleted: true, id: body.id }
      }),
    },
    '/api/v1/model-pool/entry/grant-binding': {
      validate: idConfirmation,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        const body = request.body as { id: string }
        await service.grantBindingConsent(body.id)
        return { granted: true, id: body.id }
      }),
    },
    '/api/v1/model-pool/entry/revoke-binding': {
      validate: idBody,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        const body = request.body as { id: string }
        await service.revokeBindingConsent(body.id)
        return { revoked: true, id: body.id }
      }),
    },
    '/api/v1/model-pool/host/grant': {
      validate: hostConfirmation,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        const body = request.body as { host: string }
        await service.grantHostConsent(body.host)
        return { granted: true, host: body.host }
      }),
    },
    '/api/v1/model-pool/host/revoke': {
      validate: hostBody,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        const body = request.body as { host: string }
        await service.revokeHostConsent(body.host)
        return { revoked: true, host: body.host }
      }),
    },
    '/api/v1/model-pool/settings': {
      validate: (value) => record(value) && Object.keys(value).length === 10,
      handle: ({ request }) => modelPoolSetupAction(async () => {
        await service.updateSettings(request.body)
        return { updated: true }
      }),
    },
    '/api/v1/model-pool/project-consent/grant': {
      validate: confirmation,
      handle: () => modelPoolSetupAction(async () => { await service.grantProjectConsent(); return { granted: true } }),
    },
    '/api/v1/model-pool/project-consent/revoke': {
      validate: confirmation,
      handle: () => modelPoolSetupAction(async () => { await service.revokeProjectConsent(); return { revoked: true } }),
    },
  }
}

async function modelPoolSetupAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof TypeError) throw new LocalApiRouteError(400, 'invalid_request', 'model-pool setup request is invalid')
    if (error instanceof Error && /already registered|already exists|already being saved|expired or unknown|consent is required|not found|not allowed|cannot clear/.test(error.message)) {
      throw new LocalApiRouteError(409, 'conflict', error.message)
    }
    throw error
  }
}
