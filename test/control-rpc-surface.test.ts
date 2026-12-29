import { afterEach, describe, expect, it } from 'vitest'

import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { ENDPOINT_OPERATIONS } from '../src/control/client-contract/endpoint-operations.ts'
import {
  createControlHandler,
  createMemoryControlClient,
  isReadTokenCapable,
  resolveControlSurfaceDebug,
  selectControlSurface,
} from '../src/control/index.ts'
import { resolveClientControl } from '../src/dsh/client/control-client.ts'
import { ENDPOINT_REMOTE_CONTRIBUTION, ENDPOINT_REMOTE_METHODS, mountEndpointRemote } from '../src/dsh/client/endpoint-remote.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type {
  AgentResourceIdentity,
  AgentAtelierRpcNamespace,
  AgentAtelierRpcRemote,
  ControlClientWithCapabilities,
  RegistryViewQuery,
  RpcControlResult,
} from '../src/control/index.ts'
import type { HostEndpointService } from '../src/dsh/host/endpoint.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const fixture = createControlFixture({ projectRoot: '/surface-proj', dshHome: '/surface-home' })
const { projectRoot: PROJECT, createCore } = fixture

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

function codecTypeSymbol(codec: { readonly mode: string; readonly typeSymbol?: string }): string | undefined {
  return codec.mode === 'strict' ? codec.typeSymbol : undefined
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

interface SharedPair {
  readonly rpc: ControlClientWithCapabilities
  readonly http: ControlClientWithCapabilities
  readonly core: InMemoryControlCore
  readonly headers: Record<string, string>[]
}

function sharedPair(): SharedPair {
  const core = createCore()
  const handler = createControlHandler({ core })
  const endpoint = createHostEndpoint(handler)
  const headers: Record<string, string>[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://host')
    const sent = Object.fromEntries(new Headers(init?.headers).entries())
    headers.push(sent)
    const result = await dispatchControlRequest({
      control: core,
      handler,
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
      headers: sent,
      bodyText: typeof init?.body === 'string' ? init.body : null,
      signal: init?.signal ?? undefined,
      scanId: 1,
    })
    return new Response(result.text ?? (result.body === undefined ? null : JSON.stringify(result.body)), {
      status: result.status,
      headers: result.text === undefined
        ? { 'content-type': 'application/json', ...(result.headers ?? {}) }
        : { ...(result.headers ?? {}) },
    })
  }
  return {
    http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl, cwd: PROJECT }),
    rpc: createRpcControlClient({ remote: rpcRemoteOf(endpoint.service), cwd: PROJECT }),
    core,
    headers,
  }
}

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

describe('control surface selection', () => {
  it('defaults to RPC when available and falls back to REST when absent', () => {
    expect(selectControlSurface({ rpcAvailable: true })).toBe('rpc')
    expect(selectControlSurface({ rpcAvailable: false })).toBe('rest')
    expect(selectControlSurface({ rpcAvailable: false, debug: 'rpc' })).toBe('rest')
  })

  it('honours the debug port only for an available face and lets URL beat config', () => {
    expect(selectControlSurface({ rpcAvailable: true, debug: 'rest' })).toBe('rest')
    expect(selectControlSurface({ rpcAvailable: true, debug: 'rpc' })).toBe('rpc')
    expect(selectControlSurface({ rpcAvailable: true, debug: 'rest', weights: { rpc: 0, rest: 10 } })).toBe('rest')
    expect(resolveControlSurfaceDebug({ search: '?agentAtelierSurface=rest', config: { surface: 'rpc' } })).toBe('rest')
    expect(resolveControlSurfaceDebug({ config: { surface: 'rpc' } })).toBe('rpc')
    expect(resolveControlSurfaceDebug({ search: '?agentAtelierSurface=unknown', config: { surface: 'rest' } })).toBe('rest')
    expect(resolveControlSurfaceDebug({ search: '?other=1' })).toBeUndefined()
  })

  it('accepts cost weights for future signal sources with RPC as tie-break', () => {
    expect(selectControlSurface({ rpcAvailable: true, weights: { rpc: 5, rest: 1 } })).toBe('rest')
    expect(selectControlSurface({ rpcAvailable: true, weights: { rpc: 1, rest: 1 } })).toBe('rpc')
    expect(selectControlSurface({ rpcAvailable: true, weights: { rpc: Number.NaN, rest: 0.5 } })).toBe('rpc')
  })
})

describe('RPC and REST read tokens', () => {
  it('returns the same lightweight agent diagnostics over RPC listAgents/agentDetail and REST', async () => {
    const pair = sharedPair()
    const identity: AgentResourceIdentity = { providerId: 'project-dsh', origin: 'user', agentName: 'alpha' }
    const [rpcList, httpList, rpcDetail, httpDetail] = await Promise.all([
      pair.rpc.listAgents(),
      pair.http.listAgents(),
      pair.rpc.readAgentDetail(identity),
      pair.http.readAgentDetail(identity),
    ])
    expect(rpcList).toEqual(httpList)
    expect(rpcDetail).toEqual(httpDetail)
    expect(httpList.agents[0]?.diagnostics).toEqual({ errors: 0, hints: 1 })
    expect(httpDetail.diagnostics).toEqual(httpList.agents[0]?.diagnostics)
    expect('findings' in httpDetail).toBe(false)
    expect('diagnostics' in (await pair.core.snapshot({ cwd: PROJECT })).models[0]!).toBe(false)
  })

  it('return the same token for the same logical state on snapshot and registry view', async () => {
    const pair = sharedPair()
    const [rpcSnapshot, httpSnapshot] = await Promise.all([pair.rpc.readSnapshot(), pair.http.readSnapshot()])
    expect(rpcSnapshot.kind).toBe('fresh')
    expect(httpSnapshot.kind).toBe('fresh')
    expect(rpcSnapshot.token).toBe(httpSnapshot.token)
    if (rpcSnapshot.kind !== 'fresh' || httpSnapshot.kind !== 'fresh') throw new Error('expected fresh reads')
    expect(rpcSnapshot.value).toEqual(httpSnapshot.value)

    const query: RegistryViewQuery = { space: 'merged', kind: 'model' }
    const [rpcView, httpView] = await Promise.all([
      pair.rpc.readRegistryView(query),
      pair.http.readRegistryView(query),
    ])
    expect(rpcView.kind).toBe('fresh')
    expect(httpView.kind).toBe('fresh')
    expect(rpcView.token).toBe(httpView.token)
    if (rpcView.kind !== 'fresh' || httpView.kind !== 'fresh') throw new Error('expected fresh views')
    expect(rpcView.value).toEqual(httpView.value)

    const [rpcLineage, httpLineage] = await Promise.all([
      pair.rpc.readPromptLineage(),
      pair.http.readPromptLineage(),
    ])
    expect(rpcLineage.kind).toBe('fresh')
    expect(httpLineage.kind).toBe('fresh')
    expect(rpcLineage.token).toBe(httpLineage.token)
    if (rpcLineage.kind !== 'fresh' || httpLineage.kind !== 'fresh') throw new Error('expected fresh lineage reads')
    expect(rpcLineage.value).toEqual(httpLineage.value)

    await pair.rpc.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false })
    const [rpcAfter, httpAfter, rpcLineageAfter, httpLineageAfter] = await Promise.all([
      pair.rpc.readSnapshot(),
      pair.http.readSnapshot(),
      pair.rpc.readPromptLineage(),
      pair.http.readPromptLineage(),
    ])
    expect(rpcAfter.token).toBe(httpAfter.token)
    // `/state` only carries `{cwd, scope}`; a registry write does not change its manifest.
    expect(rpcAfter.token).toBe(rpcSnapshot.token)
    expect(rpcLineageAfter.token).toBe(httpLineageAfter.token)
    expect(rpcLineageAfter.token).not.toBe(rpcLineage.token)
  })

  it('uses conditional requests on REST and never on RPC', async () => {
    const pair = sharedPair()
    const fresh = await pair.http.readSnapshot()
    if (fresh.kind !== 'fresh') throw new Error('expected fresh snapshot')
    const count = pair.headers.length
    const cached = await pair.http.readSnapshot({ ifNoneMatch: fresh.token })
    expect(cached).toEqual({ kind: 'not-modified', token: fresh.token })
    expect(pair.headers[count]?.['if-none-match']).toBe(`"${fresh.token}"`)

    const rpcFresh = await pair.rpc.readSnapshot({ ifNoneMatch: fresh.token })
    expect(rpcFresh.kind).toBe('fresh')
    expect(rpcFresh.token).toBe(fresh.token)

    const viewQuery: RegistryViewQuery = { space: 'merged', kind: 'model' }
    const view = await pair.http.readRegistryView(viewQuery)
    const viewCount = pair.headers.length
    const cachedView = await pair.http.readRegistryView(viewQuery, { ifNoneMatch: view.token })
    expect(cachedView).toEqual({ kind: 'not-modified', token: view.token })
    expect(pair.headers[viewCount]?.['if-none-match']).toBe(`"${view.token}"`)

    const lineage = await pair.http.readPromptLineage()
    if (lineage.kind !== 'fresh') throw new Error('expected fresh lineage')
    const lineageCount = pair.headers.length
    const cachedLineage = await pair.http.readPromptLineage({ ifNoneMatch: lineage.token })
    expect(cachedLineage).toEqual({ kind: 'not-modified', token: lineage.token })
    expect(pair.headers[lineageCount]?.['if-none-match']).toBe(`"${lineage.token}"`)

    const rpcLineage = await pair.rpc.readPromptLineage({ ifNoneMatch: lineage.token })
    expect(rpcLineage.kind).toBe('fresh')
    expect(rpcLineage.token).toBe(lineage.token)
  })

  it('reports the token capability and rejects pre-aborted reads', async () => {
    const pair = sharedPair()
    expect(isReadTokenCapable(pair.rpc)).toBe(true)
    expect(isReadTokenCapable(pair.http)).toBe(true)
    const memory = createMemoryControlClient(createCore(), { cwd: PROJECT })
    expect(isReadTokenCapable(memory)).toBe(true)
    const memoryLineage = await memory.readPromptLineage()
    expect(memoryLineage.kind).toBe('fresh')
    if (memoryLineage.kind !== 'fresh') throw new Error('expected fresh memory lineage')
    expect(memoryLineage.value.models.map(model => model.name)).toContain('gpt5')
    const controller = new AbortController()
    controller.abort()
    await expect(pair.http.readSnapshot({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(pair.rpc.readSnapshot({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(pair.http.readPromptLineage({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(pair.rpc.readPromptLineage({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(memory.readPromptLineage({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('isReadTokenCapable only guards the three ReadTokenPort methods', () => {
    const port = {
      readSnapshot: async () => ({ kind: 'not-modified' as const, token: 'W/"1:state"' }),
      readRegistryView: async () => ({ kind: 'not-modified' as const, token: 'W/"1:view"' }),
      readPromptLineage: async () => ({ kind: 'not-modified' as const, token: 'W/"1:lineage"' }),
    }
    expect(isReadTokenCapable(port)).toBe(true)
    expect(isReadTokenCapable({ readSnapshot: port.readSnapshot })).toBe(false)
    expect(isReadTokenCapable({ readSnapshot: port.readSnapshot, readRegistryView: port.readRegistryView })).toBe(false)
    expect(isReadTokenCapable({ readSnapshot: port.readSnapshot, readPromptLineage: port.readPromptLineage })).toBe(false)
    expect(isReadTokenCapable({ readRegistryView: port.readRegistryView, readPromptLineage: port.readPromptLineage })).toBe(false)
    expect(isReadTokenCapable({
      snapshot: async () => ({}),
      compose: async () => ({}),
      registryView: async () => ({}),
      promptPreview: async () => ({}),
    })).toBe(false)
    expect(isReadTokenCapable({ readSnapshot: true, readRegistryView: port.readRegistryView, readPromptLineage: port.readPromptLineage })).toBe(false)
    expect(isReadTokenCapable(null)).toBe(false)
    expect(isReadTokenCapable(undefined)).toBe(false)
    expect(isReadTokenCapable('readSnapshot')).toBe(false)
    expect(isReadTokenCapable(42)).toBe(false)
    expect(isReadTokenCapable([])).toBe(false)
  })

  it('maps RPC unavailable and write-report failures to shared client errors', async () => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const remote = rpcRemoteOf(endpoint.service)
    const client = createRpcControlClient({ remote, cwd: PROJECT })
    await expect(client.promptPreview('alpha')).rejects.toMatchObject({ status: 503, code: 'unavailable' })

    const report = { results: [{ ok: false, file: '/surface-proj/agent.md', code: 'conflict', message: 'conflict' }], digests: [] }
    const conflict = createRpcControlClient({
      remote: {
        'agent-atelier': {
          ...remote['agent-atelier']!,
          commit: async () => ({ ok: false, error: { code: 'agent-atelier/conflict', message: 'conflict', details: { cwd: PROJECT, report } } }),
        },
      },
      cwd: PROJECT,
    })
    await expect(conflict.commit([])).rejects.toMatchObject({ status: 409, code: 'conflict', report })
  })
})

describe('client Remote contribution', () => {
  it('matches the host strict descriptors and mounts through the Remote service', async () => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    expect(ENDPOINT_REMOTE_CONTRIBUTION.package).toBe(endpoint.packageName)
    expect(ENDPOINT_REMOTE_METHODS).toEqual(Object.keys(ENDPOINT_OPERATIONS))
    expect(Object.keys(ENDPOINT_OPERATIONS)).toEqual(endpoint.contribution.invocations.map(d => d.method))
    expect(ENDPOINT_REMOTE_METHODS.length).toBe(Object.keys(ENDPOINT_OPERATIONS).length)
    for (const operation of Object.values(ENDPOINT_OPERATIONS)) {
      expect(operation.cancellation).toBe(true)
      expect(typeof operation.resultCodecKey).toBe('string')
      for (const parameter of operation.parameters) {
        expect(typeof parameter.name).toBe('string')
        expect(typeof parameter.paramKind).toBe('string')
        expect(typeof parameter.typeSymbol).toBe('string')
      }
    }
    expect(ENDPOINT_REMOTE_CONTRIBUTION.descriptors.map(d => d.method)).toEqual(endpoint.contribution.invocations.map(d => d.method))
    for (const [index, client] of ENDPOINT_REMOTE_CONTRIBUTION.descriptors.entries()) {
      const host = endpoint.contribution.invocations[index]!
      expect(client.id).toBe(host.id)
      expect(client.service).toBe(host.service)
      expect(client.namespace).toBe(host.namespace)
      expect(client.invocation).toEqual(host.invocation)
      expect(client.cancellation).toEqual(host.cancellation)
      expect(client.mode).toBe(host.mode)
      expect(client.parameters.map(p => ({ name: p.name, wire: p.wire, source: p.source, acceptsUndefined: p.acceptsUndefined })))
        .toEqual(host.parameters.map(p => ({ name: p.name, wire: p.wire, source: p.source, acceptsUndefined: p.acceptsUndefined })))
      expect(client.parameters.length).toBe(host.parameters.length)
      for (const [parameterIndex, clientParameter] of client.parameters.entries()) {
        const hostParameter = host.parameters[parameterIndex]
        expect(hostParameter).toBeDefined()
        expect(codecTypeSymbol(clientParameter.codec)).toBe(codecTypeSymbol(hostParameter!.codec))
      }
      for (const parameter of client.parameters) expect(parameter.codec.mode).toBe('strict')
      expect(client.result.mode).toBe('strict')
    }

    let mountedContribution: unknown
    const namespace = rpcRemoteOf(endpoint.service)['agent-atelier']!
    const remote: Record<string, unknown> = {
      $mount: async (contribution: unknown) => {
        mountedContribution = contribution
        Object.defineProperty(remote, 'agent-atelier', { value: namespace, configurable: true, enumerable: true })
        return async () => { delete remote['agent-atelier'] }
      },
    }
    const resolution = await resolveClientControl({ remote, cwd: PROJECT })
    expect(mountedContribution).toBe(ENDPOINT_REMOTE_CONTRIBUTION)
    expect(resolution.surface).toBe('rpc')
    const snapshot = await resolution.client.snapshot()
    expect(snapshot.agents.map(agent => agent.agentName)).toEqual(['alpha'])
    await resolution.mountDispose?.()
  })

  it('falls back to REST without remote and honours debug rest without mounting', async () => {
    const plain = await resolveClientControl({ remote: undefined })
    expect(plain.surface).toBe('rest')
    expect(isReadTokenCapable(plain.client)).toBe(true)

    let mountCalls = 0
    const skipRemote = {
      $mount: async () => {
        mountCalls += 1
        return async () => {}
      },
    }
    const forcedRest = await resolveClientControl({ remote: skipRemote, config: { surface: 'rest' } })
    expect(forcedRest.surface).toBe('rest')
    expect(mountCalls).toBe(0)
  })

  it('keeps mountEndpointRemote fail-closed while resolveClientControl falls back to REST', async () => {
    await expect(mountEndpointRemote({ $mount: async () => undefined }))
      .rejects.toThrow('remote.$mount did not return a disposer')
    await expect(mountEndpointRemote({ $mount: async () => async () => {} }))
      .rejects.toThrow('did not install the agent-atelier namespace')

    let disposed = false
    await expect(mountEndpointRemote({
      $mount: async () => async () => { disposed = true },
    })).rejects.toThrow('did not install the agent-atelier namespace')
    expect(disposed).toBe(true)

    const originalFetch = globalThis.fetch
    const calls: string[] = []
    const state = {
      agents: [], models: [], aliases: [], registryLayers: [], agentDiagnostics: [],
      aliasDiagnostics: [], findings: [], assemblies: {}, scope: { cwd: PROJECT, projectRoot: PROJECT },
    }
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      const url = new URL(calls[calls.length - 1]!, 'http://host/')
      const payloads: Record<string, unknown> = {
        '/agent-atelier/state': { cwd: PROJECT, scope: state.scope },
        '/agent-atelier/agents': { cwd: PROJECT, scope: state.scope, agents: [] },
        '/agent-atelier/models': { cwd: PROJECT, scope: state.scope, models: [] },
        '/agent-atelier/aliases': { cwd: PROJECT, scope: state.scope, aliases: [] },
        '/agent-atelier/findings': { cwd: PROJECT, scope: state.scope, agentDiagnostics: [], aliasDiagnostics: [], findings: [] },
        '/agent-atelier/assemblies': { cwd: PROJECT, scope: state.scope, assemblies: {} },
        '/agent-atelier/registry-layers': { cwd: PROJECT, scope: state.scope, registryLayers: [] },
        '/agent-atelier/prompt-lineage': { cwd: PROJECT, scope: state.scope, layers: [], models: [] },
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(payloads[url.pathname] ?? {}) } as unknown as Response
    }) as typeof fetch
    try {
      const noDisposer = await resolveClientControl({ remote: { $mount: async () => undefined }, cwd: PROJECT })
      expect(noDisposer.surface).toBe('rest')
      expect(noDisposer.mountDispose).toBeUndefined()
      await expect(noDisposer.client.snapshot()).resolves.toEqual(state)

      const incomplete = await resolveClientControl({ remote: { $mount: async () => async () => {} }, cwd: PROJECT })
      expect(incomplete.surface).toBe('rest')
      expect(incomplete.mountDispose).toBeUndefined()
      await expect(incomplete.client.snapshot()).resolves.toEqual(state)

      const rejected = await resolveClientControl({ remote: { $mount: async () => { throw new Error('mount failed') } }, cwd: PROJECT })
      expect(rejected.surface).toBe('rest')
      expect(rejected.mountDispose).toBeUndefined()
      await expect(rejected.client.snapshot()).resolves.toEqual(state)

      expect(calls).toHaveLength(3 * 8)
      for (const [index, call] of calls.entries()) {
        const url = new URL(call, 'http://host/')
        if (index % 8 === 0) expect(url.pathname).toBe('/agent-atelier/state')
        expect(url.searchParams.get('cwd')).toBe(PROJECT)
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
