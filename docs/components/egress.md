# Component: egress

> Area type: bundle. Location: `src/bundles/egress/`. This guide describes the current implementation.

## Purpose

Controls outbound data per project. It requires explicit consent for remote destinations, restricts remote calls to configured hostnames, and redacts registered secret values from outbound payloads and session-log events.

## Route (how control reaches it)

Profiles install `EgressPolicy` as `ctx.egress`. The model-adapter injects it as a required dependency before remote provider calls. The service also registers a session-log redactor when a log service is present. Callers use its consent, allowlist, and redaction methods rather than implementing their own checks.

## Config surface and invariants

- `projectId` is required and consent is scoped to that project.
- `consentStore` selects persistence; the default is in-memory.
- `allowedHosts` is an explicit hostname allowlist. An empty list allows no remote host.
- `addAllowedHost(host, userConfirmed)` adds one exact public DNS hostname only when the caller passes explicit confirmation. It rejects IP literals, wildcards, URL components, and local/private hostnames. `removeAllowedHost(host)` revokes that hostname from the in-memory project allowlist.
- `secrets` registers named values for redaction. Longer values are replaced first.
- Remote calls require both project consent and an allowed destination.
- The UI provider-setup flow uses this policy for model-provider egress only. Sandbox-provider consent and host allowlisting are a separate destination under D-117/D-118; never reuse this model consent record for sandbox network access.
- Provider API keys remain in provider configuration and are added at the HTTP layer, not placed in model-visible request objects.

## Known limits

- This is an egress policy layer, not a general-purpose secret vault or network firewall.
- Redaction only covers values registered with the service.
- Consent does not establish that a remote provider's retention or training policy is acceptable.
- See D-029 and D-054.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/egress/index.ts` | `EgressConfig`, `EgressPolicy`, `name`, `apply`, `FileConsentStore`, `MemoryConsentStore` | **(no header comment)** |
| `src/bundles/egress/store.ts` | `MemoryConsentStore`, `FileConsentStore` | **(no header comment)** |
| `src/bundles/egress/transport.ts` | `NO_REDIRECT`, `isRedirect`, `redirectMessage`, `insecureTransportProblem` | Transport rules shared by every provider that can reach a non-loopback host (SEC-02). |
| `src/bundles/egress/types.ts` | `ConsentRecord`, `ConsentStore`, `EgressStatus`, `EgressErrorKind`, `EgressError` | A project's decision on whether anything may leave this machine for it. |

**Imports other areas:** (none)

**Tests:** `test/egress.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
