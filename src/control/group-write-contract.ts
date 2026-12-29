/**
 * Group write DTOs (#302 / #288), pure types in the parent control layer:
 * group-selection and group-availability requests, plans, reports, apply
 * results, terminal/stream frames and skipped rows. W4 moves this module
 * with the model-group subpackage; no runtime code lives here.
 */
import type {
  GroupSelectionRecord,
  GroupSelectionResolution,
  ManagementDiagnostic,
  PolicyManagerOutcome,
} from '../contract/index.ts'
import type {
  GroupAvailabilityAction,
  GroupSelectionOperation,
  GroupSelectionOperationKind,
} from './group-operation.ts'
import type { ModelLandingReadOnlyReason } from './write-kernel/model-entry.ts'
import type { WriteRejection, WriteReport } from './write-kernel/write-contract.ts'

/**
 * One single-group selection write request (#234 / #265): soft cwd boundary,
 * arbitrary group key in the body (never a path segment), target layer,
 * operation and optional independent plan base. `mode: 'stream'` is an RPC-only
 * hint; REST accepts the unary terminal result.
 */
export interface GroupSelectionRequest {
  readonly cwd?: string | null | undefined
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperation
  /** Unlink target when the operation is a plain string or omits its own entry. */
  readonly entry?: string | undefined
  /** Opaque plan base returned by `planGroupSelection`; mandatory for `invert`. */
  readonly base?: string | undefined
  /** Optional RPC streaming hint; REST ignores it and returns the unary result. */
  readonly mode?: 'stream' | undefined
}

/**
 * Pure plan/preview of one group-selection request: normalized canonical
 * selection (absent for `deleteGroupState`), data rejections, effective
 * members and an independently constructed opaque read-set base. A rejected
 * plan is still data (no throw, no write).
 */
export interface GroupSelectionPlan {
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string | undefined
  readonly effectiveMembers: readonly string[]
  readonly selection?: GroupSelectionRecord | undefined
  readonly rejections: readonly WriteRejection[]
  /** Independent opaque plan base (`wbase:v1:`), never a read-face/entry/chunk ETag. */
  readonly base: string
  /** True only when the canonical target already equals the current effective state. */
  readonly unchanged: boolean
  readonly managerId?: string | undefined
}

/**
 * Group-selection write report (#265): extends `WriteReport` with the
 * manager's own outcome vocabulary and machine diagnostics. `results` carries
 * only real local per-file rows (never fabricated for a manager without a
 * path); `digests` stays `[]` because this face writes no prompt payload.
 */
export interface GroupSelectionWriteReport extends WriteReport {
  readonly kind?: 'report' | undefined
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly outcome: PolicyManagerOutcome
  readonly managerId?: string | undefined
  /** Human-readable one-line summary of the manager outcome, when known. */
  readonly message?: string | undefined
  /** Whether a real atomic write happened (manager reported `changed: true`). */
  readonly changed: boolean
  /** Truthful write-state classification after the manager answered. */
  readonly writeState: 'written' | 'unchanged' | 'not-written' | 'unknown'
  readonly diagnostics: readonly ManagementDiagnostic[]
  /** Canonical target/authoritative selection when known. */
  readonly selection?: GroupSelectionRecord | undefined
  /** Authoritative effective members after a successful write. */
  readonly effectiveMembers?: readonly string[] | undefined
  /** Authoritative post-write resolution after a successful write. */
  readonly resolution?: GroupSelectionResolution | undefined
  /** Local file path returned by the manager, when it reported one. */
  readonly path?: string | undefined
  /** Present only when the target was already satisfied. */
  readonly unchanged?: true | undefined
}

/** Domain answer of `applyGroupSelection`: stale base, plan rejection or report. */
export type GroupSelectionApplyResult =
  | { readonly kind: 'stale-plan' }
  | { readonly kind: 'plan-rejected'; readonly rejections: readonly WriteRejection[] }
  | { readonly kind: 'report'; readonly report: GroupSelectionWriteReport }

/**
 * One group-availability write request (#240 / #266): soft cwd boundary, an
 * arbitrary group key carried only in the body, and the target action. Members
 * are never sent; the server expands from the current merged effective snapshot.
 */
export interface GroupAvailabilityRequest {
  readonly cwd?: string | null | undefined
  readonly group: string
  readonly action: GroupAvailabilityAction
}

/** One read-only member skipped while closing a group (#266). */
export interface GroupAvailabilitySkipped {
  readonly name: string
  readonly reason: ModelLandingReadOnlyReason
}

/**
 * Group-availability write report (#240 / #266): extends `WriteReport` with the
 * expanded group/action and the top-level `skipped` / `unchanged` facts.
 * `digests` is always `[]` (only `available` is written; no prompt payload).
 */
export interface GroupAvailabilityWriteReport extends WriteReport {
  readonly group: string
  readonly action: GroupAvailabilityAction
  readonly digests: readonly []
  /** Read-only members skipped by a `close` expansion (never hidden in result rows). */
  readonly skipped: readonly GroupAvailabilitySkipped[]
  /** Present only for a zero-write idempotent success. */
  readonly unchanged?: true | undefined
}

/** Domain answer of `applyGroupAvailability`: plan rejection or executed report (no stale-plan). */
export type GroupAvailabilityApplyResult =
  | { readonly kind: 'plan-rejected'; readonly rejections: readonly WriteRejection[] }
  | { readonly kind: 'report'; readonly report: GroupAvailabilityWriteReport }

/** Terminal stream result; `error` is used only when a post-write read fails. */
export type GroupSelectionTerminalResult =
  | GroupSelectionApplyResult
  | { readonly kind: 'error'; readonly code: string; readonly message: string }

/** First RPC stream frame: normalized scope/operation accepted before any write. */
export interface GroupSelectionAcceptedFrame {
  readonly kind: 'accepted'
  readonly cwd: string | null
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string | undefined
  readonly base?: string | undefined
}

/** Second RPC stream frame: emitted only after atomic write + post-write read succeeded. */
export interface GroupSelectionCommittedFrame {
  readonly kind: 'committed'
  readonly cwd: string | null
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly report: GroupSelectionWriteReport
}

/** Terminal RPC stream frame (success, unchanged, rejection, failure or read failure). */
export interface GroupSelectionStateFrame {
  readonly kind: 'state'
  readonly cwd: string | null
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly result: GroupSelectionTerminalResult
  readonly report?: GroupSelectionWriteReport | undefined
  readonly selection?: GroupSelectionRecord | undefined
  readonly resolution?: GroupSelectionResolution | undefined
  readonly unchanged?: boolean | undefined
  readonly error?: { readonly code: string; readonly message: string } | undefined
}

/** One streamed RPC frame for a group-selection apply request. */
export type GroupSelectionStreamFrame =
  | GroupSelectionAcceptedFrame
  | GroupSelectionCommittedFrame
  | GroupSelectionStateFrame
