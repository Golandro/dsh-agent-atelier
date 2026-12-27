/**
 * Cross-domain contracts for resource management ownership, policy managers and
 * model prompt group selection (#262; decisions #231 / #232 / #233 / #234 / #235).
 *
 * Shapes only: resource identity and owner tags, the explicit-capability policy
 * manager protocol and its plain-object registry service, the logical group
 * selection record, the read-time ownership (`unlinked`) / selection resolution
 * results, and the machine-readable management diagnostics. No runtime logic
 * lives here; implementations stay in `src/control/` and wire up in `src/dsh/host/`.
 */
import type { AliasRegistryLayerSource } from './registry-layers.ts'

/** Resource kinds registered for policy management in v1; new kinds need a contract change. */
export const RESOURCE_KINDS = Object.freeze([
  'agent-definition',
  'alias',
  'model-entry',
  'model-prompt-group-selection',
] as const)

/** One registered resource kind. */
export type ResourceKind = (typeof RESOURCE_KINDS)[number]

/** Scopes a resource can live in: project root, user home, or host-global. */
export const RESOURCE_SCOPES = Object.freeze(['project', 'user', 'host'] as const)

/** One resource scope. */
export type ResourceScope = (typeof RESOURCE_SCOPES)[number]

/** The fixed identity of one managed resource instance. */
export interface ResourceIdentity {
  readonly kind: ResourceKind
  readonly key: string
  readonly scope: ResourceScope
}

/** The two owner tag kinds: a provider-designated policy manager reference, or host ownership. */
export const OWNER_KINDS = Object.freeze(['provider', 'host'] as const)

/** One owner tag kind. */
export type OwnerKind = (typeof OWNER_KINDS)[number]

/**
 * A reference to a policy manager (not a bare id string): the stable manager id
 * and the contract version the reference was written against. Only a Provider
 * may put this reference on a resource instance.
 */
export interface PolicyManagerRef {
  readonly id: string
  readonly apiVersion: number
}

/** Read-time host ownership state, kept distinct from provider-managed resources. */
export type HostResourceState = 'host-owned' | 'host-readonly' | 'host-limited-write'

/** Owner tag pointing at a policy manager reference; only a Provider may set it. */
export interface ProviderResourceOwner {
  readonly ownerKind: 'provider'
  readonly ref: PolicyManagerRef
}

/** Owner tag marking a host resource; never routed to the generic manager. */
export interface HostResourceOwner {
  readonly ownerKind: 'host'
  readonly state?: HostResourceState | undefined
}

/** A resource instance's owner tag. Unlike `{ ownerKind, managerId }`, the manager is a reference. */
export type ResourceOwner = ProviderResourceOwner | HostResourceOwner

/** One resource instance with its optional owner tag; the tag travels with the resource, not in a second table. */
export interface ResourceDeclaration {
  readonly resource: ResourceIdentity
  readonly owner?: ResourceOwner | undefined
}

/** Version of the policy manager protocol this atelier implements. */
export const MANAGEMENT_API_VERSION = 1

/** Service key of the plain-object policy manager registry provided by the core host row. */
export const POLICY_MANAGERS_SERVICE = 'policyManagers'

/** Stable id reserved for the implicit, always-present built-in generic manager. */
export const GENERIC_MANAGER_ID = 'generic'

/** Explicit capability bits of a policy manager; never inferred from method presence. */
export interface PolicyManagerCapabilities {
  /** Hard gate: a resource owned by this manager is linked only while this is true. */
  readonly manageConfig: boolean
  readonly atomicApply: boolean
  readonly revision: boolean
  readonly unlink: boolean
  /** Optional streaming support; absence degrades explicitly to the unary terminal response. */
  readonly stream?: boolean | undefined
}

/** Operations a policy manager protocol exposes, in table order. */
export const POLICY_MANAGER_OPERATIONS = Object.freeze(['read', 'apply', 'unlink', 'delete'] as const)

/** One policy manager protocol operation. */
export type PolicyManagerOperation = (typeof POLICY_MANAGER_OPERATIONS)[number]

/** Capability bits each operation requires; `manageConfig` is the hard gate for every one. */
export const POLICY_MANAGER_REQUIRED_CAPABILITIES: Readonly<
  Record<PolicyManagerOperation, readonly (keyof PolicyManagerCapabilities)[]>
> = Object.freeze({
  read: Object.freeze(['manageConfig'] as const),
  apply: Object.freeze(['manageConfig', 'atomicApply'] as const),
  unlink: Object.freeze(['manageConfig', 'atomicApply', 'unlink'] as const),
  delete: Object.freeze(['manageConfig', 'atomicApply'] as const),
})

/** Control handle the registry hands to a manager factory. */
export interface PolicyManagerControl {
  /** Aborts when the manager is unregistered. */
  readonly signal: AbortSignal
  /** The manager's own state changed; consuming caches drop their memoised policy results. */
  invalidate(): void
}

/** Per-call roots a policy manager uses to resolve its declared layers. */
export interface PolicyManagerContext {
  readonly projectRoot?: string | undefined
  readonly dshHome: string
}

/** One layer a policy manager declares, in its own precedence order (first declaring a group key wins whole). */
export interface PolicyManagerLayer {
  /** Memorable layer name in the manager's order. */
  readonly name: string
  /** Existing catalog registry layer source this dynamic layer maps to, when any. */
  readonly source?: AliasRegistryLayerSource | undefined
  readonly path?: string | undefined
  readonly writable: boolean
}

/** Logical selection modes; `allIn` is an internal registry switch, never a mode. */
export const GROUP_SELECTION_MODES = Object.freeze(['all', 'none', 'custom'] as const)

/** One group selection mode. */
export type GroupSelectionMode = (typeof GROUP_SELECTION_MODES)[number]

/** Mode a manager declares when a group has no explicit record (`all` / `none`; never `custom`). */
export type GroupSelectionDefaultMode = Exclude<GroupSelectionMode, 'custom'>

/** Logical group selection record: `active` only carries meaning when `mode` is `custom`. */
export interface GroupSelectionRecord {
  readonly mode: GroupSelectionMode
  readonly active: readonly string[]
}

/** Where an explicit group selection record came from. */
export interface GroupSelectionSource {
  readonly managerId: string
  readonly layer?: string | undefined
  readonly source?: AliasRegistryLayerSource | undefined
  readonly path?: string | undefined
}

/** Read-time causes that turn an owned resource into `unlinked`. */
export type UnlinkedCause =
  | 'manager-unregistered'
  | 'api-version-mismatch'
  | 'capability-missing'
  | 'resource-not-declared'
  | 'scope-not-declared'
  | 'registry-unavailable'

/** Machine-readable management diagnostics; codes only, no CJK or presentation text. */
export type ManagementDiagnosticCode =
  | 'owner-conflict'
  | 'duplicate-resource-key'
  | 'unlinked-owner'
  | 'host-resource'
  | 'capability-missing'
  | 'corrupt-group-state'
  | 'duplicate-group-key'
  | 'empty-group'
  | 'orphan-group-record'
  | 'stale-active-entry'
  | 'read-only-layer'
  | 'unavailable-layer'
  | 'manager-failure'
  | 'unknown-result'

/** One management diagnostic; every field is machine-readable data. */
export interface ManagementDiagnostic {
  readonly code: ManagementDiagnosticCode
  readonly resource?: ResourceIdentity | undefined
  readonly groupKey?: string | undefined
  readonly entry?: string | undefined
  readonly entries?: readonly string[] | undefined
  readonly managerId?: string | undefined
  readonly layer?: string | undefined
  readonly path?: string | undefined
  readonly operation?: PolicyManagerOperation | undefined
  readonly unlinkedCause?: UnlinkedCause | undefined
  readonly conflictOwner?: ResourceOwner | undefined
}

/**
 * Read-time ownership of one resource instance: linked to a policy manager,
 * `unlinked` (owner ref exists but its manager cannot serve it), or host-owned.
 * `unlinked` is derived on read and never persisted or auto-relinked.
 */
export interface ResourceOwnershipResolution {
  readonly resource: ResourceIdentity
  readonly state: 'linked' | 'unlinked' | 'host'
  readonly manager?: PolicyManager | undefined
  readonly managerId?: string | undefined
  readonly owner?: ResourceOwner | undefined
  readonly unlinkedCause?: UnlinkedCause | undefined
  readonly hostState?: HostResourceState | undefined
  readonly diagnostics: readonly ManagementDiagnostic[]
}

/** One resolved entry of a resource declaration batch; rejected entries carry no resolution. */
export interface ResourceOwnershipEntry {
  readonly declaration: ResourceDeclaration
  readonly accepted: boolean
  readonly resolution?: ResourceOwnershipResolution | undefined
}

/** Batch ownership resolution plus duplicate / conflicting-owner diagnostics. */
export interface ResourceOwnershipIndex {
  readonly entries: readonly ResourceOwnershipEntry[]
  readonly diagnostics: readonly ManagementDiagnostic[]
}

/**
 * Read-time group selection state for one group key: explicit record, missing
 * (manager default applies), corrupt (never silently defaulted), unlinked (old
 * record may be kept for history but never active) or host-owned (never routed).
 */
export type GroupSelectionState =
  | {
      readonly kind: 'missing'
      readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
    }
  | {
      readonly kind: 'explicit'
      readonly record: GroupSelectionRecord
      readonly source: GroupSelectionSource
      readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
    }
  | {
      readonly kind: 'corrupt'
      readonly source?: GroupSelectionSource | undefined
      readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
    }
  | {
      readonly kind: 'unlinked'
      readonly record?: GroupSelectionRecord | undefined
      readonly source?: GroupSelectionSource | undefined
      readonly owner?: PolicyManagerRef | undefined
      readonly unlinkedCause: UnlinkedCause
      readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
    }
  | {
      readonly kind: 'host'
      readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
    }

/** Overall read status of a group selection resolution. */
export type GroupSelectionResolutionStatus = 'resolved' | 'unlinked' | 'corrupt' | 'host' | 'failed'

/**
 * Resolved selection facts for one group: effective mode, missing/explicit flag,
 * effective members E and active members A, stale explicit names, orphan flag,
 * source pointer (manager / layer when explicit), internal ALL IN state and
 * machine diagnostics. `activeMembers` is always in `effectiveMembers` order.
 */
export interface GroupSelectionResolution {
  readonly groupKey: string
  readonly status: GroupSelectionResolutionStatus
  readonly configured: boolean
  readonly mode?: GroupSelectionMode | undefined
  readonly active: readonly string[]
  readonly effectiveMembers: readonly string[]
  readonly activeMembers: readonly string[]
  readonly staleActive: readonly string[]
  readonly orphan: boolean
  readonly source?: GroupSelectionSource | undefined
  readonly managerId?: string | undefined
  readonly allIn: boolean
  readonly unlinkedCause?: UnlinkedCause | undefined
  readonly diagnostics: readonly ManagementDiagnostic[]
}

/** Data outcomes a policy manager call can return; no exception is the success path. */
export type PolicyManagerOutcome =
  | 'ok'
  | 'capability-missing'
  | 'unlinked'
  | 'host-owned'
  | 'read-only'
  | 'unavailable'
  | 'corrupt'
  | 'not-found'
  | 'invalid-input'
  | 'failure'
  | 'unknown'

/** Result of one policy manager protocol call; failures / unknowns are carried as data. */
export interface PolicyManagerResult<Value> {
  readonly outcome: PolicyManagerOutcome
  readonly value?: Value | undefined
  readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
}

/** Input of {@link PolicyManager.readGroupSelection}. */
export interface GroupSelectionReadInput {
  readonly groupKey: string
  readonly context: PolicyManagerContext
}

/** Input of {@link PolicyManager.listGroupSelections} (read-only key enumeration for orphan diagnostics). */
export interface GroupSelectionListInput {
  readonly context: PolicyManagerContext
}

/**
 * One stored group selection record found in a manager's declared layers; the
 * first declaring layer wins whole, matching the single-key read resolution.
 */
export interface GroupSelectionListEntry {
  readonly groupKey: string
  readonly layer: string
  readonly path?: string | undefined
  readonly record: GroupSelectionRecord
}

/** Input of {@link PolicyManager.applyGroupSelection}. */
export interface GroupSelectionApplyInput {
  readonly groupKey: string
  readonly layer: string
  readonly selection: GroupSelectionRecord
  readonly context: PolicyManagerContext
}

/** Input of {@link PolicyManager.deleteGroupSelection} (explicit orphan cleanup). */
export interface GroupSelectionDeleteInput {
  readonly groupKey: string
  readonly layer: string
  readonly context: PolicyManagerContext
}

/** Input of {@link PolicyManager.unlinkGroupSelection} (removes one explicit selection). */
export interface GroupSelectionUnlinkInput {
  readonly groupKey: string
  readonly layer: string
  readonly entry: string
  readonly effectiveMembers: readonly string[]
  readonly context: PolicyManagerContext
}

/** Result value of a group selection write / delete / unlink. */
export interface GroupSelectionWriteResult {
  readonly groupKey: string
  readonly layer: string
  readonly path?: string | undefined
  readonly changed: boolean
}

/**
 * One policy manager: explicit capability bits, declared resource kinds / scopes,
 * default selection mode, declared layers and the four group selection operations.
 * Consumers never probe for methods; capabilities decide whether a call is made.
 */
export interface PolicyManager {
  readonly id: string
  readonly apiVersion: number
  readonly capabilities: PolicyManagerCapabilities
  readonly resources: readonly ResourceKind[]
  readonly scopes: readonly ResourceScope[]
  readonly defaultSelectionMode: GroupSelectionDefaultMode
  listLayers(context: PolicyManagerContext): readonly PolicyManagerLayer[]
  readGroupSelection(input: GroupSelectionReadInput): Promise<PolicyManagerResult<GroupSelectionState>>
  listGroupSelections(input: GroupSelectionListInput): Promise<PolicyManagerResult<readonly GroupSelectionListEntry[]>>
  applyGroupSelection(input: GroupSelectionApplyInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
  deleteGroupSelection(input: GroupSelectionDeleteInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
  unlinkGroupSelection(input: GroupSelectionUnlinkInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
}

/**
 * The plain-object atelier service behind `ctx.policyManagers`: external policy
 * manager registration plus the implicit built-in generic manager. Registration
 * is effect-scoped (returned disposer), ids are unique, and `allIn` is the
 * registry-level internal forced-effective switch (never a selection mode).
 */
export interface PolicyManagers {
  readonly apiVersion: typeof MANAGEMENT_API_VERSION
  readonly genericManager: PolicyManager
  /** Registry-level internal forced-effective switch; service configuration / tests only. */
  readonly allIn: boolean
  /** Register one manager; duplicate or reserved id throws without partial registration. */
  registerPolicyManager(create: (control: PolicyManagerControl) => PolicyManager): () => void
  listPolicyManagers(): readonly PolicyManager[]
  onChange(listener: () => void): () => void
}
