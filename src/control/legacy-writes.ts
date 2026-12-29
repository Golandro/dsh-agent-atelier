/**
 * Legacy write compatibility layer (#292 / #306).
 *
 * Parent-control module (not a sublayer, not browser-safe) holding the legacy
 * response projections (`projectLegacyPlan` / `projectLegacyResult` /
 * `projectLegacyReport`), the dirty-edit projection (`planDirtyEdits`) and the
 * `AgentDocPort` wiring seam. Legacy names and response shapes never enter
 * `write-kernel`; the kernel only returns full plans/reports. `core.ts`
 * delegates here and projects the kernel's full output before returning to
 * old routes.
 */
import { errorMessage } from './client-contract/client-errors.ts'
import type { ComposedAgentDocument, DocumentEdit } from './document/index.ts'
import type {
  WritePlan,
  WritePlanEntry,
  WriteRejection,
  WriteReport,
  WriteResult,
} from './write-kernel/index.ts'

/** Legacy projection of one plan: no base, no ownership indices, no rejection `file`. */
export function projectLegacyPlan(plan: WritePlan): WritePlan {
  return {
    entries: plan.entries.map((entry): WritePlanEntry => ({
      ...(entry.agentName === undefined ? {} : { agentName: entry.agentName }),
      file: entry.file,
      content: entry.content,
      blockIds: entry.blockIds,
      baseText: entry.baseText,
    })),
    rejections: plan.rejections.map((rejection): WriteRejection => {
      const { file: _file, ...rest } = rejection
      return rest
    }),
  }
}

/** Legacy projection of one report row: no `editIndices`, no `unchanged`. */
export function projectLegacyResult(row: WriteResult): WriteResult {
  if (row.ok) return { ok: true, file: row.file }
  const { editIndices: _indices, ...rest } = row
  return rest
}

/** Legacy projection of one report: existing `{results, digests}` shape only. */
export function projectLegacyReport(report: WriteReport): WriteReport {
  return { results: report.results.map(projectLegacyResult), digests: report.digests }
}

/** Minimal core surface `planDirtyEdits` / `AgentDocPort` need (no core import cycle). */
export interface LegacyWriteCore {
  compose(agentName: string, options?: {
    readonly cwd?: string | null | undefined
    readonly identity?: { readonly providerId: string; readonly origin: string } | undefined
  }): Promise<ComposedAgentDocument>
  plan(doc: ComposedAgentDocument, edits: readonly DocumentEdit[]): WritePlan
  commit(plan: WritePlan, options?: { readonly cwd?: string | null | undefined }): Promise<WriteReport>
  invalidate(): void | Promise<void>
}

/**
 * Plan a caller's dirty edits against the *current* disk state: group them per
 * agent, compose each document, and plan one write per document.
 *
 * This is the single implementation of the edits-in → plan-out projection that
 * both {@link AgentDocPort} and ticket 12's HTTP wire consume; the route must
 * not re-group edits itself. Edits for an unknown agent become `unknown-agent`
 * rejections instead of throws.
 */
export async function planDirtyEdits(
  core: LegacyWriteCore,
  dirty: readonly DocumentEdit[],
  options: { readonly cwd?: string | null | undefined } = {},
): Promise<WritePlan> {
  const groups = new Map<string, { readonly edits: DocumentEdit[]; readonly indices: number[] }>()
  for (let index = 0; index < dirty.length; index += 1) {
    const edit = dirty[index]
    if (edit === undefined) break
    const group = groups.get(edit.agentName)
    if (group === undefined) groups.set(edit.agentName, { edits: [edit], indices: [index] })
    else {
      group.edits.push(edit)
      group.indices.push(index)
    }
  }
  const entries: WritePlanEntry[] = []
  const rejections: WriteRejection[] = []
  for (const [agentName, group] of groups) {
    let doc: ComposedAgentDocument
    try {
      doc = await core.compose(agentName, options)
    } catch (error) {
      // Not keyified, on purpose: the code is `unknown-agent` but the text is
      // whatever the compose step threw — `unknown agent: "x"` or
      // `agent document is unreadable: <path>`. Two skeletons plus an arbitrary
      // path is not one key, and the closed set has no slot for "could not even
      // compose". The per-edit mismatch below (`writes.ts`) is the keyable one.
      for (const editIndex of group.indices) {
        rejections.push({ code: 'unknown-agent', message: errorMessage(error), editIndex })
      }
      continue
    }
    const planned = core.plan(doc, group.edits)
    entries.push(...planned.entries)
    rejections.push(...planned.rejections.map((rejection): WriteRejection => {
      const original = group.indices[rejection.editIndex]
      return original === undefined ? rejection : { ...rejection, editIndex: original }
    }))
  }
  rejections.sort((left, right) => left.editIndex - right.editIndex)
  return { entries, rejections }
}

/** The wiring seam ticket 12 binds components to: reads plus a dirty-edit commit. */
export interface AgentDocPort {
  read(agentName: string): Promise<ComposedAgentDocument>
  /**
   * Commit the editor's dirty edits: grouped per agent, planned against the
   * *current* disk state (re-read here), committed in one report. Edits for an
   * unknown agent come back as `unknown-agent` rejections, never a throw.
   */
  commit(dirty: readonly DocumentEdit[]): Promise<WriteReport>
  invalidate(): void
}

/** Bind a doc port to a core (and a cwd, for the workspace the UI is looking at). */
export function createAgentDocPort(core: LegacyWriteCore, options: { readonly cwd?: string | undefined } = {}): AgentDocPort {
  return {
    read: (agentName) => core.compose(agentName, options),
    async commit(dirty) {
      return await core.commit(await planDirtyEdits(core, dirty, options), options)
    },
    invalidate: () => { void core.invalidate() },
  }
}
