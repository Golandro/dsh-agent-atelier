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
  ModelDefinition,
  WriteReportDigest,
  WriteDiagnosticKey,
} from '../contract/index.ts'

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

/** One edit that planning refused; data, never a throw. */
export interface WriteRejection extends DiagnosticWire<WriteDiagnosticKey> {
  readonly code: WriteRejectionCode
  /** Human-readable, one line, safe to show in the UI. */
  readonly message: string
  /** Index of the refused edit in the caller's edit list. */
  readonly editIndex: number
  /** Target layer file, when planning had resolved one before refusing the edit. */
  readonly file?: string | undefined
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

/** Discriminant of every registry tuning edit. */
export type RegistryEditKind =
  | 'setAvailable'
  | 'setSysPrompt'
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
  /** Absent means available, exactly as the reader defaults it. */
  readonly available?: boolean | undefined
}

/** A registry.yaml tuning edit; each kind lands in exactly one layer file. */
export type RegistryEdit =
  | SetAvailableRegistryEdit
  | SetSysPromptRegistryEdit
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
  readonly agent: SnapshotAgent
  readonly errors: number
  readonly hints: number
}
