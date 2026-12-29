/**
 * Client call contract leaf (#302 / #288): per-call options and the frozen
 * control-client port, pure types in the browser-safe `client-contract`
 * sublayer.
 *
 * Zero runtime imports/exports: every import below is `import type` and only
 * domain type modules are referenced (document, write contract, registry edit
 * contract, shared read shapes and the session chain report). Adapters, the
 * memory adapter module `client.ts`, capability port definitions and
 * `client-errors.ts` must not be imported here, and domain type modules must
 * not import this leaf.
 */
import type { ComposedAgentDocument, DocumentEdit } from '../document/types.ts'
import type { RegistryEdit } from '../write-kernel/registry-edit-contract.ts'
import type { AgentChainReport } from '../session.ts'
import type { WritePlan, WriteReport } from '../write-kernel/write-contract.ts'
import type { ControlSnapshot } from './read-contract.ts'

/** Per-call options shared by both control client adapters. */
export interface ControlClientOptions {
  /** Workspace root the host should scan; the host default applies when omitted. */
  readonly cwd?: string | undefined
  /** Cancels an in-flight call (switching agents, closing the page, etc.). */
  readonly signal?: AbortSignal | undefined
}

/** The operations a settings view needs; implemented by memory and HTTP. */
export interface ControlClient {
  snapshot(options?: ControlClientOptions): Promise<ControlSnapshot>
  compose(agentName: string, options?: ControlClientOptions): Promise<ComposedAgentDocument>
  /** One agent's resolution report (ticket 58); a chain that ran out is data, never a 404. */
  chainReport(agentName: string, options?: ControlClientOptions): Promise<AgentChainReport>
  /**
   * Preview: the plan (including per-edit rejections) is data, never a write.
   * The target documents are chosen solely by `edits[].agentName`, through the
   * same shared `planDirtyEdits` projection `commit` uses (edits may span
   * agents); an edit for an unknown agent comes back as a `WritePlan.rejections`
   * entry, never as a 404 rejection.
   *
   * `agentName` is a compatibility placeholder retained for the frozen member
   * signature: adapters ignore it and it is slated for removal.
   */
  plan(agentName: string, edits: readonly DocumentEdit[], options?: ControlClientOptions): Promise<WritePlan>
  /** Commit dirty edits; rejects with `edit-rejected` when the plan refuses any edit. */
  commit(edits: readonly DocumentEdit[], options?: ControlClientOptions): Promise<WriteReport>
  applyRegistryEdit(edit: RegistryEdit, options?: ControlClientOptions): Promise<WriteReport>
  invalidate(options?: ControlClientOptions): Promise<void>
}
