/**
 * The control endpoint seam (#199): one host-agnostic handler shared by the
 * REST wire wrapper and the Typert RPC face. It owns no transport shape — it
 * takes the caller's business arguments plus a soft `cwd`, calls the control
 * core, and returns domain data. Failures keep the control domain shapes:
 * plan rejections and write reports are data; hard failures are the domain
 * errors the core throws. Read answers carry one server-authoritative
 * invalidation token (a weak ETag-style revision token, never a content hash).
 */
import { isAbsolute } from 'node:path'

import { throwIfAborted } from './client-errors.ts'
import { planDirtyEdits } from './core.ts'

import type { PromptPreviewResponse } from '../contract/index.ts'
import type { ControlCore } from './core.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'
import type { AgentChainReport } from './session.ts'
import type {
  ComposedAgentDocument,
  ControlSnapshot,
  DocumentEdit,
  RegistryEdit,
  WritePlan,
  WriteRejection,
  WriteReport,
} from './types.ts'

/** Largest cwd accepted by the soft workspace scope boundary. */
export const MAX_CWD_LENGTH = 4096

/** One read-face answer plus its server-authoritative invalidation token. */
export interface EndpointRead<Value> {
  readonly value: Value
  readonly token: string
}

/** The prompt-preview port is not mounted on this host row. */
export class EndpointUnavailableError extends Error {
  constructor(message = 'the prompt preview read face is not mounted on this host row') {
    super(message)
    this.name = 'EndpointUnavailableError'
  }
}

/** One preview request handed to the injected read face. */
export interface ControlPreviewRequest {
  readonly agentName: string
  readonly cwd: string | null
  readonly scanId: number
  readonly signal?: AbortSignal | undefined
}

/** Structural mirror of the host prompt-preview port the handler consumes. */
export interface ControlPreviewPort {
  preview(request: ControlPreviewRequest): Promise<PromptPreviewResponse>
}

/** Per-call transport context; none of it is business input. */
export interface EndpointCallOptions {
  readonly signal?: AbortSignal | undefined
  /** Wire request scan token echoed by `state` / `invalidate` / `promptPreview`. */
  readonly scanId?: number | undefined
  /** Direct override of the handler-level preview port. */
  readonly preview?: ControlPreviewPort | undefined
}

/** Commit's domain answer: planning rejections stay data; only planned commits return a report. */
export interface CommitEndpointResultBase {
  readonly kind: 'plan-rejected' | 'report'
  readonly cwd: string | null
}

/** Planning refused at least one edit; nothing was written. */
export interface PlanRejectedEndpointResult extends CommitEndpointResultBase {
  readonly kind: 'plan-rejected'
  readonly rejections: readonly WriteRejection[]
}

/** The commit ran and produced a per-file write report. */
export interface ReportEndpointResult extends CommitEndpointResultBase {
  readonly kind: 'report'
  readonly report: WriteReport
}

/** Commit's domain answer: planning rejections stay data; only planned commits return a report. */
export type CommitEndpointResult = PlanRejectedEndpointResult | ReportEndpointResult

/** Payload of the `/state` read. */
export interface EndpointStatePayload {
  readonly cwd: string | null
  readonly scanId: number
  readonly snapshot: ControlSnapshot
}

/** Payload of a compose / document read. */
export interface EndpointComposePayload {
  readonly cwd: string | null
  readonly document: ComposedAgentDocument
}

/** Payload of a chain resolution answer. */
export interface EndpointChainPayload extends AgentChainReport {
  readonly cwd: string | null
}

/** Payload of a write-plan preview. */
export interface EndpointPlanPayload {
  readonly cwd: string | null
  readonly plan: WritePlan
}

/** Payload of a registry edit or commit report. */
export interface EndpointRegistryPayload {
  readonly cwd: string | null
  readonly report: WriteReport
}

/** Payload of an invalidation call. */
export interface EndpointInvalidatePayload {
  readonly ok: true
  readonly scanId: number
}

/** The one handler both wire faces call; every member mirrors a control operation. */
export interface ControlHandler {
  state(
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<EndpointStatePayload>>
  registryView(
    query: RegistryViewQuery,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<RegistryView>>
  compose(
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointComposePayload>
  chain(
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointChainPayload>
  plan(
    edits: readonly DocumentEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointPlanPayload>
  commit(
    edits: readonly DocumentEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<CommitEndpointResult>
  registry(
    edit: RegistryEdit,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRegistryPayload>
  invalidate(call?: EndpointCallOptions): Promise<EndpointInvalidatePayload>
  promptPreview(
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<PromptPreviewResponse>
  promptLineage(
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<PromptLineageView>>
}

/** Everything the handler is built over. */
export interface ControlHandlerDependencies {
  readonly core: ControlCore
  readonly preview?: ControlPreviewPort | undefined
  readonly nextScanId?: (() => number) | undefined
}

/**
 * The soft workspace boundary (#37 / ADR-0007): any missing, malformed or
 * non-absolute cwd degrades to user-global (`null`) instead of failing.
 */
function endpointCwd(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.length === 0 || value.length > MAX_CWD_LENGTH) return null
  if (value.includes('\0')) return null
  if (!isAbsolute(value)) return null
  return value
}

/** Create the host-agnostic control handler over one core and optional ports. */
export function createControlHandler(deps: ControlHandlerDependencies): ControlHandler {
  let revision = 0
  let localScanId = 0
  const nextScanId = deps.nextScanId ?? ((): number => {
    localScanId += 1
    return localScanId
  })

  const scanIdOf = (call: EndpointCallOptions | undefined): number => call?.scanId ?? nextScanId()
  const guard = (call: EndpointCallOptions | undefined): void => {
    throwIfAborted(call?.signal)
  }
  // Weak validator style: revision plus the read key, no content hash.
  const tokenOf = (...parts: readonly unknown[]): string =>
    `W/"${revision}:${encodeURIComponent(JSON.stringify(parts))}"`
  const bump = (): void => {
    revision += 1
  }
  const reportChanged = (report: WriteReport): boolean => report.results.some((result) => result.ok)

  return {
    async state(cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const snapshot = await deps.core.snapshot({ cwd: scope })
      return {
        value: { cwd: scope, scanId: scanIdOf(call), snapshot },
        token: tokenOf('state', scope),
      }
    },

    async registryView(query, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const view = await deps.core.registryView(query, { cwd: scope })
      return {
        value: view,
        token: tokenOf(
          'registryView',
          scope,
          view.query.space,
          view.query.kind,
          view.query.text,
          view.query.onlyIssues,
          view.query.sort,
          view.query.direction,
        ),
      }
    },

    async compose(agentName, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const document = await deps.core.compose(agentName, { cwd: scope })
      return { cwd: scope, document }
    },

    async chain(agentName, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const { report, exhausted, healthObservation } = await deps.core.chainReport(agentName, { cwd: scope })
      return { cwd: scope, report, exhausted, healthObservation }
    },

    async plan(edits, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const plan = await planDirtyEdits(deps.core, edits, { cwd: scope })
      return { cwd: scope, plan }
    },

    async commit(edits, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const plan = await planDirtyEdits(deps.core, edits, { cwd: scope })
      if (plan.rejections.length > 0) return { kind: 'plan-rejected', cwd: scope, rejections: plan.rejections }
      const report = await deps.core.commit(plan)
      if (reportChanged(report)) bump()
      return { kind: 'report', cwd: scope, report }
    },

    async registry(edit, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const report = await deps.core.applyRegistryEdit(edit, { cwd: scope })
      if (reportChanged(report)) bump()
      return { cwd: scope, report }
    },

    async invalidate(call) {
      guard(call)
      deps.core.invalidate()
      bump()
      return { ok: true, scanId: scanIdOf(call) }
    },

    async promptPreview(agentName, cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const preview = call?.preview ?? deps.preview
      if (preview === undefined) throw new EndpointUnavailableError()
      return await preview.preview({
        agentName,
        cwd: scope,
        scanId: scanIdOf(call),
        signal: call?.signal,
      })
    },

    async promptLineage(cwd, call) {
      guard(call)
      const scope = endpointCwd(cwd)
      const view = await deps.core.promptLineage({ cwd: scope })
      return {
        value: view,
        token: tokenOf('promptLineage', scope),
      }
    },
  }
}
