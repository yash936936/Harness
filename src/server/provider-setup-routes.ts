import { LocalApiRouteError, type LocalApiMutationRoute } from './local-api.js'
import {
  validateProviderConfirmationBody,
  validateProviderSaveBody,
  validateProviderTestBody,
} from './provider-setup.js'
import type { ProviderSetupService } from './provider-setup.js'

export function createProviderSetupMutationRoutes(
  service: ProviderSetupService,
  activeRemoteProviders: () => readonly string[],
  /** Load the just-saved provider into the running process. */
  activate?: () => Promise<boolean>,
): Readonly<Record<string, LocalApiMutationRoute>> {
  return {
    '/api/v1/providers/test': {
      validate: validateProviderTestBody,
      handle: ({ request }) => providerSetupAction(() => service.test(request.body)),
    },
    '/api/v1/providers/save': {
      validate: validateProviderSaveBody,
      handle: ({ request }) => providerSetupAction(async () => {
        const saved = await service.save(request.body, activeRemoteProviders())
        // The save is already durable: if loading fails, a restart still picks it up.
        const loaded = await activate?.().catch(() => false)
        return { ...saved, restartRequired: !loaded }
      }),
    },
    '/api/v1/providers/revoke-binding-consent': {
      validate: validateProviderConfirmationBody,
      handle: async () => { await service.revokeBindingConsent(); return { revoked: true } },
    },
    '/api/v1/providers/delete': {
      validate: validateProviderConfirmationBody,
      handle: async () => { await service.deleteProvider(); return { deleted: true } },
    },
    '/api/v1/egress/grant': {
      validate: validateProviderConfirmationBody,
      handle: () => providerSetupAction(async () => { await service.grantProjectConsent(); return { granted: true } }),
    },
    '/api/v1/egress/revoke': {
      validate: validateProviderConfirmationBody,
      handle: async () => { await service.revokeProjectConsent(); return { revoked: true } },
    },
  }
}

async function providerSetupAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof TypeError) throw new LocalApiRouteError(400, 'invalid_request', 'provider setup request is invalid')
    if (error instanceof Error && /already registered|already saved|already being saved|another provider save is already in progress|expired or is unknown|binding consent is required|not on the active project model-egress allowlist|cancelled by a consent change/.test(error.message)) {
      throw new LocalApiRouteError(409, 'conflict', error.message)
    }
    throw error
  }
}
