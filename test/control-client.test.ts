import { describe, expect, it } from 'vitest'

import { isAbortError } from '../src/control/client-contract/client-errors.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createControlHandler, createMemoryControlClient, isDiagnosticReadCapable } from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { AgentAtelierRpcNamespace, ControlClientWithCapabilities, RpcControlResult } from '../src/control/index.ts'
import type { PromptPreviewView } from '../src/contract/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const fixture = createControlFixture({ projectRoot: '/client-proj', dshHome: '/client-home' })
const { projectRoot: PROJECT, createCore } = fixture

/** A fetch double that forwards to the real wire dispatcher. */
function bridge(core: InMemoryControlCore): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    const result = await dispatchControlRequest({
      control: core,
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
      headers,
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
}

interface AdapterPair {
  readonly memory: ControlClientWithCapabilities
  readonly http: ControlClientWithCapabilities
  readonly rpc: ControlClientWithCapabilities
  readonly memoryCore: InMemoryControlCore
  readonly httpCore: InMemoryControlCore
  readonly rpcCore: InMemoryControlCore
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

/** A direct-client Remote double over the real host endpoint factory. */
function rpcRemoteOf(core: InMemoryControlCore): { readonly 'agent-atelier': AgentAtelierRpcNamespace } {
  const service = createHostEndpoint(createControlHandler({ core })).service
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
  return {
    'agent-atelier': {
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
    },
  }
}

function adapters(createCoreFn: () => InMemoryControlCore = createCore): AdapterPair {
  const memoryCore = createCoreFn()
  const httpCore = createCoreFn()
  const rpcCore = createCoreFn()
  return {
    memory: createMemoryControlClient(memoryCore, { cwd: PROJECT }),
    http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: bridge(httpCore), cwd: PROJECT }),
    rpc: createRpcControlClient({ remote: rpcRemoteOf(rpcCore), cwd: PROJECT }),
    memoryCore,
    httpCore,
    rpcCore,
  }
}

describe('control client capability contract across three adapters', () => {
  it('promptLineage returns the same projected view through all three adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.promptLineage(),
      pair.http.promptLineage(),
      pair.rpc.promptLineage(),
    ])

    expect(http).toEqual(memory)
    expect(rpc).toEqual(memory)
    expect(memory.cwd).toBe(PROJECT)
    expect(memory.models.map((model) => model.name)).toEqual(['gpt5'])
    expect(memory.layers.map((layer) => layer.source)).toEqual(['project-dsh', 'user-dsh'])

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.promptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.promptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.promptLineage({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })

  it('memory promptPreview passes the normalized cwd to the injected read face', async () => {
    const seen: (string | undefined)[] = []
    const memory = createMemoryControlClient(createCore(), {
      preview: async (_agentName, options) => {
        seen.push(options?.cwd)
        return { agentName: 'alpha' } as unknown as PromptPreviewView
      },
    })

    await memory.promptPreview('alpha', { cwd: 'relative/path' })
    await memory.promptPreview('alpha', { cwd: '' })
    await memory.promptPreview('alpha', { cwd: '/abs/ok' })
    await memory.promptPreview('alpha')
    expect(seen).toEqual([undefined, undefined, '/abs/ok', undefined])
  })

  it('readPromptLineage returns fresh tokens through all adapters and honours abort', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.readPromptLineage(),
      pair.http.readPromptLineage(),
      pair.rpc.readPromptLineage(),
    ])

    expect(memory.kind).toBe('fresh')
    expect(http.kind).toBe('fresh')
    expect(rpc.kind).toBe('fresh')
    if (memory.kind !== 'fresh' || http.kind !== 'fresh' || rpc.kind !== 'fresh') throw new Error('expected fresh lineage reads')
    expect(memory.token).toBe(http.token)
    expect(rpc.token).toBe(http.token)
    expect(memory.value).toEqual(http.value)
    expect(rpc.value).toEqual(http.value)

    const cached = await pair.http.readPromptLineage({ ifNoneMatch: http.token })
    expect(cached).toEqual({ kind: 'not-modified', token: http.token })

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.readPromptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.readPromptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.readPromptLineage({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })

  it('readSnapshot returns the state payload {cwd, scope} and the same content token through all adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.readSnapshot(),
      pair.http.readSnapshot(),
      pair.rpc.readSnapshot(),
    ])
    for (const read of [memory, http, rpc]) {
      expect(read.kind).toBe('fresh')
      if (read.kind !== 'fresh') throw new Error('expected fresh state read')
      expect(read.value).toEqual({ cwd: PROJECT, scope: { cwd: PROJECT, projectRoot: PROJECT } })
      expect(read.token).toMatch(/^b3s:[A-Za-z0-9_-]{43}$/u)
    }
    if (memory.kind !== 'fresh' || http.kind !== 'fresh' || rpc.kind !== 'fresh') throw new Error('expected fresh state reads')
    expect(memory.token).toBe(http.token)
    expect(rpc.token).toBe(http.token)
  })

  it('diagnostic read port returns the same findings / assemblies / models / aliases through all three adapters', async () => {
    const pair = adapters()
    const [memoryFindings, httpFindings, rpcFindings] = await Promise.all([
      pair.memory.readFindings(),
      pair.http.readFindings(),
      pair.rpc.readFindings(),
    ])
    expect(httpFindings).toEqual(memoryFindings)
    expect(rpcFindings).toEqual(memoryFindings)
    expect(memoryFindings.findings.length).toBeGreaterThan(0)

    const [memoryAssemblies, httpAssemblies, rpcAssemblies] = await Promise.all([
      pair.memory.readAssemblies(),
      pair.http.readAssemblies(),
      pair.rpc.readAssemblies(),
    ])
    expect(httpAssemblies).toEqual(memoryAssemblies)
    expect(rpcAssemblies).toEqual(memoryAssemblies)

    const [memoryModels, httpModels, rpcModels] = await Promise.all([
      pair.memory.readModels(),
      pair.http.readModels(),
      pair.rpc.readModels(),
    ])
    expect(httpModels).toEqual(memoryModels)
    expect(rpcModels).toEqual(memoryModels)
    expect(memoryModels.models.map((model) => model.modelName)).toEqual(['gpt5'])

    const [memoryAliases, httpAliases, rpcAliases] = await Promise.all([
      pair.memory.readAliases(),
      pair.http.readAliases(),
      pair.rpc.readAliases(),
    ])
    expect(httpAliases).toEqual(memoryAliases)
    expect(rpcAliases).toEqual(memoryAliases)
    for (const client of [pair.memory, pair.http, pair.rpc]) expect(isDiagnosticReadCapable(client)).toBe(true)

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.readFindings({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.readFindings({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.readFindings({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })
})
