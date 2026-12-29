/**
 * Public entry of the policy-management subpackage (#262 / #295 / #308).
 *
 * Matrix layer `control/policy-management` (not browser-safe); it owns the
 * generic policy manager service shape: effect-scoped registration lifecycle,
 * read-time resource ownership derivation, explicit capability prevalidation
 * and the generic data-shaped call router. It never imports the model-group
 * subpackage, never performs storage I/O and only type-references contract.
 *
 * The registry is a plain-object atelier service (effect-scoped registration,
 * stable unique ids, explicit capabilities, no method probing). Ownership is
 * derived on read: host tags stay host-owned, provider references resolve to
 * the referenced registered manager only while version, hard-gate capability,
 * resource kind and scope all agree, otherwise the resource is `unlinked` and
 * every write is refused without fallback to the built-in generic manager or a
 * local copy. Batch resolution rejects duplicate resource keys and conflicting
 * owners with diagnostics instead of picking a winner.
 */
import {
  GENERIC_MANAGER_ID,
  MANAGEMENT_API_VERSION,
  POLICY_MANAGER_REQUIRED_CAPABILITIES,
} from '../../contract/index.ts'

import type {
  ManagementDiagnostic,
  PolicyManager,
  PolicyManagerCapabilities,
  PolicyManagerControl,
  PolicyManagerOperation,
  PolicyManagerOutcome,
  PolicyManagerRef,
  PolicyManagerResult,
  PolicyManagers,
  ResourceDeclaration,
  ResourceIdentity,
  ResourceOwnershipEntry,
  ResourceOwnershipIndex,
  ResourceOwnershipResolution,
  ResourceOwner,
  UnlinkedCause,
} from '../../contract/index.ts'

/** Options of {@link createPolicyManagers}. */
export interface CreatePolicyManagersOptions {
  /** Registry-level internal forced-effective switch; never a selection mode. */
  readonly allIn?: boolean | undefined
}

const OUTCOMES: ReadonlySet<string> = new Set([
  'ok',
  'capability-missing',
  'unlinked',
  'host-owned',
  'read-only',
  'unavailable',
  'corrupt',
  'not-found',
  'invalid-input',
  'failure',
  'unknown',
] satisfies readonly PolicyManagerOutcome[])

/** Create the plain-object policy manager registry service plus the implicit generic manager. */
export function createPolicyManagers(
  genericManager: PolicyManager,
  options: CreatePolicyManagersOptions = {},
): PolicyManagers {
  const registered: PolicyManager[] = []
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }

  return {
    apiVersion: MANAGEMENT_API_VERSION,
    genericManager,
    allIn: options.allIn === true,
    registerPolicyManager(create) {
      const controller = new AbortController()
      const control: PolicyManagerControl = { signal: controller.signal, invalidate: notify }
      let manager: PolicyManager
      try {
        manager = create(control)
      } catch (error) {
        controller.abort()
        throw error
      }
      if (manager === null || typeof manager !== 'object' || typeof manager.id !== 'string' || manager.id === '') {
        controller.abort()
        throw new Error('policy manager registration requires a non-empty string id')
      }
      if (manager.id === GENERIC_MANAGER_ID || registered.some((existing) => existing.id === manager.id)) {
        controller.abort()
        throw new Error(`policy manager id "${manager.id}" is already taken`)
      }
      registered.push(manager)
      notify()
      return () => {
        const index = registered.indexOf(manager)
        if (index >= 0) registered.splice(index, 1)
        controller.abort()
        notify()
      }
    },
    listPolicyManagers: () => [...registered],
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function unlinkedResolution(
  declaration: ResourceDeclaration,
  cause: UnlinkedCause,
  manager: PolicyManager | undefined,
  managerId: string | undefined,
): ResourceOwnershipResolution {
  const diagnostics: ManagementDiagnostic[] = [{
    code: 'unlinked-owner',
    resource: declaration.resource,
    unlinkedCause: cause,
    ...(managerId === undefined ? {} : { managerId }),
  }]
  return {
    resource: declaration.resource,
    state: 'unlinked',
    ...(manager === undefined ? {} : { manager }),
    ...(managerId === undefined ? {} : { managerId }),
    ...(declaration.owner === undefined ? {} : { owner: declaration.owner }),
    unlinkedCause: cause,
    diagnostics,
  }
}

function managerCovers(
  manager: PolicyManager,
  resource: ResourceIdentity,
): { readonly ok: true } | { readonly ok: false; readonly cause: UnlinkedCause } {
  if (manager.apiVersion !== MANAGEMENT_API_VERSION) return { ok: false, cause: 'api-version-mismatch' }
  if (manager.capabilities?.manageConfig !== true) return { ok: false, cause: 'capability-missing' }
  if (!Array.isArray(manager.resources) || !manager.resources.includes(resource.kind)) {
    return { ok: false, cause: 'resource-not-declared' }
  }
  if (!Array.isArray(manager.scopes) || !manager.scopes.includes(resource.scope)) {
    return { ok: false, cause: 'scope-not-declared' }
  }
  return { ok: true }
}

function linkedResolution(
  declaration: ResourceDeclaration,
  manager: PolicyManager,
): ResourceOwnershipResolution {
  return {
    resource: declaration.resource,
    state: 'linked',
    manager,
    managerId: manager.id,
    ...(declaration.owner === undefined ? {} : { owner: declaration.owner }),
    diagnostics: [],
  }
}

/**
 * Resolve one resource declaration's read-time ownership. `managers === undefined`
 * represents an unavailable registry (every owner reference becomes unlinked with
 * cause `registry-unavailable`). No method on a manager is probed; only the
 * declared id, version, capability bits, resources and scopes are read.
 */
export function resolveResourceOwnership(
  declaration: ResourceDeclaration,
  managers: PolicyManagers | undefined,
): ResourceOwnershipResolution {
  const { resource, owner } = declaration
  if (owner !== undefined && owner.ownerKind === 'host') {
    return {
      resource,
      state: 'host',
      owner,
      hostState: owner.state ?? 'host-owned',
      diagnostics: [],
    }
  }
  if (owner !== undefined) {
    const ref: PolicyManagerRef = owner.ref
    if (managers === undefined) return unlinkedResolution(declaration, 'registry-unavailable', undefined, ref.id)
    if (ref.apiVersion !== MANAGEMENT_API_VERSION) return unlinkedResolution(declaration, 'api-version-mismatch', undefined, ref.id)
    let list: readonly PolicyManager[]
    try {
      list = managers.listPolicyManagers()
    } catch {
      return unlinkedResolution(declaration, 'registry-unavailable', undefined, ref.id)
    }
    const manager = list.find((candidate) => candidate.id === ref.id)
    if (manager === undefined) return unlinkedResolution(declaration, 'manager-unregistered', undefined, ref.id)
    const verdict = managerCovers(manager, resource)
    if (!verdict.ok) return unlinkedResolution(declaration, verdict.cause, manager, ref.id)
    return linkedResolution(declaration, manager)
  }
  // No owner tag: non-host resources belong to the implicit generic manager.
  if (resource.scope === 'host') {
    return { resource, state: 'host', hostState: 'host-owned', diagnostics: [] }
  }
  if (managers === undefined) return unlinkedResolution(declaration, 'registry-unavailable', undefined, undefined)
  const generic = managers.genericManager
  if (generic === undefined) return unlinkedResolution(declaration, 'registry-unavailable', undefined, undefined)
  const verdict = managerCovers(generic, resource)
  if (!verdict.ok) return unlinkedResolution(declaration, verdict.cause, generic, generic.id)
  return linkedResolution(declaration, generic)
}

function identityKey(resource: ResourceIdentity): string {
  return `${resource.kind}\u0000${resource.scope}\u0000${resource.key}`
}

function ownerSignature(owner: ResourceOwner | undefined): string {
  if (owner === undefined) return 'none'
  if (owner.ownerKind === 'host') return `host:${owner.state ?? 'host-owned'}`
  return `provider:${owner.ref.id}:${owner.ref.apiVersion}`
}

/**
 * Resolve a batch of resource declarations: duplicate identities (same kind /
 * scope / key) are rejected with `duplicate-resource-key` when owners agree and
 * `owner-conflict` when they differ; no declaration in a duplicated group wins.
 */
export function resolveResourceOwnerships(
  declarations: readonly ResourceDeclaration[],
  managers: PolicyManagers | undefined,
): ResourceOwnershipIndex {
  const groups = new Map<string, number[]>()
  const diagnostics: ManagementDiagnostic[] = []
  declarations.forEach((declaration, index) => {
    const key = identityKey(declaration.resource)
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [index])
    else bucket.push(index)
  })
  const rejected = new Map<number, boolean>()
  for (const indices of groups.values()) {
    if (indices.length <= 1) continue
    const first = declarations[indices[0] ?? 0]
    if (first === undefined) continue
    const signatures = new Set(indices.map((index) => ownerSignature(declarations[index]?.owner)))
    if (signatures.size > 1) {
      for (const index of indices) {
        rejected.set(index, true)
        const declaration = declarations[index]
        if (declaration === undefined) continue
        diagnostics.push({
          code: 'owner-conflict',
          resource: declaration.resource,
          ...(declaration.owner === undefined ? {} : { conflictOwner: declaration.owner }),
        })
      }
    } else {
      for (const index of indices) rejected.set(index, true)
      diagnostics.push({ code: 'duplicate-resource-key', resource: first.resource })
    }
  }
  const entries: ResourceOwnershipEntry[] = declarations.map((declaration, index) => {
    if (rejected.get(index) === true) return { declaration, accepted: false }
    return {
      declaration,
      accepted: true,
      resolution: resolveResourceOwnership(declaration, managers),
    }
  })
  return { entries, diagnostics }
}

/** Explicit capability bits missing for one protocol operation (never method probing). */
export function missingPolicyCapabilities(
  manager: Pick<PolicyManager, 'capabilities'>,
  operation: PolicyManagerOperation,
): readonly (keyof PolicyManagerCapabilities)[] {
  const required = POLICY_MANAGER_REQUIRED_CAPABILITIES[operation]
  const capabilities = manager.capabilities
  return required.filter((capability) => capabilities?.[capability] !== true)
}

/** Whether a value is one of the closed data outcomes a policy manager may return. */
export function isPolicyManagerOutcome(value: unknown): value is PolicyManagerOutcome {
  return typeof value === 'string' && OUTCOMES.has(value)
}

/** Data-shaped outcome of one generic manager call: result, thrown failure or malformed answer. */
export type PolicyManagerCall<Value> =
  | { readonly kind: 'result'; readonly result: PolicyManagerResult<Value> }
  | { readonly kind: 'failure' }
  | { readonly kind: 'unknown' }

/**
 * Generic call router over one policy manager protocol method: exceptions become
 * `failure`, malformed answers (non-object / non-string outcome) become
 * `unknown`; a well-shaped result is returned untouched for the caller to
 * interpret. Never probes methods or retries.
 */
export async function callPolicyManager<Value>(
  manager: PolicyManager,
  invoke: (manager: PolicyManager) => Promise<PolicyManagerResult<Value>>,
): Promise<PolicyManagerCall<Value>> {
  let result: PolicyManagerResult<Value>
  try {
    result = await invoke(manager)
  } catch {
    return { kind: 'failure' }
  }
  if (result === null || typeof result !== 'object' || typeof result.outcome !== 'string') {
    return { kind: 'unknown' }
  }
  return { kind: 'result', result }
}
