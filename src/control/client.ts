/**
 * The client-facing control port (ticket 12): the operations a settings page
 * consumes, projected as edits-in / reports-out instead of the host-side
 * `plan(doc, edits)` / `commit(plan)` pair a server holds.
 *
 * Two adapters implement this one interface — the in-memory adapter over the
 * control core (tests, demos) and the browser HTTP adapter — so ticket 13's
 * adapter contract suite can run the same spec against both. Error behaviour is
 * part of the interface: failed commits and registry edits reject with
 * {@link ControlClientError} carrying the wire status and the per-file report,
 * and an aborted call rejects with an `AbortError`.
 */
import type { ControlCore } from './core.ts'
import { composeError, ControlClientError, reportOrThrow, throwIfAborted } from './client-errors.ts'
import { createControlHandler } from './endpoint.ts'

import type { AgentChainReport } from './session.ts'
import type { PromptPreviewView } from '../contract/index.ts'
import type { PreviewCapableControlClient, PromptPreviewPort } from './preview.ts'
import type { PromptLineagePort } from './prompt-lineage-port.ts'
import type { ReadTokenPort } from './read-token-port.ts'
import type { RegistryViewPort } from './registry-view-port.ts'
import type {
  ComposedAgentDocument,
  ControlSnapshot,
  DocumentEdit,
  RegistryEdit,
  WritePlan,
  WriteReport,
} from './types.ts'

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
  /** Preview: the plan (including per-edit rejections) is data, never a write. */
  plan(agentName: string, edits: readonly DocumentEdit[], options?: ControlClientOptions): Promise<WritePlan>
  /** Commit dirty edits; rejects with `edit-rejected` when the plan refuses any edit. */
  commit(edits: readonly DocumentEdit[], options?: ControlClientOptions): Promise<WriteReport>
  applyRegistryEdit(edit: RegistryEdit, options?: ControlClientOptions): Promise<WriteReport>
  invalidate(options?: ControlClientOptions): Promise<void>
}

/**
 * Construction options of the in-memory adapter; mirrors the HTTP adapter's
 * `cwd` default so the adapter contract suite can configure both the same way.
 */
export interface MemoryControlClientOptions {
  /** Workspace root used when a call names none; absent means user-global. */
  readonly cwd?: string | undefined
  /**
   * The host preview read face (ticket 85), injected because this adapter has no
   * host behind it: a preview means running a real `assemble()`, which the pure
   * control core cannot do. Absent is honest — the method then refuses with the
   * same 503 'unavailable' the wire answers when no read face is mounted.
   */
  readonly preview?: PromptPreviewPort['promptPreview'] | undefined
}

/** The in-memory adapter: the control core behind the client port. */
export function createMemoryControlClient(core: ControlCore, options: MemoryControlClientOptions = {}): PreviewCapableControlClient & RegistryViewPort & PromptLineagePort & ReadTokenPort {
  // The port's absent `cwd` means user-global (ticket 37) — the same thing the
  // HTTP adapter gets by omitting the field, so both adapters agree.
  const scopeOf = (call: ControlClientOptions | undefined) => ({ cwd: call?.cwd ?? options.cwd ?? null })
  // Injected host read face (ticket 85); absent is honest, see MemoryControlClientOptions.
  const injectedPreview = options.preview
  // The shared handler owns the read-token revision for this in-memory adapter,
  // so token reads and successful writes move together without duplicating the
  // token rule here (#209).
  const handler = createControlHandler({ core })

  return {
    async snapshot(options) {
      throwIfAborted(options?.signal)
      return await core.snapshot(scopeOf(options))
    },

    async compose(agentName, options) {
      throwIfAborted(options?.signal)
      try {
        return await core.compose(agentName, scopeOf(options))
      } catch (error) {
        throw composeError(error)
      }
    },

    async chainReport(agentName, options) {
      throwIfAborted(options?.signal)
      try {
        return await core.chainReport(agentName, scopeOf(options))
      } catch (error) {
        throw composeError(error)
      }
    },

    async plan(agentName, edits, options) {
      throwIfAborted(options?.signal)
      let doc: ComposedAgentDocument
      try {
        doc = await core.compose(agentName, scopeOf(options))
      } catch (error) {
        throw composeError(error)
      }
      throwIfAborted(options?.signal)
      return core.plan(doc, edits)
    },

    async commit(edits, options) {
      throwIfAborted(options?.signal)
      const outcome = await handler.commit(edits, scopeOf(options).cwd, { signal: options?.signal })
      if (outcome.kind === 'plan-rejected') {
        const first = outcome.rejections[0]
        throw new ControlClientError(400, 'edit-rejected', first?.message ?? 'edit rejected', { rejections: outcome.rejections })
      }
      return reportOrThrow(outcome.report)
    },

    async applyRegistryEdit(edit, options) {
      throwIfAborted(options?.signal)
      const result = await handler.registry(edit, scopeOf(options).cwd, { signal: options?.signal })
      return reportOrThrow(result.report)
    },

    async invalidate(options) {
      throwIfAborted(options?.signal)
      await handler.invalidate({ signal: options?.signal })
    },

    async promptPreview(agentName, options) {
      throwIfAborted(options?.signal)
      return await previewOf(agentName, options)
    },

    async registryView(query, options) {
      throwIfAborted(options?.signal)
      return await core.registryView(query, scopeOf(options))
    },

    async promptLineage(options) {
      throwIfAborted(options?.signal)
      return (await handler.promptLineage(scopeOf(options).cwd, { signal: options?.signal })).value
    },

    async readSnapshot(options) {
      throwIfAborted(options?.signal)
      const read = await handler.state(scopeOf(options).cwd, { signal: options?.signal })
      return { kind: 'fresh', value: read.value.snapshot, token: read.token }
    },

    async readRegistryView(query, options) {
      throwIfAborted(options?.signal)
      const read = await handler.registryView(query, scopeOf(options).cwd, { signal: options?.signal })
      return { kind: 'fresh', value: read.value, token: read.token }
    },

    async readPromptLineage(options) {
      throwIfAborted(options?.signal)
      const read = await handler.promptLineage(scopeOf(options).cwd, { signal: options?.signal })
      return { kind: 'fresh', value: read.value, token: read.token }
    },
  }

  async function previewOf(agentName: string, options?: ControlClientOptions): Promise<PromptPreviewView> {
    const handler = injectedPreview
    if (handler === undefined) {
      throw new ControlClientError(
        503,
        'unavailable',
        'this in-memory control client has no host preview read face: a preview means running a real assemble(), which the pure control core cannot do',
      )
    }
    return await handler(agentName, { cwd: options?.cwd, signal: options?.signal })
  }
}
