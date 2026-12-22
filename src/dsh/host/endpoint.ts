/**
 * The host binding of the control endpoint seam (#199): it turns the
 * host-agnostic {@link ControlHandler} into a Typert strict contribution and a
 * handwritten `typertRemote` service binding, and translates control domain
 * failures into `RemoteError` at this RPC boundary. Both wire faces (REST and
 * RPC) call the same handler; no domain rule lives here.
 */
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

import {
  EndpointUnavailableError,
  UnknownAgentError,
  codeForReport,
  statusForWriteReport,
} from '../../control/index.ts'
import { MAX_QUERY_TEXT_LENGTH } from './limits.ts'
import { isRecord, readAgentName, readCwdValue, readEdits, readRegistryEdit } from './wire.ts'

import type { Context } from '@deepseek-ai/cordis'
import type {
  InvocationDescriptor,
  InvocationParameterDescriptor,
  TypertCodec,
} from '@deepseek-ai/dsh-typert-protocol'
import type {
  ControlHandler,
  RegistryViewQuery,
} from '../../control/index.ts'
import type { DocumentEdit, RegistryEdit, WriteRejection, WriteReport } from '../../control/index.ts'

/** npm package that owns the Remote methods (the published bundle name). */
export const ENDPOINT_PACKAGE = 'dsh-agent-atelier'
/** Wire namespace of the agent-atelier procedures. */
export const ENDPOINT_NAMESPACE = 'agent-atelier'
/** Internal Cordis service key carrying the `typertRemote` binding. */
export const AGENT_ENDPOINT_SERVICE = 'agentControlEndpoint'

/** Details shared by the domain failure codes; only write reports carry `report`. */
export interface AgentAtelierErrorDetails {
  readonly cwd: string | null
  readonly report?: WriteReport | undefined
}

/** Details of a refused commit plan. */
export interface AgentAtelierEditRejectedDetails {
  readonly cwd: string | null
  readonly rejections: readonly WriteRejection[]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'agent-atelier/not-found': AgentAtelierErrorDetails
    'agent-atelier/edit-rejected': AgentAtelierEditRejectedDetails
    'agent-atelier/conflict': AgentAtelierErrorDetails
    'agent-atelier/read-only': AgentAtelierErrorDetails
    'agent-atelier/unavailable': AgentAtelierErrorDetails
    'agent-atelier/internal': AgentAtelierErrorDetails
  }
}

/** One typed JSON parameter accepted by a hand-written descriptor. */
export interface EndpointParameterSpec {
  readonly name: string
  readonly wire?: string | undefined
  readonly description?: string | undefined
  readonly codec: TypertCodec
  readonly acceptsUndefined?: true | undefined
}

/** Input of the descriptor builder; parameters, cancellation and mode are supplied, never assumed. */
export interface InvocationSpec {
  readonly method: string
  readonly description?: string | undefined
  readonly parameters: readonly EndpointParameterSpec[]
  readonly cancellation: boolean
  readonly mode?: 'stream' | undefined
  readonly result: TypertCodec
  readonly packageName?: string | undefined
  readonly namespace?: string | undefined
  readonly service?: string | undefined
  readonly id?: string | undefined
}

/** Build one strict descriptor from its declared inputs. */
export function buildInvocationDescriptor(spec: InvocationSpec): InvocationDescriptor {
  const packageName = spec.packageName ?? ENDPOINT_PACKAGE
  const namespace = spec.namespace ?? ENDPOINT_NAMESPACE
  const service = spec.service ?? AGENT_ENDPOINT_SERVICE
  const parameters: InvocationParameterDescriptor[] = spec.parameters.map((parameter) => ({
    name: parameter.name,
    wire: parameter.wire ?? parameter.name,
    source: 'json',
    codec: parameter.codec,
    ...(parameter.description === undefined ? {} : { description: parameter.description }),
    ...(parameter.acceptsUndefined === true ? { acceptsUndefined: true as const } : {}),
  }))
  return {
    id: spec.id ?? `${packageName}#${namespace}/${spec.method}`,
    service,
    namespace,
    method: spec.method,
    invocation: { kind: 'direct' },
    parameters,
    ...(spec.cancellation ? { cancellation: { parameter: 'signal' as const } } : {}),
    ...(spec.mode === undefined ? {} : { mode: spec.mode }),
    result: spec.result,
    ...(spec.description === undefined ? {} : { description: spec.description }),
  }
}

function strictCodec(typeSymbol: string, parse: (value: unknown) => unknown): TypertCodec {
  return { mode: 'strict', typeSymbol, create: () => ({ parse }) }
}

function parsed<T>(field: string, result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }): T {
  if (!result.ok) throw new TypeError(`${field}: ${result.message}`)
  return result.value
}

function parseText(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('text must be a string')
  if (value.length > MAX_QUERY_TEXT_LENGTH) throw new TypeError(`text exceeds ${MAX_QUERY_TEXT_LENGTH} characters`)
  return value
}

function strictEnum<const Value extends string>(typeSymbol: string, field: string, allowed: readonly Value[]): TypertCodec {
  return strictCodec(typeSymbol, (value) => {
    if (typeof value !== 'string' || !allowed.includes(value as Value)) {
      throw new TypeError(`${field} must be one of ${allowed.join(', ')}`)
    }
    return value
  })
}

const cwdCodec = strictCodec('dsh-agent-atelier#cwd', (value) => {
  if (value === undefined) return null
  return parsed('cwd', readCwdValue(value))
})
const agentNameCodec = strictCodec('dsh-agent-atelier#agent-name', (value) => parsed('agentName', readAgentName(value)))
const editsCodec = strictCodec('dsh-agent-atelier#document-edits', (value) => parsed('edits', readEdits(value)))
const registryEditCodec = strictCodec('dsh-agent-atelier#registry-edit', (value) => parsed('edit', readRegistryEdit(value)))
const spaceCodec = strictEnum('dsh-agent-atelier#registry-space', 'space', ['merged', 'project', 'user'] as const)
const kindCodec = strictEnum('dsh-agent-atelier#registry-kind', 'kind', ['alias', 'model'] as const)
const textCodec = strictCodec('dsh-agent-atelier#registry-query-text', (value) => parseText(value))
const onlyIssuesCodec = strictCodec('dsh-agent-atelier#only-issues', (value) => {
  if (typeof value !== 'boolean') throw new TypeError('onlyIssues must be a boolean')
  return value
})
const sortCodec = strictEnum('dsh-agent-atelier#registry-sort', 'sort', ['name', 'refs', 'layer'] as const)
const directionCodec = strictEnum('dsh-agent-atelier#registry-direction', 'direction', ['asc', 'desc'] as const)

const cwdParameter: EndpointParameterSpec = { name: 'cwd', codec: cwdCodec, acceptsUndefined: true }
const agentNameParameter: EndpointParameterSpec = { name: 'agentName', codec: agentNameCodec }

function expectRecord(value: unknown, subject: string): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError(`${subject} must be an object`)
  return value
}

function expectCwd(result: Record<string, unknown>, subject: string): void {
  if (result.cwd !== null && typeof result.cwd !== 'string') throw new TypeError(`${subject}.cwd must be a string or null`)
}

function expectReport(result: Record<string, unknown>, subject: string): void {
  const report = expectRecord(result.report, `${subject}.report`)
  if (!Array.isArray(report.results)) throw new TypeError(`${subject}.report.results must be an array`)
}

function expectReadResult(value: unknown, subject: string): void {
  const result = expectRecord(value, subject)
  if (typeof result.token !== 'string' || result.token.length === 0) throw new TypeError(`${subject}.token must be a nonempty string`)
  expectRecord(result.value, `${subject}.value`)
}

const snapshotResultCodec = strictCodec('dsh-agent-atelier#snapshot-read', (value) => {
  expectReadResult(value, 'snapshot')
  const read = value as Record<string, unknown>
  const inner = read.value as Record<string, unknown>
  expectCwd(inner, 'snapshot.value')
  if (typeof inner.scanId !== 'number') throw new TypeError('snapshot.value.scanId must be a number')
  expectRecord(inner.snapshot, 'snapshot.value.snapshot')
  return value
})

const registryViewResultCodec = strictCodec('dsh-agent-atelier#registry-view-read', (value) => {
  expectReadResult(value, 'registryView')
  const read = value as Record<string, unknown>
  expectRecord(read.value, 'registryView.value')
  return value
})

const promptLineageResultCodec = strictCodec('dsh-agent-atelier#prompt-lineage-read', (value) => {
  expectReadResult(value, 'promptLineage')
  const read = value as Record<string, unknown>
  const inner = read.value as Record<string, unknown>
  expectCwd(inner, 'promptLineage.value')
  expectRecord(inner.scope, 'promptLineage.value.scope')
  if (!Array.isArray(inner.layers)) throw new TypeError('promptLineage.value.layers must be an array')
  if (!Array.isArray(inner.models)) throw new TypeError('promptLineage.value.models must be an array')
  return value
})

const composeResultCodec = strictCodec('dsh-agent-atelier#compose-result', (value) => {
  const result = expectRecord(value, 'compose')
  expectCwd(result, 'compose')
  expectRecord(result.document, 'compose.document')
  return value
})

const chainResultCodec = strictCodec('dsh-agent-atelier#chain-result', (value) => {
  const result = expectRecord(value, 'chain')
  expectCwd(result, 'chain')
  expectRecord(result.report, 'chain.report')
  if (typeof result.exhausted !== 'boolean') throw new TypeError('chain.exhausted must be a boolean')
  expectRecord(result.healthObservation, 'chain.healthObservation')
  return value
})

const planResultCodec = strictCodec('dsh-agent-atelier#plan-result', (value) => {
  const result = expectRecord(value, 'plan')
  expectCwd(result, 'plan')
  const plan = expectRecord(result.plan, 'plan.plan')
  if (!Array.isArray(plan.entries) || !Array.isArray(plan.rejections)) {
    throw new TypeError('plan.plan must carry entries and rejections arrays')
  }
  return value
})

const writeResultCodec = (symbol: string, subject: string): TypertCodec => strictCodec(symbol, (value) => {
  const result = expectRecord(value, subject)
  expectCwd(result, subject)
  expectReport(result, subject)
  return value
})

const commitResultCodec = writeResultCodec('dsh-agent-atelier#commit-result', 'commit')
const registryResultCodec = writeResultCodec('dsh-agent-atelier#registry-result', 'registry')

const invalidateResultCodec = strictCodec('dsh-agent-atelier#invalidate-result', (value) => {
  const result = expectRecord(value, 'invalidate')
  if (result.ok !== true) throw new TypeError('invalidate.ok must be true')
  if (typeof result.scanId !== 'number') throw new TypeError('invalidate.scanId must be a number')
  return value
})

const promptPreviewResultCodec = strictCodec('dsh-agent-atelier#prompt-preview-result', (value) => {
  const result = expectRecord(value, 'promptPreview')
  expectCwd(result, 'promptPreview')
  if (typeof result.scanId !== 'number') throw new TypeError('promptPreview.scanId must be a number')
  if (typeof result.assembledAt !== 'string') throw new TypeError('promptPreview.assembledAt must be a string')
  if (!Array.isArray(result.ledger)) throw new TypeError('promptPreview.ledger must be an array')
  if (!Array.isArray(result.sideEffects) || !Array.isArray(result.notes)) {
    throw new TypeError('promptPreview must carry sideEffects and notes arrays')
  }
  expectRecord(result.segments, 'promptPreview.segments')
  return value
})

/** One host-bound endpoint: its service binding, strict descriptors and Typert contribution. */
export interface HostEndpoint {
  readonly packageName: string
  readonly namespace: string
  readonly serviceKey: string
  readonly service: HostEndpointService
  readonly contribution: HostEndpointContribution
}

/** Structural `typertRemote` binding the Gateway validates on a direct Service. */
export interface TypertRemoteBinding {
  readonly service: object
  readonly serviceKey: string
  readonly namespace: string
}

/** The direct Service object the Gateway calls by positional arguments. */
export interface HostEndpointService {
  readonly typertRemote: TypertRemoteBinding
  snapshot(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['state']>
  registryView(space: RegistryViewQuery['space'], kind: RegistryViewQuery['kind'], text?: string, onlyIssues?: boolean, sort?: RegistryViewQuery['sort'], direction?: RegistryViewQuery['direction'], cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['registryView']>
  compose(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['compose']>
  chain(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['chain']>
  plan(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['plan']>
  commit(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): Promise<{ readonly cwd: string | null; readonly report: WriteReport }>
  applyRegistryEdit(edit: RegistryEdit, cwd?: string | null, signal?: AbortSignal): Promise<{ readonly cwd: string | null; readonly report: WriteReport }>
  invalidate(signal?: AbortSignal): ReturnType<ControlHandler['invalidate']>
  promptPreview(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptPreview']>
  promptLineage(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptLineage']>
}

/** Structural mirror of the host `typert` service contribution contract. */
export interface HostEndpointContribution {
  readonly package: string
  readonly face: 'host'
  readonly schemas: readonly never[]
  readonly model: {
    readonly services: readonly never[]
    readonly events: readonly never[]
    readonly objects: readonly never[]
  }
  readonly invocations: readonly InvocationDescriptor[]
}

/** Options overriding the endpoint identity (defaults are the published package identity). */
export interface HostEndpointOptions {
  readonly packageName?: string | undefined
  readonly namespace?: string | undefined
  readonly serviceKey?: string | undefined
}

/** Translate a hard control-domain failure into the Remote failure vocabulary. */
function translateError(error: unknown, cwd: string | null): unknown {
  if (remoteErrorOf(error) !== undefined) return error
  if (error instanceof EndpointUnavailableError) {
    return new RemoteError('agent-atelier/unavailable', error.message, { cwd })
  }
  if (error instanceof UnknownAgentError) {
    return new RemoteError('agent-atelier/not-found', error.message, { cwd })
  }
  return error
}

async function capture<T>(cwd: string | null, action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    throw translateError(error, cwd)
  }
}

function assertWriteReport(cwd: string | null, report: WriteReport): void {
  const status = statusForWriteReport(report)
  if (status === 200) return
  const failure = report.results.find((result) => !result.ok)
  const message = failure !== undefined && !failure.ok ? failure.message : 'write failed'
  if (status === 404) throw new RemoteError('agent-atelier/not-found', message, { cwd, report })
  if (status === 409) {
    if (codeForReport(report) === 'conflict') throw new RemoteError('agent-atelier/conflict', message, { cwd, report })
    throw new RemoteError('agent-atelier/read-only', message, { cwd, report })
  }
  throw new RemoteError('agent-atelier/internal', message, { cwd, report })
}

/** Build the service binding, strict descriptors and contribution over one handler. */
export function createHostEndpoint(handler: ControlHandler, options: HostEndpointOptions = {}): HostEndpoint {
  const packageName = options.packageName ?? ENDPOINT_PACKAGE
  const namespace = options.namespace ?? ENDPOINT_NAMESPACE
  const serviceKey = options.serviceKey ?? AGENT_ENDPOINT_SERVICE
  const identity = { packageName, namespace, service: serviceKey }

  const invocations: InvocationDescriptor[] = [
    buildInvocationDescriptor({
      ...identity,
      method: 'snapshot',
      parameters: [cwdParameter],
      cancellation: true,
      result: snapshotResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'registryView',
      parameters: [
        { name: 'space', codec: spaceCodec },
        { name: 'kind', codec: kindCodec },
        { name: 'text', codec: textCodec, acceptsUndefined: true },
        { name: 'onlyIssues', codec: onlyIssuesCodec, acceptsUndefined: true },
        { name: 'sort', codec: sortCodec, acceptsUndefined: true },
        { name: 'direction', codec: directionCodec, acceptsUndefined: true },
        cwdParameter,
      ],
      cancellation: true,
      result: registryViewResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'compose',
      parameters: [agentNameParameter, cwdParameter],
      cancellation: true,
      result: composeResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'chain',
      parameters: [agentNameParameter, cwdParameter],
      cancellation: true,
      result: chainResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'plan',
      parameters: [{ name: 'edits', codec: editsCodec }, cwdParameter],
      cancellation: true,
      result: planResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'commit',
      parameters: [{ name: 'edits', codec: editsCodec }, cwdParameter],
      cancellation: true,
      result: commitResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'applyRegistryEdit',
      parameters: [{ name: 'edit', codec: registryEditCodec }, cwdParameter],
      cancellation: true,
      result: registryResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'invalidate',
      parameters: [],
      cancellation: true,
      result: invalidateResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'promptPreview',
      parameters: [agentNameParameter, cwdParameter],
      cancellation: true,
      result: promptPreviewResultCodec,
    }),
    buildInvocationDescriptor({
      ...identity,
      method: 'promptLineage',
      parameters: [cwdParameter],
      cancellation: true,
      result: promptLineageResultCodec,
    }),
  ]

  const methods = {
    async snapshot(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['state']> {
      return await capture(cwd ?? null, () => handler.state(cwd, { signal }))
    },

    async registryView(
      space: RegistryViewQuery['space'],
      kind: RegistryViewQuery['kind'],
      text?: string,
      onlyIssues?: boolean,
      sort?: RegistryViewQuery['sort'],
      direction?: RegistryViewQuery['direction'],
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['registryView']> {
      const query: RegistryViewQuery = {
        space,
        kind,
        ...(text === undefined ? {} : { text }),
        ...(onlyIssues === undefined ? {} : { onlyIssues }),
        ...(sort === undefined ? {} : { sort }),
        ...(direction === undefined ? {} : { direction }),
      }
      return await capture(cwd ?? null, () => handler.registryView(query, cwd, { signal }))
    },

    async compose(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['compose']> {
      return await capture(cwd ?? null, () => handler.compose(agentName, cwd, { signal }))
    },

    async chain(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['chain']> {
      return await capture(cwd ?? null, () => handler.chain(agentName, cwd, { signal }))
    },

    async plan(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['plan']> {
      return await capture(cwd ?? null, () => handler.plan(edits, cwd, { signal }))
    },

    async commit(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): Promise<{ readonly cwd: string | null; readonly report: WriteReport }> {
      return await capture(cwd ?? null, async () => {
        const outcome = await handler.commit(edits, cwd, { signal })
        if (outcome.kind === 'plan-rejected') {
          const message = outcome.rejections[0]?.message ?? 'edit rejected'
          throw new RemoteError('agent-atelier/edit-rejected', message, { cwd: outcome.cwd, rejections: outcome.rejections })
        }
        assertWriteReport(outcome.cwd, outcome.report)
        return { cwd: outcome.cwd, report: outcome.report }
      })
    },

    async applyRegistryEdit(edit: RegistryEdit, cwd?: string | null, signal?: AbortSignal): Promise<{ readonly cwd: string | null; readonly report: WriteReport }> {
      return await capture(cwd ?? null, async () => {
        const result = await handler.registry(edit, cwd, { signal })
        assertWriteReport(result.cwd, result.report)
        return result
      })
    },

    async invalidate(signal?: AbortSignal): Promise<{ readonly ok: true; readonly scanId: number }> {
      return await capture(null, () => handler.invalidate({ signal }))
    },

    async promptPreview(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptPreview']> {
      return await capture(cwd ?? null, () => handler.promptPreview(agentName, cwd, { signal }))
    },

    async promptLineage(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptLineage']> {
      return await capture(cwd ?? null, () => handler.promptLineage(cwd, { signal }))
    },
  }

  const service = methods as unknown as HostEndpointService
  const binding: TypertRemoteBinding = Object.freeze({ service, serviceKey, namespace })
  Object.defineProperty(service, 'typertRemote', { value: binding, enumerable: true, configurable: false, writable: false })

  const contribution: HostEndpointContribution = {
    package: packageName,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations,
  }

  return { packageName, namespace, serviceKey, service, contribution }
}

/** Structural slice of the host `typert` service this row registers with. */
export interface HostTypertRegistrar {
  register(contribution: HostEndpointContribution): () => Promise<void>
}

/**
 * Mount the endpoint service on the host row and register its strict
 * contribution when the optional `typert` service is present. A deployment
 * without `typert` still serves the REST face.
 */
export function installHostEndpoint(ctx: Context, handler: ControlHandler, options: HostEndpointOptions = {}): HostEndpoint {
  const endpoint = createHostEndpoint(handler, options)
  ctx.effect(() => ctx.provide(endpoint.serviceKey, endpoint.service))
  const candidate: unknown = ctx.get('typert')
  if (typeof candidate === 'object' && candidate !== null) {
    const typert = candidate as Partial<HostTypertRegistrar>
    const register = typert.register
    if (typeof register !== 'function') {
      throw new Error(
        'agent-atelier: the typert service is mounted without a callable register(); '
        + 'the strict endpoint contribution cannot be published',
      )
    }
    ctx.effect(() => register.call(typert, endpoint.contribution))
  }
  return endpoint
}
