/**
 * Write-face contract shapes (#302 / #288 / #306), pure types in the write
 * kernel sublayer: write plans, rejections, per-file results/reports and the
 * resource write request/result DTOs. No runtime code lives here.
 */
import type {
  DiagnosticWire,
  ManagementDiagnostic,
  PolicyManagerOutcome,
  WriteDiagnosticKey,
  WriteReportDigest,
} from '../../contract/index.ts'
import type { AgentDefinition, AliasDefinition, ModelDefinition } from '../../contract/index.ts'
import type { BlockId, DocumentEdit } from '../document/types.ts'
import type { AgentDiagnosticsCounts, AgentResource, ModelResource } from '../client-contract/read-resources.ts'
import type { ModelLandingReadOnlyReason } from '../../catalog/index.ts'
import type { RegistryEdit } from './registry-edit-contract.ts'

/** One per-file write: what to write, which blocks it covers, and what it was based on. */
export interface WritePlanEntry {
  /**
   * Agent identity this file was planned for (the document's `agentName`).
   * Kept so a commit can map successful file writes back to their Agent
   * resource for the post-write digest read (#249) without re-deriving it
   * from the path.
   */
  readonly agentName?: string | undefined
  /** Resource kind this entry was planned for (new resource write kernel; legacy doc plans omit it). */
  readonly resourceKind?: WriteResourceKind | undefined
  /** Resource identity this entry was planned for (new resource write kernel; legacy doc plans omit it). */
  readonly resourceName?: string | undefined
  readonly file: string
  readonly content: string
  readonly blockIds: readonly BlockId[]
  /** Document text as it was when composed; commit refuses to overwrite a different disk state. */
  readonly baseText: string
  /** Registry layer file did not exist at plan time; commit may create it at baseText `''`. */
  readonly createFile?: true | undefined
  /** Original input indices of the edits merged into this entry (resource write kernel only). */
  readonly editIndices?: readonly number[] | undefined
}

/** Why one edit produced no write. */
export type WriteRejectionCode =
  | 'unknown-agent'
  | 'unknown-block'
  | 'invalid-field'
  | 'unparseable-frontmatter'
  | 'invalid-edit'
  | 'not-found'
  | 'read-only'
  | 'invalid-content'
  | 'io-error'
  | 'invalid-group-key'
  | 'invalid-group-entry'
  | 'unknown-group'
  | 'orphan-group-record'
  | 'unknown-layer'
  | 'unlinked'
  | 'host-owned'
  | 'capability-missing'
  | 'manager-failure'
  | 'manager-unknown'
  | 'corrupt-group-state'
  | 'unavailable-layer'
  | 'invalid-selection'

/** One edit that planning refused; data, never a throw. */
export interface WriteRejection extends DiagnosticWire<WriteDiagnosticKey> {
  readonly code: WriteRejectionCode
  /** Human-readable, one line, safe to show in the UI. */
  readonly message: string
  /** Index of the refused edit in the caller's edit list. */
  readonly editIndex: number
  /** Target layer file, when planning had resolved one before refusing the edit. */
  readonly file?: string | undefined
  /** Group key of a group-selection rejection (#265); absent for edit rejections. */
  readonly groupKey?: string | undefined
  /** Target layer name of a group-selection rejection (#265). */
  readonly layer?: string | undefined
  /**
   * Normalized group-selection operation of a rejection (#265). The literal
   * union mirrors the model-group operation vocabulary without importing the
   * subpackage, so the kernel stays free of model-group dependencies.
   */
  readonly operation?: 'selectAll' | 'clear' | 'invert' | 'unlink' | 'deleteGroupState' | undefined
  /** Faithful policy-manager outcome vocabulary carried by a rejection (#265). */
  readonly outcome?: PolicyManagerOutcome | undefined
  /** Machine-readable management diagnostics carried by a rejection (#265). */
  readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
  /** Member addressed by a member-level group-availability rejection (#266). */
  readonly member?: string | undefined
  /** Group-availability action of a group-availability rejection (#266). */
  readonly action?: 'open' | 'close' | undefined
  /** Machine read-only reason carried by a group-availability rejection (#266). */
  readonly reason?: ModelLandingReadOnlyReason | undefined
}

/** The result of planning edits: pure — same document and edits, same plan; no I/O. */
export interface WritePlan {
  readonly entries: readonly WritePlanEntry[]
  readonly rejections: readonly WriteRejection[]
  /** Opaque read-set base produced by the resource write kernel (legacy projections omit it). */
  readonly base?: string | undefined
}

/** Why one file write failed. */
export type WriteFailureCode = 'conflict' | 'invalid-content' | 'io-error' | 'invalid-edit' | 'not-found' | 'read-only'

/** Shared base of a per-file commit result: the success discriminant. */
export interface WriteResultBase {
  readonly ok: boolean
  /** Original input indices of the edits merged into this file row (resource write kernel only). */
  readonly editIndices?: readonly number[] | undefined
}

/** One file's successful commit result. */
export interface WriteSuccess extends WriteResultBase {
  readonly ok: true
  readonly file: string
  /** Net-zero plan: the file already holds the target bytes and was not rewritten. */
  readonly unchanged?: true | undefined
}

/** One file's failed commit result, carrying the keyed wire fields when present. */
export interface WriteFailure extends WriteResultBase, DiagnosticWire<WriteDiagnosticKey> {
  readonly ok: false
  /** The file the failure is about, when one was determined. */
  readonly file: string | undefined
  readonly code: WriteFailureCode
  /** Human-readable, one line, safe to show in the UI. */
  readonly message: string
}

/** One file's commit result. */
export type WriteResult = WriteSuccess | WriteFailure

/** The three single-entity resources the unified write kernel serves (#226/#228). */
export type WriteResourceKind = 'agent' | 'model' | 'alias'

/** One resource write target: the entity kind and its stable name. */
export interface WriteResourceTarget {
  readonly kind: WriteResourceKind
  readonly name: string
}

/** One edit accepted by a resource adapter: the existing document or registry edit vocabulary. */
export type ResourceWriteEdit = DocumentEdit | RegistryEdit

/** One single-entity resource write request (#228): target, patches, optional plan base. */
export interface ResourceWriteRequest {
  readonly resource: WriteResourceTarget
  readonly edits: readonly ResourceWriteEdit[]
  /** Opaque base returned by the resource plan; absent keeps the replan-at-apply semantics. */
  readonly base?: string | undefined
  /**
   * Optional strict agent identity (#261): when present for an agent resource
   * the reader selects exactly this provider/origin/name triple instead of the
   * name-only legacy lookup; an unknown or mismatched triple is an envelope
   * `invalid-request`.
   */
  readonly identity?: { readonly providerId: string; readonly origin: string } | undefined
}

/** Domain answer of `applyResourcePlan`: stale base, plan rejections, or an executed report. */
export type ResourceApplyResult =
  | { readonly kind: 'stale-plan' }
  | { readonly kind: 'plan-rejected'; readonly rejections: readonly WriteRejection[] }
  | {
      readonly kind: 'report'
      readonly report: WriteReport
      /**
       * Thin post-write resource representation (#293 / W3-2): present on every
       * successful non-DELETE resource apply (including net-zero `unchanged`),
       * absent on DELETE and on write-stage failure reports. It is projected
       * from the same authoritative post-write read as `report.digests`.
       */
      readonly resource?: ResourceWriteRepresentation | undefined
    }

/** The thin server-side write representation union (#293 / #307). */
export type ResourceWriteRepresentation = AgentResource | ModelResource | AliasDefinition

/**
 * One authoritative post-write read of the written resource target (#307).
 * Raw definitions + same-generation diagnostics counts; the server projection
 * turns this into the thin resource representation without composing blocks.
 */
export type ResourceWriteAuthority =
  | { readonly kind: 'agent'; readonly agent: AgentDefinition; readonly counts: AgentDiagnosticsCounts }
  | { readonly kind: 'model'; readonly model: ModelDefinition }
  | { readonly kind: 'alias'; readonly alias: AliasDefinition }

/**
 * Commit reports write failures as data; only a post-write digest read or
 * recompute failure throws an explicit internal error (never a 200 with a
 * partial digest list).
 *
 * `digests` is required on every report (RPC + legacy compatible write
 * methods): one entry per successfully written prompt-bearing target, sorted
 * by `resourceId` ascending; it is `[]` when nothing succeeded or no target
 * carries a prompt digest. New REST resource writes do NOT use `WriteReport`:
 * per #228 they return the updated resource representation/status directly,
 * and that routing/representation wiring belongs to #259.
 */
export interface WriteReport {
  readonly results: readonly WriteResult[]
  /** Prompt digest metadata for successful write targets only. */
  readonly digests: readonly WriteReportDigest[]
}
