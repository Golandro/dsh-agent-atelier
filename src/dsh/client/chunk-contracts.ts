/**
 * Package-local dynamic chunk contracts (ticket 05).
 *
 * The main client bundle stays a light shell: the editor, list and registry
 * surfaces ship as package-local chunks — `lib/client.editor.js`,
 * `lib/client.list.js` and `lib/client.registry.js` — that the module loader
 * loads on demand through `require.async('./client.<name>.js')` (DSH
 * `client/modules` `client/system.ts`: `CLIENT_CHUNK` name rule + `importChunk`
 * script-tag channel; the chunk file registers itself via
 * `window.__ModuleLoader__.load({ id, chunk, deps, factory })`).
 *
 * All chunk artifacts are browser release builds produced by the single-entry
 * Vite lib CJS configuration (`scripts/vite-client.config.ts` assembled from
 * `scripts/client-build/`, run by `scripts/build-client.ts`; Q4 ruling
 * 2026-10-19: browser release artifact,
 * local, no CDN, fully lazy). Platform externals come from
 * `scripts/platform-runtime.mjs`: the editor chunk is react-free and imports no
 * host runtime module; the list and registry chunks' only externals are the
 * platform-provided React runtime (`react` / `react/jsx-runtime`) and host
 * `ui-primitives`. Chunk source entries never import the main bundle or each
 * other; Vite may extract package-local shared chunks, which the loader
 * registers through `deps` before running the chunk factory, so the types below
 * are the whole cross-chunk shared surface.
 *
 * These files are the coordination seam: the main bundle consumes the chunks
 * only through these shapes, and the chunk sources under
 * `src/client/chunks/` implement exactly these exports. The main bundle source
 * still excludes that directory; the build's chunk-loader replacement turns
 * the loads into dynamic imports so the shell stays free of chunk-only
 * dependencies.
 */

import type { AliasRegistrySource, PromptPreviewHandler } from '../../contract/index.ts'
import type {
  AgentChainReport,
  AgentCollectionPayload,
  AgentResource,
  GroupAvailabilityRequest,
  GroupAvailabilityWriteReport,
  PromptLineageView,
  RegistryEdit,
  RegistryView,
  RegistryViewQuery,
  WriteFailureCode,
  WriteResult,
} from '../../control/index.ts'
import type { AtelierDict, AtelierKey, AtelierT } from '../../client/index.ts'

/** Editable block kind the editor chunk renders (v1 ruling: no clip rows). */
export type EditorBlockKind = 'frontmatter' | 'prose'

/**
 * One editable block of the composed document, byte-exact per ticket 11
 * (`ComposedBlock`): the frontmatter block is the raw text between the fences,
 * the prose block is the raw body.
 */
export interface EditorBlock {
  readonly id: string
  readonly kind: EditorBlockKind
  readonly text: string
}

/**
 * Fence framing of the composed document (ticket 11 `DocumentFraming`). The
 * editor lays the document out as `opening + blocks + closing`, keeps the
 * fence lines visible but structurally protected, and maps each block's range
 * inside the combined text.
 */
export type EditorFraming =
  | { readonly kind: 'plain' }
  | { readonly kind: 'fenced'; readonly opening: string; readonly closing: string }

/**
 * The translator seat a chunk renders through (ticket #101).
 *
 * A chunk cannot reach `ctx.locale` (the module loader's factory only receives
 * `require`), so the seat is threaded down from the shell as a **prop**: the
 * main bundle binds the namespace and hands the seat to the mount, the mount
 * forwards it to the chunk. The key union and dictionary are the client
 * entry's — a chunk only names the already-composed seat type, it does not own
 * a second key list.
 *
 * The seat's identity changes on every locale revision (the host mints a new
 * `t` per revision on purpose), which is what makes a chunk re-render on a
 * language switch: chunks are not slots, so they have no revision subscription.
 */
export type ChunkTranslator = AtelierT<AtelierKey, AtelierDict>

/** Creation options for the imperative CodeMirror document editor. */
export interface DocumentEditorOptions {
  readonly agentName: string
  /**
   * Translator seat (ticket #101). The editor chunk is react-free and its
   * chrome is imperative DOM, so the seat arrives here and is re-read on every
   * `sync`; a changed seat rebuilds the view (widgets are identity-compared).
   */
  readonly t: ChunkTranslator
  readonly framing: EditorFraming
  readonly blocks: readonly EditorBlock[]
  /** Unsaved per-block texts; a block without a draft shows its saved text. */
  readonly drafts: Readonly<Record<string, string>>
  readonly readonly?: boolean
  /** Live per-block text after user edits (never fired for external syncs). */
  onDraftText(blockId: string, text: string): void
  /** Per-block save requested from a block header. */
  onSaveBlock(blockId: string): void
  /** Per-block revert requested from a block header. */
  onRevertBlock(blockId: string): void
}

/** Imperative handle to the mounted CodeMirror editor. */
export interface DocumentEditorHandle {
  /**
   * Reconcile external state (saved block texts, drafts, structure swap):
   * drafts win where present, everything else snaps to the saved text.
   */
  sync(options: DocumentEditorOptions): void
  destroy(): void
}

/** Editor chunk exports (`lib/client.editor.js`). */
export interface EditorChunk {
  createDocumentEditor(container: HTMLElement, options: DocumentEditorOptions): DocumentEditorHandle
}

/** Kind of entity a cross-page focus request points at (ticket 60). */
export type PanelFocusKind = 'model' | 'alias' | 'agent'

/**
 * One cross-page focus target (ticket 60): an entity the receiving page
 * should locate. `source` pins the registry layer the target was seen in
 * (model / alias only); absent means the merged face. The page that cannot
 * find the target in its current space switches to the merged space itself —
 * the space segment is page-owned, the shell only routes and holds the target.
 */
export interface PanelFocus {
  readonly kind: PanelFocusKind
  readonly name: string
  readonly source?: AliasRegistrySource | undefined
}

/** Registry page a focus request lands on (ticket 60). */
export type RegistryDestination = 'models' | 'prompts'

/** Props for the lazy list view (the prototype's `AgentListProps`). */
export interface AgentListViewProps {
  /** Translator seat (ticket #101): the list chunk renders through it. */
  readonly t: ChunkTranslator
  /** `/agents` collection rows; counts come from each row's server diagnostics. */
  readonly agents: readonly AgentResource[]
  /** Selected agent name; `null` clears the selection. */
  readonly selected: string | null
  onSelect(agentName: string | null): void
}

/** List chunk exports (`lib/client.list.js`): a React component. */
export interface ListChunk {
  readonly AgentListView: (props: AgentListViewProps) => unknown
}

/**
 * Failure vocabulary of one registry write row (ticket 62): the host's
 * `WriteFailureCode` set plus exactly one client-only cause — a transport
 * failure that never reached the host. Host messages stay verbatim; this
 * vocabulary is the only thing the UI switches on.
 */
export type RegistryWriteFailureCode = WriteFailureCode | 'network'

type RegistryWriteSuccess = Extract<WriteResult, { ok: true }>
type RegistryWriteFailure = Extract<WriteResult, { ok: false }>

/**
 * One row of a registry write outcome, one per host result row in batch order.
 * The success/failure shapes derive from the control `WriteResult`; only the
 * failure code is widened by the one client-only cause. A failed row's `file`
 * is undefined when the host refused the edit before resolving one.
 */
export type RegistryWriteRow =
  | (RegistryWriteSuccess & { readonly editIndex: number })
  | (Omit<RegistryWriteFailure, 'code'> & {
      readonly editIndex: number
      readonly code: RegistryWriteFailureCode
    })

/**
 * The result of one registry write batch (ticket 62). `status` describes the
 * write rows only: `ok` means every row succeeded, `partial` some succeeded
 * but at least one failed, `failed` none succeeded, `busy` nothing was sent
 * because another batch is in flight.
 * `reloadError` is separate: the writes landed but the post-write read-back
 * failed; a successful read-back advances the page `refreshKey` instead.
 */
export interface RegistryWriteOutcome {
  readonly status: 'ok' | 'partial' | 'failed' | 'busy'
  readonly rows: readonly RegistryWriteRow[]
  /** Number of successful result rows in this batch. */
  readonly changedCount: number
  /** Set when writes landed but the one post-write read-back failed. */
  readonly reloadError?: string | undefined
}

/**
 * Apply one or more registry edits through the single client write channel.
 * Write failures are data in the outcome; the promise rejects only for an
 * abort. Views without this callback stay read-only.
 */
export type RegistryWriteHandler = (edits: readonly RegistryEdit[]) => Promise<RegistryWriteOutcome>

/**
 * One on-demand chain report (ticket 64): the page asks the shell for the
 * existing `POST /agent-atelier/chain` answer for one agent (ticket 58). The
 * page never re-runs the resolution engine; the shell wires this to the
 * control client, so `/state` stays health-free. Absent means chain
 * diagnostics stay unread and the pool renders `未判定`.
 */
export type RegistryChainHandler = (
  agentName: string,
  signal?: AbortSignal,
) => Promise<AgentChainReport>

/**
 * One projected relation-list read (ticket #196 / #269): the page binds the
 * control client's token-aware read (preferring `ReadTokenPort.readRegistryView`,
 * falling back to `registryView` without an etag) to the current cwd; the chunk
 * keeps the query UI state and passes an abort signal for superseded requests
 * plus the last seen token for a conditional read. The DTO types stay owned by
 * `src/control/index.ts` (type-only import, no re-export).
 */
export type RegistryViewHandler = (
  query: RegistryViewQuery,
  options?: RegistryViewReadOptions,
) => Promise<RegistryViewReadResult>

/** Per-call options of one relation-projection read (#269). */
export interface RegistryViewReadOptions {
  readonly signal?: AbortSignal | undefined
  /** Last seen server content token; forwarded as a conditional read when supported. */
  readonly ifNoneMatch?: string | undefined
}

/** One token-aware relation-projection answer (#269). */
export type RegistryViewReadResult =
  | { readonly kind: 'fresh'; readonly view: RegistryView; readonly etag?: string | undefined }
  | { readonly kind: 'not-modified'; readonly etag: string }

/**
 * One whole-group availability write (#269): the page binds the control client's
 * optional `GroupAvailabilityPort` to the current cwd; the chunk submits only
 * `group + action` and renders the server report. The DTO stays owned by
 * `src/control/index.ts` (type-only import, no re-export).
 */
export type GroupAvailabilityHandler = (
  request: GroupAvailabilityRequest,
  signal?: AbortSignal,
) => Promise<GroupAvailabilityWriteReport>

/**
 * One projected prompt-inheritance read (#216): the page binds the control
 * client's optional `PromptLineagePort` to the current cwd; the chunk keeps
 * draft / write state and renders the server `PromptLineageView` DTO. The DTO
 * stays owned by `src/control/index.ts` (type-only import, no re-export).
 */
export type PromptLineageHandler = (
  signal?: AbortSignal,
) => Promise<PromptLineageView>

/**
 * One agent-collection read (#268): the page binds the control client's
 * optional `AgentReadPort` to the current cwd; the prompts page uses it for
 * the preview agent list. The DTO stays owned by `src/control/index.ts`
 * (type-only import, no re-export).
 */
export type AgentListHandler = (
  signal?: AbortSignal,
) => Promise<AgentCollectionPayload>

/**
 * The translator seat the registry chunk renders through (ticket #100).
 *
 * A chunk cannot reach `ctx.locale` (it only receives props), so the seat is
 * threaded down from the shell: `page.tsx` → `RegistryMount` → the chunk views.
 * The key union and dictionary are the client entry's — the chunk only names the
 * already-composed seat type, it does not own a second key list.
 */
export type RegistryTranslator = ChunkTranslator

/**
 * Props the lazy registry views render from (ticket 59 / #268). The seam
 * carries **pure data plus `on*` callbacks only**: the read-resource DTOs and
 * projections arrive through handlers, never a client/service object, and
 * never a re-merge. `refreshKey` is the page's explicit post-reload signal
 * (incremented after a successful `/state` read-back or write); the registry pages
 * no longer consume the aggregate snapshot.
 */
export interface RegistryViewProps {
  /**
   * Translator seat for every display word this chunk renders (ticket #100).
   * Display-word helpers take it as their **first argument** and return the
   * translation: returning a key and letting the caller write `t(helper(x))`
   * is a dynamic key the extractor cannot read (#87 Q8 forbids it).
   */
  readonly t: RegistryTranslator
  /** Page refresh signal: advances once per successful `/state` read-back or write. */
  readonly refreshKey: number
  /**
   * Pending focus target routed to this page (ticket 60). The page locates it
   * (scroll + highlight) and then calls `onFocusConsumed()`; the shell clears
   * the pending target only on that acknowledgement. A target outside the
   * page's current space makes the page switch to the merged space first.
   */
  readonly focus?: PanelFocus | null | undefined
  /** Acknowledge that `focus` was located; the shell clears the pending target. */
  onFocusConsumed?: (() => void) | undefined
  /**
   * Originate a cross-page jump (ticket 60): the shell routes by target kind
   * (model → prompts by default, alias → models, agent → agents) and hands the
   * pending target to the destination page. `destination` overrides the
   * default for a model (e.g. focus the model row on the models page).
   */
  onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
  /**
   * Apply one or more registry edits through the single client write channel
   * (ticket 62). Absent means the view renders read-only; a missing handler is
   * the only read-only signal the chunk needs.
   */
  readonly onRegistryWrite?: RegistryWriteHandler | undefined
  /** True while a registry write batch is in flight; views disable write affordances. */
  readonly registryWriteBusy?: boolean | undefined
  /**
   * On-demand chain diagnostics (ticket 64): the existing `/agent-atelier/chain`
   * read face for one agent. Only the alias detail calls it, once per selection;
   * there is no eager preload and no second resolution path.
   */
  readonly onChainReport?: RegistryChainHandler | undefined
  /**
   * On-demand relation projection (`GET /agent-atelier/registry-view`). The
   * models page requests rows, counts, availability, group facts and health
   * through this handler; absent means the projection read face is not wired.
   */
  readonly onRegistryView?: RegistryViewHandler | undefined
  /**
   * Whole-group availability write (`PATCH /agent-atelier/model-groups/availability`,
   * #266 / #269): the models page's group section derives the action from the
   * server `RegistryView` group fact and submits only `group + action`; absent
   * means the whole-group toggle is disabled and says the write channel is not
   * wired (layout kept).
   */
  readonly onGroupAvailability?: GroupAvailabilityHandler | undefined
  /**
   * On-demand prompt inheritance projection (`GET /agent-atelier/prompt-lineage`,
   * #216). The prompts page renders cards from it and the models page reads the
   * detail prompt, add-model and remap facts from it; absent means the read
   * face is not wired and neither page rebuilds inheritance facts from
   * `snapshot`.
   */
  readonly onPromptLineage?: PromptLineageHandler | undefined
  /**
   * On-demand agent collection (`GET /agent-atelier/agents`, #268): the prompts
   * page builds its preview agent list from this resource read; absent means
   * the list read face is not wired (never falls back to a snapshot).
   */
  readonly onAgentList?: AgentListHandler | undefined
  /**
   * On-demand system-prompt preview (ticket 85): the host read face for one
   * agent, already projected into segments. The chunk never projects, never
   * re-merges layers, and never runs assembly itself — it renders the answer.
   * Absent means the preview stays unread and the page says so.
   */
  readonly onPreviewRequest?: PromptPreviewHandler | undefined
}

/**
 * Registry chunk exports (`lib/client.registry.js`): the two registry pages
 * (模型关联 / 系统提示词) share one chunk and therefore one load.
 */
export interface RegistryChunk {
  readonly ModelRegistryView: (props: RegistryViewProps) => unknown
  readonly PromptRegistryView: (props: RegistryViewProps) => unknown
}

/**
 * System-prompt preview view, re-exported for the registry chunk (ticket 82/84).
 *
 * The projection lives in `src/assembly/`, but a chunk may read only
 * `control` and this file (import matrix `CHUNK_ENTRIES`), and this file may
 * read only contract, control and the client entry — so neither side can name
 * `src/assembly/`. The DTOs therefore live in the contract layer
 * (`src/contract/prompt-preview.ts` and `prompt-preview-route.ts`), which both
 * sides may read, and this is the type-only seam the chunk imports from. No
 * runtime code crosses here: the projection function stays in assembly, and the
 * host read face returns the already-projected view as plain data.
 *
 * The rendering envelope {@link PromptPreviewView} and its handler used to be
 * defined here as a stopgap while the contract layer still answered with the raw
 * assembly. The contract now owns both (`PromptPreviewView` /
 * `PromptPreviewHandler` in `src/contract/prompt-preview-route.ts`), so this is
 * a pure type-only re-export — 不保留第二份定义。
 */
export type {
  PromptPart,
  PromptPreviewDegradation,
  PromptPreviewHandler,
  PromptPreviewTier,
  PromptPreviewView,
  PromptSegment,
  PromptSegmentBase,
  PromptSegmentDiagnostic,
  PromptSegmentDiagnosticCode,
  PromptSegmentParts,
  PromptSegmentSurface,
  PromptSegmentsView,
  PromptShadow,
  PromptSourceGroup,
  PromptSourceId,
  UnattributedPromptSegment,
} from '../../contract/index.ts'
