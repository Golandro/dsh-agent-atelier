/**
 * Control-domain types (ticket 11): the composed document an editor reads, the
 * edits it produces, the write plan and report the commit path speaks, the
 * registry-edit union, and the snapshot/query shapes a list view renders from.
 *
 * Shapes here are domain data, not view models: no character offsets, no
 * editor ranges, no fold state. The frozen contract types
 * (`src/contract/types.ts`) are reused as-is wherever a read surface already
 * froze them; this file only adds what the write side needs.
 */
import type {
  AgentDefinition,
  FrontmatterField,
  AgentDiagnostic,
  AgentOrigin,
  AgentSource,
  AliasDefinition,
  AliasDiagnostic,
  AliasFinding,
  AliasRegistryLayerSnapshot,
  AliasRegistryLayerSource,
  AssemblyPlan,
  DiagnosticWire,
  GroupSelectionRecord,
  GroupSelectionResolution,
  ManagementDiagnostic,
  ModelDefinition,
  PolicyManagerOutcome,
  WriteReportDigest,
  WriteDiagnosticKey,
} from '../contract/index.ts'

import type { ModelLandingReadOnlyReason } from './model-entry.ts'
import type { AgentDiagnosticsCounts, AgentResource } from './client-contract/read-resources.ts'

/** Re-export the contract-owned field union so the control public entry keeps its shape. */
export type { FrontmatterField } from '../contract/index.ts'

/** The two editable parts of a v1 document (single file, no clips — Q1 ruling). */
export type BlockId = 'frontmatter' | 'prose'

/** One editable part of a composed document. */
export interface ComposedBlock {
  readonly id: BlockId
  /** Same vocabulary as `id` today; a wider kind arrives with clips (ticket 14). */
  readonly kind: BlockId
  /** The file this block is written back to; v1 composes single files, so it is the document path. */
  readonly file: string
  /**
   * Raw text of the block. Byte-exact round-trip is the write path's source of
   * truth (D14): the frontmatter block keeps the newline before the closing
   * fence, and the prose block is the raw body — not the trimmed `body` the
   * frozen `AgentDefinition` carries.
   */
  readonly text: string
}

/** How the frontmatter block is framed in the file's raw bytes. */
export type DocumentFramingKind = 'plain' | 'fenced'

/** Shared base of the two framings: the discriminant. */
export interface DocumentFramingBase {
  readonly kind: DocumentFramingKind
}

/** A plain document with no fences. */
export interface PlainDocumentFraming extends DocumentFramingBase {
  readonly kind: 'plain'
}

/** A fenced document; the raw fence bytes are kept so reassembly is byte-exact (CRLF included). */
export interface FencedDocumentFraming extends DocumentFramingBase {
  readonly kind: 'fenced'
  readonly opening: string
  readonly closing: string
}

/** How the frontmatter block is framed in the file's raw bytes. */
export type DocumentFraming = PlainDocumentFraming | FencedDocumentFraming

/** One agent document as the editor reads it. */
export interface ComposedAgentDocument {
  readonly agentName: string
  /** Absolute path of the document file. */
  readonly path: string
  readonly source: AgentSource
  readonly origin: AgentOrigin
  readonly providerId: string
  /** Raw text between the fences; `''` for a plain document or an empty block. */
  readonly frontmatterText: string
  /** Raw body after the closing fence (the whole text for a plain document). */
  readonly bodyText: string
  /** The file as it was when composed; commit refuses to overwrite a different disk state. */
  readonly baseText: string
  readonly framing: DocumentFraming
  readonly blocks: readonly ComposedBlock[]
}

/** Value of one field edit: a scalar, a list, or a removal. */
export type FrontmatterFieldValue = string | readonly string[] | undefined

/** Discriminant of every document edit. */
export type DocumentEditKind = 'setBlockText' | 'setFrontmatterField'

/** Shared base of every document edit: the target agent and the discriminant. */
export interface DocumentEditBase {
  readonly kind: DocumentEditKind
  readonly agentName: string
}

/** Replace one block's raw text. */
export interface SetBlockTextEdit extends DocumentEditBase {
  readonly kind: 'setBlockText'
  readonly blockId: BlockId
  readonly text: string
}

/** Set or remove one frontmatter field. */
export interface SetFrontmatterFieldEdit extends DocumentEditBase {
  readonly kind: 'setFrontmatterField'
  readonly field: FrontmatterField
  readonly value: FrontmatterFieldValue
}

/** One edit to a composed document. */
export type DocumentEdit = SetBlockTextEdit | SetFrontmatterFieldEdit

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
  /** Normalized group-selection operation of a rejection (#265). */
  readonly operation?: GroupSelectionOperationKind | undefined
  /** Faithful policy-manager outcome vocabulary carried by a rejection (#265). */
  readonly outcome?: PolicyManagerOutcome | undefined
  /** Machine-readable management diagnostics carried by a rejection (#265). */
  readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
  /** Member addressed by a member-level group-availability rejection (#266). */
  readonly member?: string | undefined
  /** Group-availability action of a group-availability rejection (#266). */
  readonly action?: GroupAvailabilityAction | undefined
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
  | { readonly kind: 'report'; readonly report: WriteReport }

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

/** The five group-selection write operations (#233 / #234 / #265). */
export type GroupSelectionOperationKind = 'selectAll' | 'clear' | 'invert' | 'unlink' | 'deleteGroupState'

/**
 * One group-selection operation: either the operation kind directly (with an
 * optional top-level `entry` for `unlink`), or a discriminated object carrying
 * its own `entry`. The server normalizes both forms; members are never sent.
 */
export type GroupSelectionOperation =
  | GroupSelectionOperationKind
  | {
      readonly kind: GroupSelectionOperationKind
      readonly entry?: string | undefined
    }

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

/** The two group-availability actions (#240 / #266): enable the whole group or disable it. */
export type GroupAvailabilityAction = 'open' | 'close'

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

/** Discriminant of every registry tuning edit. */
export type RegistryEditKind =
  | 'setAvailable'
  | 'setSysPrompt'
  | 'setModelGroup'
  | 'remapAlias'
  | 'deleteAlias'
  | 'deleteModel'
  | 'addAlias'
  | 'addModel'

/** Shared base of every registry edit: the discriminant. */
export interface RegistryEditBase {
  readonly kind: RegistryEditKind
}

/** Shared base of edits that address an existing model entry by name. */
export interface ModelRegistryEditBase extends RegistryEditBase {
  readonly modelName: string
}

/** Shared base of edits that address an existing alias by name. */
export interface AliasRegistryEditBase extends RegistryEditBase {
  readonly alias: string
}

/** Shared base of the two add edits: each lands in a named layer file. */
export interface RegistryAddEditBase extends RegistryEditBase {
  /** Which layer file to write; the `built-in` pointer is not user-editable. */
  readonly source: AliasRegistryLayerSource
}

/** Flip one model entry's `available` switch. */
export interface SetAvailableRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'setAvailable'
  readonly available: boolean
}

/** Set or clear one model entry's system prompt. */
export interface SetSysPromptRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'setSysPrompt'
  readonly sysPrompt: string | undefined
}

/** Set or clear one model entry's model-group membership. */
export interface SetModelGroupRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'setModelGroup'
  readonly modelGroup: string | undefined
}

/** Point one alias at another model entry. */
export interface RemapAliasRegistryEdit extends AliasRegistryEditBase {
  readonly kind: 'remapAlias'
  readonly target: string
}

/** Delete one alias declaration. */
export interface DeleteAliasRegistryEdit extends AliasRegistryEditBase {
  readonly kind: 'deleteAlias'
}

/** Delete one model entry declaration. */
export interface DeleteModelRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'deleteModel'
}

/** Add one alias declaration to a named layer. */
export interface AddAliasRegistryEdit extends RegistryAddEditBase {
  readonly kind: 'addAlias'
  readonly alias: string
  readonly target: string
}

/** Add one model entry declaration to a named layer. */
export interface AddModelRegistryEdit extends RegistryAddEditBase {
  readonly kind: 'addModel'
  readonly modelName: string
  readonly provider: string
  readonly model: string
  readonly sysPrompt?: string | undefined
  /** Optional `modelGroup` membership declaration; absent or `''` writes no field. */
  readonly modelGroup?: string | undefined
  /** Absent means available, exactly as the reader defaults it. */
  readonly available?: boolean | undefined
}

/** A registry.yaml tuning edit; each kind lands in exactly one layer file. */
export type RegistryEdit =
  | SetAvailableRegistryEdit
  | SetSysPromptRegistryEdit
  | SetModelGroupRegistryEdit
  | RemapAliasRegistryEdit
  | DeleteAliasRegistryEdit
  | DeleteModelRegistryEdit
  | AddAliasRegistryEdit
  | AddModelRegistryEdit

/** Which scan produced a normalized finding. */
export type ControlFindingOrigin = 'agent-scan' | 'registry-layer' | 'cross-layer'

/** Shared base of normalized findings: the origin discriminant. */
export interface ControlFindingBase {
  readonly origin: ControlFindingOrigin
}

/** A finding from the agent scan. */
export interface AgentScanFinding extends ControlFindingBase {
  readonly origin: 'agent-scan'
  readonly diagnostic: AgentDiagnostic
}

/** A finding from a dropped registry layer. */
export interface RegistryLayerFinding extends ControlFindingBase {
  readonly origin: 'registry-layer'
  readonly diagnostic: AliasDiagnostic
}

/** A finding from the cross-layer inspection. */
export interface CrossLayerFinding extends ControlFindingBase {
  readonly origin: 'cross-layer'
  readonly finding: AliasFinding
}

/**
 * One normalized finding: which scan produced it decides its shape. The UI
 * renders this one list and must not re-merge the three families itself.
 */
export type ControlFinding = AgentScanFinding | RegistryLayerFinding | CrossLayerFinding

/** Everything a settings view's first render needs, in one read. */
/**
 * Which workspace scope a snapshot was read in (ticket 37): what the caller
 * asked for and the project root the registries actually resolved.
 *
 * The two differ when the requested directory is not itself a project root —
 * the registries walk up to the nearest `.git` marker. `cwd: null` means the
 * caller asked for user-global (no project layer at all); `projectRoot: null`
 * means no project layer was scanned (user-global, or the requested directory
 * is gone).
 */
export interface ControlScope {
  /** Requested workspace directory after the host default; `null` = user-global. */
  readonly cwd: string | null
  /** Project root the registries resolved; `null` when no project layer was scanned. */
  readonly projectRoot: string | null
}

/** Payload of the `/state` read: the requested cwd plus the resolved scope. */
export interface ControlStatePayload {
  readonly cwd: string | null
  readonly scope: ControlScope
}

/**
 * One snapshot agent: the discovery metadata without the document body. The
 * body moved to resource reads (entry detail + chunk subresources); snapshot
 * consumers never receive it over HTTP/RPC.
 */
export type SnapshotAgent = Omit<AgentDefinition, 'body'> & { readonly body?: string | undefined }

export interface ControlSnapshot {
  readonly agents: readonly SnapshotAgent[]
  /** Merged effective models: one entry per name, the first layer to declare it wins. */
  readonly models: readonly ModelDefinition[]
  /** Merged effective aliases: same order rule as {@link models}; the built-in pointer is last. */
  readonly aliases: readonly AliasDefinition[]
  /**
   * The layer projection behind {@link models}/{@link aliases} (ticket 57):
   * each registry.yaml layer's own declarations, highest precedence first. The
   * workspace layer is absent for a user-global read; the global layer is
   * always present, possibly empty. The UI renders the spaces and shadowing
   * from this, never by re-merging.
   */
  readonly registryLayers: readonly AliasRegistryLayerSnapshot[]
  readonly agentDiagnostics: readonly AgentDiagnostic[]
  readonly aliasDiagnostics: readonly AliasDiagnostic[]
  readonly findings: readonly ControlFinding[]
  /**
   * Per-agent assembly plans keyed by agent name (ticket 04). An absent key
   * means the chain cannot resolve, or no assembly provider is mounted; the
   * advisor panel renders that row as unavailable instead of inventing a plan.
   */
  readonly assemblies: Readonly<Partial<Record<string, AssemblyPlan>>>
  /**
   * The scope this snapshot was read in (ticket 37). Always filled: `scope` is
   * the answer to "which directories did you actually scan", so a snapshot
   * without it would force every consumer to invent a fallback.
   */
  readonly scope: ControlScope
}

/** Query options of the agent list; the view's filter/sort config compiles into it. */
export interface AgentListQuery {
  /** Which discovery root layer to show; `undefined` shows all. */
  readonly layer?: 'project' | 'user' | 'bundled' | undefined
  /** Case-insensitive haystack over agent name, display name and description. */
  readonly text?: string | undefined
  /** Only rows with at least one error or hint. */
  readonly onlyIssues?: boolean | undefined
  /** Row order; `undefined` sorts by name. */
  readonly sort?: 'name' | 'layer' | 'issues' | 'models' | undefined
  /** Sort direction; `undefined` is ascending. */
  readonly direction?: 'asc' | 'desc' | undefined
}

/** One list row: the agent plus its issue counts (hints weigh less than errors). */
export interface AgentRow {
  readonly agent: AgentResource
  /** Server-side lightweight counts taken straight from `agent.diagnostics` (#275). */
  readonly diagnostics: AgentDiagnosticsCounts
}
