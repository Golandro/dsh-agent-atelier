/**
 * Canonical agent-resource reads + cache route (#257 frontend switch): the
 * memory, HTTP and RPC adapters answer the same document / chain-report /
 * prompt-preview values; HTTP uses the canonical resource routes and RPC its
 * existing canonical methods; the cache clear goes to DELETE /cache.
 */
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE, ControlClientError, isAbortError, previewViewOf } from '../src/control/index.ts'
import { createHttpControlClient } from '../src/control/http-client.ts'
import { createRpcControlClient } from '../src/control/rpc-client.ts'
import { createControlHandler, createMemoryControlClient } from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createRegistryWriter } from '../src/client/ui-core/registry-writes.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { AgentResourceIdentity, AgentAtelierRpcRemote } from '../src/control/index.ts'
import type { PromptPreviewResponse } from '../src/contract/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/read-port-proj'
const HOME = '/read-port-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const IDENTITY: AgentResourceIdentity = { providerId: 'project-dsh', origin: 'user', agentName: 'alpha' }

const PREVIEW_RESPONSE = {
  cwd: PROJECT,
  assembledAt: '2026-01-01T00:00:00.000Z',
  scanId: 1,
  segments: { groups: [], segments: [] },
  sideEffects: [],
  notes: [],
} as unknown as PromptPreviewResponse

function createCore(): InMemoryControlCore {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [join(AGENTS, 'registry.yaml')]: 'models:\n  fast:\n    provider: acme\n    model: chat\n',
      [join(AGENTS, 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\n---\nAlpha body\n',
    },
  })
}

function bridge(core: InMemoryControlCore): typeof fetch {
  const handler = createControlHandler({
    core,
    preview: { preview: async () => PREVIEW_RESPONSE },
  })
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const result = await dispatchControlRequest({
      control: core,
      handler,
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      bodyText: typeof init?.body === 'string' ? init.body : null,
      signal: init?.signal ?? undefined,
      scanId: 1,
    })
    return new Response(result.status === 204 ? null : JSON.stringify(result.body), {
      status: result.status,
      headers: { 'content-type': 'application/json' },
    })
  }
}

function rpcRemoteOf(core: InMemoryControlCore, calls: string[] = []): AgentAtelierRpcRemote {
  const handler = createControlHandler({
    core,
    preview: { preview: async () => PREVIEW_RESPONSE },
  })
  const service = createHostEndpoint(handler).service
  const namespace = {
    compose: async (agentName: string, cwd?: string | null, signal?: AbortSignal) => {
      calls.push('compose')
      return { ok: true as const, value: await service.compose(agentName, cwd, signal) }
    },
    chain: async (agentName: string, cwd?: string | null, signal?: AbortSignal) => {
      calls.push('chain')
      return { ok: true as const, value: await service.chain(agentName, cwd, signal) }
    },
    promptPreview: async (agentName: string, cwd?: string | null, signal?: AbortSignal) => {
      calls.push('promptPreview')
      return { ok: true as const, value: await service.promptPreview(agentName, cwd, signal) }
    },
  }
  return { 'agent-atelier': namespace } as unknown as AgentAtelierRpcRemote
}

function adapters() {
  const memoryCore = createCore()
  const httpCore = createCore()
  const rpcCore = createCore()
  const rpcCalls: string[] = []
  return {
    memoryCore,
    httpCore,
    memory: createMemoryControlClient(memoryCore, {
      cwd: PROJECT,
      preview: async (agentName) => previewViewOf(PREVIEW_RESPONSE, agentName),
    }),
    http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: bridge(httpCore), cwd: PROJECT }),
    rpc: createRpcControlClient({ remote: rpcRemoteOf(rpcCore, rpcCalls), cwd: PROJECT }),
    rpcCalls,
  }
}

describe('agent resource read port adapters (#257)', () => {
  it('returns the same document, chain report and prompt preview through memory, HTTP and RPC', async () => {
    const pair = adapters()
    const [memoryDoc, httpDoc, rpcDoc] = await Promise.all([
      pair.memory.readAgentDocument(IDENTITY),
      pair.http.readAgentDocument(IDENTITY),
      pair.rpc.readAgentDocument(IDENTITY),
    ])
    expect(httpDoc).toEqual(memoryDoc)
    expect(rpcDoc).toEqual(memoryDoc)
    expect(memoryDoc.agentName).toBe('alpha')
    expect(memoryDoc.bodyText).toContain('Alpha body')

    const [memoryChain, httpChain, rpcChain] = await Promise.all([
      pair.memory.readAgentChainReport(IDENTITY),
      pair.http.readAgentChainReport(IDENTITY),
      pair.rpc.readAgentChainReport(IDENTITY),
    ])
    expect(httpChain).toEqual(memoryChain)
    expect(rpcChain).toEqual(memoryChain)

    const [memoryPreview, httpPreview, rpcPreview] = await Promise.all([
      pair.memory.readAgentPromptPreview(IDENTITY),
      pair.http.readAgentPromptPreview(IDENTITY),
      pair.rpc.readAgentPromptPreview(IDENTITY),
    ])
    expect(httpPreview).toEqual(memoryPreview)
    expect(rpcPreview).toEqual(memoryPreview)
    expect(memoryPreview.agentName).toBe('alpha')
    expect(pair.rpcCalls).toEqual(['compose', 'chain', 'promptPreview'])
  })

  it('HTTP reads hit the canonical resource routes with query cwd and no legacy action routes', async () => {
    const core = createCore()
    const requests: { url: URL; method: string; headers: Record<string, string>; body: string | undefined }[] = []
    const recording: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      requests.push({
        url,
        method: init?.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: typeof init?.body === 'string' ? init.body : undefined,
      })
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })
    await http.readAgentDocument(IDENTITY)
    await http.readAgentChainReport(IDENTITY)
    await http.readAgentPromptPreview(IDENTITY)

    expect(requests.map((request) => request.url.pathname)).toEqual([
      '/agent-atelier/agents/project-dsh/user/alpha/document',
      '/agent-atelier/agents/project-dsh/user/alpha/chain-report',
      '/agent-atelier/agents/project-dsh/user/alpha/prompt-previews',
    ])
    expect(requests.map((request) => request.method)).toEqual(['GET', 'GET', 'POST'])
    for (const request of requests) {
      expect(Object.fromEntries(request.url.searchParams)).toEqual({ cwd: PROJECT })
    }
    expect(requests[0]?.headers[CLIENT_MARKER_HEADER]).toBeUndefined()
    expect(requests[1]?.headers[CLIENT_MARKER_HEADER]).toBeUndefined()
    expect(requests[2]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
    expect(requests[2]?.headers['content-type']).toBe('application/json')
  })

  it('unknown identity rejects with 404 on the strict HTTP route and in memory', async () => {
    const pair = adapters()
    const wrong: AgentResourceIdentity = { providerId: 'user-dsh', origin: 'user', agentName: 'alpha' }
    const [memoryError, httpError] = await Promise.all([
      pair.memory.readAgentDocument(wrong).catch((error: unknown) => error),
      pair.http.readAgentDocument(wrong).catch((error: unknown) => error),
    ])
    for (const error of [memoryError, httpError]) {
      expect(error).toBeInstanceOf(ControlClientError)
      expect((error as ControlClientError).status).toBe(404)
      expect((error as ControlClientError).code).toBe('not-found')
    }
  })

  it('pre-aborted calls reject with AbortError through every adapter', async () => {
    const pair = adapters()
    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.readAgentDocument(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
      pair.http.readAgentDocument(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.readAgentDocument(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })
})

describe('frontend cache clear and registry writes on the new backend (#257)', () => {
  it('HTTP invalidate clears the cache with DELETE /cache and no cwd', async () => {
    const core = createCore()
    const requests: { url: URL; method: string; headers: Record<string, string> }[] = []
    const recording: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      requests.push({ url, method: init?.method ?? 'GET', headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })
    await http.invalidate({ cwd: PROJECT })

    expect(requests).toHaveLength(1)
    expect(requests[0]?.method).toBe('DELETE')
    expect(requests[0]?.url.pathname).toBe('/agent-atelier/cache')
    expect(requests[0]?.url.search).toBe('')
    expect(requests[0]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
  })

  it('registry write channel plans and applies model resources over the canonical HTTP routes', async () => {
    const core = createCore()
    const requests: { url: URL; method: string; body: unknown }[] = []
    const recording: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      requests.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      })
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })
    const writer = createRegistryWriter({
      planModelWrite: (name, edits, options) => http.planModelWrite(name, edits, options),
      applyModelWrite: (name, edits, options) => http.applyModelWrite(name, edits, options),
      planAliasWrite: (alias, edits, options) => http.planAliasWrite(alias, edits, options),
      applyAliasWrite: (alias, edits, options) => http.applyAliasWrite(alias, edits, options),
      reloadAfterWrite: async () => {},
    })
    const outcome = await writer.run([{ kind: 'setAvailable', modelName: 'fast', available: false }], { cwd: PROJECT, signal: new AbortController().signal })

    expect(outcome.status).toBe('ok')
    expect(outcome.changedCount).toBe(1)
    expect(requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      'POST /agent-atelier/models/fast/write-plans',
      'PATCH /agent-atelier/models/fast',
    ])
    for (const request of requests) {
      expect(Object.fromEntries(request.url.searchParams)).toEqual({ cwd: PROJECT })
    }
    expect(requests[1]?.body).toMatchObject({ edits: [{ kind: 'setAvailable', modelName: 'fast', available: false }] })
    expect((requests[1]?.body as { base?: unknown }).base).toEqual(expect.any(String))
  })
})
