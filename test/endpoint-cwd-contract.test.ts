import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  createControlHandler,
  createMemoryControlClient,
} from '../src/control/index.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/wire.ts'
import { createControlFixture, STANDARD_DOC_TEXT } from './support/control-fixture.ts'

import type {
  AgentAtelierRpcNamespace,
  AgentAtelierRpcRemote,
  RpcControlResult,
} from '../src/control/index.ts'
import type { HostEndpointService } from '../src/dsh/host/endpoint.ts'
import type { ControlDispatchResult } from '../src/dsh/host/wire.ts'

const fixture = createControlFixture({
  projectRoot: '/abs/ok',
  dshHome: '/abs/home',
  extraFiles: {
    [join('/abs/home', 'agents', 'alpha', 'alpha.agent.md')]: STANDARD_DOC_TEXT,
  },
})
const { projectRoot: PROJECT, createCore } = fixture

const JSON_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json',
  [CLIENT_MARKER_HEADER]: '1',
}

interface CwdCase {
  readonly label: string
  readonly value: unknown
  readonly expected: string | null
  readonly postStatus: 200 | 400
}

/**
 * One input table across all four cwd layers (#212). REST GET can only carry
 * strings, so non-string values are encoded with String(value) there; the POST
 * body carries the original JSON value and is the layer that rejects non-strings.
 */
const CWD_CASES: readonly CwdCase[] = [
  { label: 'undefined', value: undefined, expected: null, postStatus: 200 },
  { label: 'null', value: null, expected: null, postStatus: 200 },
  { label: 'empty string', value: '', expected: null, postStatus: 200 },
  { label: 'over-long string', value: `/${'x'.repeat(5000)}`, expected: null, postStatus: 200 },
  { label: 'NUL-bearing string', value: 'a\0b', expected: null, postStatus: 200 },
  { label: 'relative path', value: 'relative/path', expected: null, postStatus: 200 },
  { label: 'absolute path', value: '/abs/ok', expected: '/abs/ok', postStatus: 200 },
  { label: 'number', value: 123, expected: null, postStatus: 400 },
  { label: 'boolean', value: true, expected: null, postStatus: 400 },
  { label: 'object', value: {}, expected: null, postStatus: 400 },
  { label: 'array', value: [], expected: null, postStatus: 400 },
]

function queryCwd(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return typeof value === 'string' ? value : String(value)
}

async function call(
  core: ReturnType<typeof createCore>,
  method: 'GET' | 'POST',
  pathname: string,
  options: {
    readonly search?: URLSearchParams | undefined
    readonly body?: unknown
    readonly headers?: Readonly<Record<string, string>> | undefined
  } = {},
): Promise<ControlDispatchResult> {
  return await dispatchControlRequest({
    control: core,
    method,
    pathname,
    search: options.search ?? new URLSearchParams(),
    headers: options.headers ?? (method === 'GET' ? {} : JSON_HEADERS),
    bodyText: method === 'GET' || options.body === undefined ? null : JSON.stringify(options.body),
    scanId: 1,
  })
}

function bodyOf(result: ControlDispatchResult): { readonly cwd?: string | null; readonly error?: { readonly code?: string } } {
  return result.body as { readonly cwd?: string | null; readonly error?: { readonly code?: string } }
}

function cwdParser(endpoint: ReturnType<typeof createHostEndpoint>): (value: unknown) => unknown {
  const descriptor = endpoint.contribution.invocations.find((candidate) => candidate.method === 'snapshot')
  const parameter = descriptor?.parameters.find((candidate) => candidate.name === 'cwd')
  if (parameter === undefined || parameter.codec.mode !== 'strict') {
    throw new Error('snapshot has no strict cwd codec')
  }
  return parameter.codec.create().parse
}

interface FailureLike {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

function isFailureLike(value: unknown): value is FailureLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { code?: unknown }).code === 'string'
    && typeof (value as { message?: unknown }).message === 'string'
}

function rpcRemoteOf(service: HostEndpointService): AgentAtelierRpcRemote {
  const wrap = async <T>(run: () => Promise<T>): Promise<RpcControlResult<T>> => {
    try {
      return { ok: true, value: await run() }
    } catch (error) {
      if (isFailureLike(error)) {
        return { ok: false, error: { code: error.code, message: error.message, details: error.details } }
      }
      throw error
    }
  }
  const namespace: AgentAtelierRpcNamespace = {
    snapshot: (cwd, signal) => wrap(() => service.snapshot(cwd, signal)),
    registryView: (space, kind, text, onlyIssues, sort, direction, cwd, signal) =>
      wrap(() => service.registryView(space, kind, text, onlyIssues, sort, direction, cwd, signal)),
    compose: (agentName, cwd, signal) => wrap(() => service.compose(agentName, cwd, signal)),
    chain: (agentName, cwd, signal) => wrap(() => service.chain(agentName, cwd, signal)),
    agentChainReport: (providerId, origin, agentName, cwd, signal) =>
      wrap(() => service.agentChainReport(providerId, origin, agentName, cwd, signal)),
    plan: (edits, cwd, signal) => wrap(() => service.plan(edits, cwd, signal)),
    commit: (edits, cwd, signal) => wrap(() => service.commit(edits, cwd, signal)),
    applyRegistryEdit: (edit, cwd, signal) => wrap(() => service.applyRegistryEdit(edit, cwd, signal)),
    invalidate: (cwd, signal) => wrap(() => service.invalidate(cwd, signal)),
    promptPreview: (agentName, cwd, signal) => wrap(() => service.promptPreview(agentName, cwd, signal)),
    agentPromptPreview: (providerId, origin, agentName, cwd, signal) =>
      wrap(() => service.agentPromptPreview(providerId, origin, agentName, cwd, signal)),
    promptLineage: (cwd, signal) => wrap(() => service.promptLineage(cwd, signal)),
    listAgents: (cwd, signal) => wrap(() => service.listAgents(cwd, signal)),
    listModels: (cwd, signal) => wrap(() => service.listModels(cwd, signal)),
    listAliases: (cwd, signal) => wrap(() => service.listAliases(cwd, signal)),
    agentDetail: (providerId, origin, agentName, cwd, signal) => wrap(() => service.agentDetail(providerId, origin, agentName, cwd, signal)),
    modelDetail: (modelName, cwd, signal) => wrap(() => service.modelDetail(modelName, cwd, signal)),
      agentChunk: (providerId, origin, agentName, slot, cwd, signal) => wrap(() => service.agentChunk(providerId, origin, agentName, slot, cwd, signal)),
      modelChunk: (modelName, slot, cwd, signal) => wrap(() => service.modelChunk(modelName, slot, cwd, signal)),
      agentChunks: (providerId, origin, agentName, cwd, signal) => wrap(() => service.agentChunks(providerId, origin, agentName, cwd, signal)),
      modelChunks: (modelName, cwd, signal) => wrap(() => service.modelChunks(modelName, cwd, signal)),
    findings: (cwd, signal) => wrap(() => service.findings(cwd, signal)),
    assemblies: (cwd, signal) => wrap(() => service.assemblies(cwd, signal)),
    registryLayers: (cwd, signal) => wrap(() => service.registryLayers(cwd, signal)),
    planAgentWrite: (providerId, origin, agentName, edits, cwd, signal) =>
      wrap(() => service.planAgentWrite(providerId, origin, agentName, edits, cwd, signal)),
    applyAgentWrite: (providerId, origin, agentName, edits, base, cwd, signal) =>
      wrap(() => service.applyAgentWrite(providerId, origin, agentName, edits, base, cwd, signal)),
    planGroupSelection: (request, cwd, signal) => wrap(() => service.planGroupSelection(request, cwd, signal)),
    applyGroupSelection: (request, cwd, signal) => service.applyGroupSelection(request, cwd, signal),
    applyGroupAvailability: (request, cwd, signal) => wrap(() => service.applyGroupAvailability(request, cwd, signal)),
    planModelWrite: (modelName, edits, cwd, signal) =>
      wrap(() => service.planModelWrite(modelName, edits, cwd, signal)),
    applyModelWrite: (modelName, edits, base, cwd, signal) =>
      wrap(() => service.applyModelWrite(modelName, edits, base, cwd, signal)),
    planAliasWrite: (alias, edits, cwd, signal) =>
      wrap(() => service.planAliasWrite(alias, edits, cwd, signal)),
    applyAliasWrite: (alias, edits, base, cwd, signal) =>
      wrap(() => service.applyAliasWrite(alias, edits, base, cwd, signal)),
  }
  return { 'agent-atelier': namespace }
}

describe('cwd soft-boundary contract across faces (#212)', () => {
  it.each(CWD_CASES)('direct handler and memory adapter normalize $label', async ({ value, expected }) => {
    const handler = createControlHandler({ core: createCore() })
    const direct = await handler.state(value as never)
    expect(direct.value.cwd).toBe(expected)

    // No constructor cwd: the call value is the only scope input, so null and
    // non-string values reach normalizeEndpointCwd directly.
    const memory = createMemoryControlClient(createCore())
    const view = await memory.promptLineage({ cwd: value as never })
    expect(view.cwd).toBe(expected)
  })

  it.each(CWD_CASES)('REST GET and POST apply the documented $label envelope', async ({ value, expected, postStatus }) => {
    const queryValue = queryCwd(value)

    const stateSearch = new URLSearchParams()
    if (queryValue !== undefined) stateSearch.set('cwd', queryValue)
    const state = await call(createCore(), 'GET', '/agent-atelier/state', { search: stateSearch })
    expect(state.status).toBe(200)
    expect(bodyOf(state).cwd).toBe(expected)

    const viewSearch = new URLSearchParams({ space: 'merged', kind: 'model' })
    if (queryValue !== undefined) viewSearch.set('cwd', queryValue)
    const view = await call(createCore(), 'GET', '/agent-atelier/registry-view', { search: viewSearch })
    expect(view.status).toBe(200)
    expect(bodyOf(view).cwd).toBe(expected)

    const compose = await call(createCore(), 'POST', '/agent-atelier/compose', {
      body: { agentName: 'alpha', cwd: value },
    })
    expect(compose.status).toBe(postStatus)
    if (postStatus === 200) {
      expect(bodyOf(compose).cwd).toBe(expected)
    } else {
      expect(bodyOf(compose).error?.code).toBe('invalid-request')
    }
  })

  it('REST GET rejects duplicate cwd query keys as 400', async () => {
    const state = await call(createCore(), 'GET', '/agent-atelier/state', {
      search: new URLSearchParams([['cwd', '/a'], ['cwd', '/b']]),
    })
    expect(state.status).toBe(400)
    expect(bodyOf(state).error?.code).toBe('invalid-request')

    const view = await call(createCore(), 'GET', '/agent-atelier/registry-view', {
      search: new URLSearchParams([['space', 'merged'], ['kind', 'model'], ['cwd', '/a'], ['cwd', '/b']]),
    })
    expect(view.status).toBe(400)
    expect(bodyOf(view).error?.code).toBe('invalid-request')
  })

  it.each(CWD_CASES)('host cwd codec handles $label', ({ value, expected }) => {
    const parseCwd = cwdParser(createHostEndpoint(createControlHandler({ core: createCore() })))
    if (typeof value === 'string' || value === undefined || value === null) {
      expect(parseCwd(value)).toBe(expected)
    } else {
      // The gateway turns this strict-codec TypeError into gateway/input-invalid,
      // which the RPC client maps to 400 invalid-request below.
      expect(() => parseCwd(value)).toThrow(TypeError)
    }
  })

  it.each(['gateway/input-invalid', 'gateway/arguments-invalid'])('RPC client maps %s to 400 invalid-request', async (code) => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const namespace = rpcRemoteOf(endpoint.service)['agent-atelier']!
    const client = createRpcControlClient({
      remote: {
        'agent-atelier': {
          ...namespace,
          snapshot: async () => ({ ok: false, error: { code, message: 'x' } }),
        },
      },
    })
    await expect(client.snapshot()).rejects.toMatchObject({ status: 400, code: 'invalid-request' })
  })

  it('HTTP and RPC keep call cwd overriding constructor cwd', async () => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const seen: (string | null | undefined)[] = []
    const base = rpcRemoteOf(endpoint.service)['agent-atelier']!
    const rpc = createRpcControlClient({
      cwd: PROJECT,
      remote: {
        'agent-atelier': {
          ...base,
          snapshot: async (cwd, signal) => {
            seen.push(cwd)
            return await base.snapshot(cwd, signal)
          },
        },
      },
    })
    await rpc.snapshot({ cwd: '/override' })
    await rpc.snapshot()
    expect(seen).toEqual(['/override', PROJECT])

    const urls: string[] = []
    const scope = { cwd: '/override', projectRoot: null }
    const payloads: Record<string, unknown> = {
      '/agent-atelier/state': { cwd: PROJECT, scope },
      '/agent-atelier/agents': { cwd: PROJECT, scope, agents: [] },
      '/agent-atelier/models': { cwd: PROJECT, scope, models: [] },
      '/agent-atelier/aliases': { cwd: PROJECT, scope, aliases: [] },
      '/agent-atelier/findings': { cwd: PROJECT, scope, agentDiagnostics: [], aliasDiagnostics: [], findings: [] },
      '/agent-atelier/assemblies': { cwd: PROJECT, scope, assemblies: {} },
      '/agent-atelier/registry-layers': { cwd: PROJECT, scope, registryLayers: [] },
      '/agent-atelier/prompt-lineage': { cwd: PROJECT, scope, layers: [], models: [] },
    }
    const http = createHttpControlClient({
      cwd: PROJECT,
      fetchImpl: async (input) => {
        const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        urls.push(href)
        const pathname = new URL(href, 'http://host').pathname
        return new Response(JSON.stringify(payloads[pathname]), { status: 200 })
      },
    })
    await http.snapshot({ cwd: '/override' })
    await http.snapshot()
    expect(urls.map((url) => new URL(url, 'http://host').searchParams.get('cwd'))).toEqual([
      ...Array.from({ length: 8 }, () => '/override'),
      ...Array.from({ length: 8 }, () => PROJECT),
    ])
  })
})
