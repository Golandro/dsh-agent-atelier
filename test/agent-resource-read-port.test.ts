/**
 * Canonical agent-resource reads + cache route (#257 frontend switch, #276 / #286):
 * the memory, HTTP and RPC adapters answer the same parent detail and other
 * reads (chain-report / prompt-preview); the editor no longer has a chunk read
 * on this port. HTTP uses the canonical resource routes and RPC its canonical
 * methods; the cache clear goes to DELETE /cache.
 */
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE, ControlClientError, isAbortError, previewViewOf } from '../src/control/index.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createControlHandler, createMemoryControlClient } from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createRegistryWriter } from '../src/client/ui-core/registry-writes.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { AgentResourceIdentity, AgentAtelierRpcRemote, ControlPreviewPort, RpcControlResult } from '../src/control/index.ts'
import type { PromptPreviewResponse } from '../src/contract/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/read-port-proj'
const HOME = '/read-port-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const IDENTITY: AgentResourceIdentity = { providerId: 'project-dsh', origin: 'user', agentName: 'alpha' }
const USER_IDENTITY: AgentResourceIdentity = { providerId: 'user-dsh', origin: 'user', agentName: 'alpha' }
const UNKNOWN_IDENTITY: AgentResourceIdentity = { providerId: 'missing-provider', origin: 'user', agentName: 'alpha' }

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
      [join(HOME, 'agents', 'alpha', 'alpha.agent.md')]: '---\nname: User Alpha\n---\nUser alpha body\n',
    },
  })
}

function previewPortOf(core: InMemoryControlCore): ControlPreviewPort {
  return {
    preview: async (request) => {
      if (request.identity !== undefined) {
        await core.assertAgentIdentity(request.identity.providerId, request.identity.origin, request.agentName, { cwd: request.cwd })
      }
      return PREVIEW_RESPONSE
    },
  }
}

function bridge(core: InMemoryControlCore, options: { readonly preview?: boolean } = {}): typeof fetch {
  const handler = createControlHandler({
    core,
    ...(options.preview === false ? {} : { preview: previewPortOf(core) }),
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

function rpcRemoteOf(
  core: InMemoryControlCore,
  calls: string[] = [],
  options: { readonly preview?: boolean } = {},
): AgentAtelierRpcRemote {
  const handler = createControlHandler({
    core,
    ...(options.preview === false ? {} : { preview: previewPortOf(core) }),
  })
  const service = createHostEndpoint(handler).service
  const wrap = async <T>(name: string, run: () => Promise<T>): Promise<RpcControlResult<T>> => {
    calls.push(name)
    try {
      return { ok: true, value: await run() }
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
        const failure = error as { code: string; message: string; details?: unknown }
        return { ok: false, error: { code: failure.code, message: failure.message, details: failure.details } }
      }
      throw error
    }
  }
  const namespace = {
    agentDetail: async (providerId: string, origin: string, agentName: string, cwd?: string | null, signal?: AbortSignal) => {
      return await wrap('agentDetail', () => service.agentDetail(providerId, origin, agentName, cwd, signal))
    },
    chain: async (agentName: string, cwd?: string | null, signal?: AbortSignal) => {
      return await wrap('chain', () => service.chain(agentName, cwd, signal))
    },
    agentChainReport: async (
      providerId: string,
      origin: string,
      agentName: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ) => {
      return await wrap('agentChainReport', () => service.agentChainReport(providerId, origin, agentName, cwd, signal))
    },
    promptPreview: async (agentName: string, cwd?: string | null, signal?: AbortSignal) => {
      return await wrap('promptPreview', () => service.promptPreview(agentName, cwd, signal))
    },
    agentPromptPreview: async (
      providerId: string,
      origin: string,
      agentName: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ) => {
      return await wrap('agentPromptPreview', () => service.agentPromptPreview(providerId, origin, agentName, cwd, signal))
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

function adaptersWithoutPreview() {
  const memoryCore = createCore()
  const httpCore = createCore()
  const rpcCore = createCore()
  return {
    memory: createMemoryControlClient(memoryCore, { cwd: PROJECT }),
    http: createHttpControlClient({
      baseUrl: 'http://host/agent-atelier',
      fetchImpl: bridge(httpCore, { preview: false }),
      cwd: PROJECT,
    }),
    rpc: createRpcControlClient({ remote: rpcRemoteOf(rpcCore, [], { preview: false }), cwd: PROJECT }),
  }
}

describe('agent resource read port adapters (#257 / #286)', () => {
  describe('文档读', () => {
    it('returns the same parent detail with framing and blocks through memory, HTTP and RPC', async () => {
      const pair = adapters()
      const [memoryDetail, httpDetail, rpcDetail] = await Promise.all([
        pair.memory.readAgentDetail(IDENTITY),
        pair.http.readAgentDetail(IDENTITY),
        pair.rpc.readAgentDetail(IDENTITY),
      ])
      expect(httpDetail).toEqual(memoryDetail)
      expect(rpcDetail).toEqual(memoryDetail)
      expect(memoryDetail.agentName).toBe('alpha')
      expect(memoryDetail.framing).toEqual({ kind: 'fenced', opening: '---\n', closing: '---\n' })
      expect(memoryDetail.blocks).toEqual([
        { id: 'frontmatter', kind: 'frontmatter', file: join(AGENTS, 'alpha', 'alpha.agent.md'), text: 'name: Alpha\n' },
        { id: 'prose', kind: 'prose', file: join(AGENTS, 'alpha', 'alpha.agent.md'), text: 'Alpha body\n' },
      ])
      expect(pair.rpcCalls).toEqual(['agentDetail'])
    })

    it('requests only the canonical detail path with query cwd and never the removed chunk arrays or legacy actions', async () => {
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
      await http.readAgentDetail(IDENTITY)

      expect(requests.map((request) => request.url.pathname)).toEqual([
        '/agent-atelier/agents/project-dsh/user/alpha',
      ])
      expect(requests.map((request) => request.method)).toEqual(['GET'])
      expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({ cwd: PROJECT })
      expect(requests[0]?.headers[CLIENT_MARKER_HEADER]).toBeUndefined()
      expect(requests.some((request) => request.url.pathname.includes('/chunks'))).toBe(false)
      expect(requests.some((request) => request.url.pathname.endsWith('/document'))).toBe(false)
      expect(requests.some((request) => /\/(compose|chain|prompt-preview)$/u.test(request.url.pathname))).toBe(false)
    })

    it('rejects malformed 2xx detail responses with 500 internal', async () => {
      const pair = adapters()
      const valid = await pair.memory.readAgentDetail(IDENTITY)
      const variants: { readonly name: string; readonly mutate: (body: Record<string, unknown>) => void }[] = [
        { name: 'missing entryETag', mutate: (body) => { delete body.entryETag } },
        { name: 'missing chunks', mutate: (body) => { delete body.chunks } },
        { name: 'bad chunk item', mutate: (body) => { body.chunks = [{ slot: 0 }] } },
        { name: 'missing diagnostics', mutate: (body) => { delete body.diagnostics } },
        { name: 'negative diagnostics', mutate: (body) => { body.diagnostics = { errors: -1, hints: 0 } } },
        { name: 'bad framing kind', mutate: (body) => { body.framing = { kind: 'broken' } } },
        { name: 'fenced framing without closing', mutate: (body) => { body.framing = { kind: 'fenced', opening: '---\n' } } },
        { name: 'incomplete block', mutate: (body) => { body.blocks = [{ id: 'prose', kind: 'prose', file: 'x' }] } },
        { name: 'invalid block id', mutate: (body) => { body.blocks = [{ id: 'unknown', kind: 'prose', file: 'x', text: '' }] } },
        { name: 'invalid block kind', mutate: (body) => { body.blocks = [{ id: 'prose', kind: 'unknown', file: 'x', text: '' }] } },
        { name: 'missing agent metadata', mutate: (body) => { delete body.agentName } },
        { name: 'invalid block body', mutate: (body) => { body.blocks = 'not-an-array' } },
      ]
      for (const variant of variants) {
        const body = structuredClone(valid) as unknown as Record<string, unknown>
        variant.mutate(body)
        const http = createHttpControlClient({
          baseUrl: 'http://host/agent-atelier',
          fetchImpl: async () => new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
          cwd: PROJECT,
        })
        const error = await http.readAgentDetail(IDENTITY).catch((failure: unknown) => failure)
        expect(error, variant.name).toBeInstanceOf(ControlClientError)
        expect((error as ControlClientError).status, variant.name).toBe(500)
        expect((error as ControlClientError).code, variant.name).toBe('internal')
      }
    })

    it('accepts a valid detail response whose cwd is null', async () => {
      const pair = adapters()
      const valid = await pair.memory.readAgentDetail(IDENTITY)
      const body = { ...valid, cwd: null, scope: { cwd: null, projectRoot: null } }
      const http = createHttpControlClient({
        baseUrl: 'http://host/agent-atelier',
        fetchImpl: async () => new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
        cwd: PROJECT,
      })
      await expect(http.readAgentDetail(IDENTITY)).resolves.toEqual(body)
    })

    it('unknown identity rejects with 404 on detail through every adapter', async () => {
      const pair = adapters()
      const wrong = UNKNOWN_IDENTITY
      const errors = await Promise.all([
        pair.memory.readAgentDetail(wrong).catch((error: unknown) => error),
        pair.http.readAgentDetail(wrong).catch((error: unknown) => error),
        pair.rpc.readAgentDetail(wrong).catch((error: unknown) => error),
      ])
      for (const error of errors) {
        expect(error).toBeInstanceOf(ControlClientError)
        expect((error as ControlClientError).status).toBe(404)
        expect((error as ControlClientError).code).toBe('not-found')
      }
    })

    it('pre-aborted detail calls reject with AbortError through every adapter', async () => {
      const pair = adapters()
      const controller = new AbortController()
      controller.abort()
      const errors = await Promise.all([
        pair.memory.readAgentDetail(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
        pair.http.readAgentDetail(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
        pair.rpc.readAgentDetail(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
      ])
      for (const error of errors) expect(isAbortError(error)).toBe(true)
    })
  })

  describe('其他读', () => {
    it('returns the same chain report and prompt preview through memory, HTTP and RPC', async () => {
      const pair = adapters()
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
      expect(pair.rpcCalls).not.toContain('agentChunks')
    })

    it('HTTP other reads hit the canonical routes with query cwd and no chunk arrays or legacy actions', async () => {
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
      await http.readAgentChainReport(IDENTITY)
      await http.readAgentPromptPreview(IDENTITY)

      expect(requests.map((request) => request.url.pathname)).toEqual([
        '/agent-atelier/agents/project-dsh/user/alpha/chain-report',
        '/agent-atelier/agents/project-dsh/user/alpha/prompt-previews',
      ])
      expect(requests.map((request) => request.method)).toEqual(['GET', 'POST'])
      for (const request of requests) {
        expect(Object.fromEntries(request.url.searchParams)).toEqual({ cwd: PROJECT })
      }
      expect(requests[0]?.headers[CLIENT_MARKER_HEADER]).toBeUndefined()
      expect(requests[1]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
      expect(requests[1]?.headers['content-type']).toBe('application/json')
      expect(requests.some((request) => request.url.pathname.includes('/chunks'))).toBe(false)
      expect(requests.some((request) => request.url.pathname.endsWith('/document'))).toBe(false)
    })

    it('keeps duplicate names across roots on the winning identity and rejects the shadowed root', async () => {
      const pair = adapters()
      const [memoryDetail, httpDetail, rpcDetail] = await Promise.all([
        pair.memory.readAgentDetail(IDENTITY),
        pair.http.readAgentDetail(IDENTITY),
        pair.rpc.readAgentDetail(IDENTITY),
      ])
      expect(httpDetail).toEqual(memoryDetail)
      expect(rpcDetail).toEqual(memoryDetail)
      expect(memoryDetail.path).toBe(join(AGENTS, 'alpha', 'alpha.agent.md'))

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

      for (const method of ['readAgentDetail', 'readAgentChainReport', 'readAgentPromptPreview'] as const) {
        const errors = await Promise.all([
          pair.memory[method](USER_IDENTITY).catch((error: unknown) => error),
          pair.http[method](USER_IDENTITY).catch((error: unknown) => error),
          pair.rpc[method](USER_IDENTITY).catch((error: unknown) => error),
        ])
        for (const error of errors) {
          expect(error, method).toBeInstanceOf(ControlClientError)
          expect((error as ControlClientError).status, method).toBe(404)
          expect((error as ControlClientError).code, method).toBe('not-found')
          expect((error as Error).message, method).toBe('unknown agent resource: user-dsh/user/alpha')
        }
      }
    })

    it('rejects a wrong provider identity with 404 not-found across all three reads and adapters', async () => {
      const pair = adapters()
      for (const method of ['readAgentDetail', 'readAgentChainReport', 'readAgentPromptPreview'] as const) {
        const errors = await Promise.all([
          pair.memory[method](UNKNOWN_IDENTITY).catch((error: unknown) => error),
          pair.http[method](UNKNOWN_IDENTITY).catch((error: unknown) => error),
          pair.rpc[method](UNKNOWN_IDENTITY).catch((error: unknown) => error),
        ])
        for (const error of errors) {
          expect(error, method).toBeInstanceOf(ControlClientError)
          expect((error as ControlClientError).status, method).toBe(404)
          expect((error as ControlClientError).code, method).toBe('not-found')
          expect((error as Error).message, method).toBe('unknown agent resource: missing-provider/user/alpha')
        }
      }
    })

    it('rejects pre-aborted identity reads with AbortError across all three methods and adapters', async () => {
      const pair = adapters()
      const controller = new AbortController()
      controller.abort()
      for (const method of ['readAgentDetail', 'readAgentChainReport', 'readAgentPromptPreview'] as const) {
        const errors = await Promise.all([
          pair.memory[method](IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
          pair.http[method](IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
          pair.rpc[method](IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
        ])
        for (const error of errors) expect(isAbortError(error), method).toBe(true)
      }
    })

    it('keeps chain exhaustion as data across every adapter', async () => {
      const pair = adapters()
      for (const client of [pair.memory, pair.http, pair.rpc]) {
        const report = await client.readAgentChainReport(IDENTITY)
        expect(report.exhausted).toBe(true)
      }
    })

    it('calls strict RPC methods for identity reads while legacy compatibility members keep old methods', async () => {
      const pair = adapters()
      await pair.rpc.readAgentDetail(IDENTITY)
      await pair.rpc.readAgentChainReport(IDENTITY)
      await pair.rpc.readAgentPromptPreview(IDENTITY)
      expect(pair.rpcCalls).toEqual(['agentDetail', 'agentChainReport', 'agentPromptPreview'])
      pair.rpcCalls.length = 0
      await pair.rpc.chainReport('alpha')
      await pair.rpc.promptPreview('alpha')
      expect(pair.rpcCalls).toEqual(['chain', 'promptPreview'])
    })

    it('reports a missing preview face as 503 unavailable through every adapter, after pre-abort', async () => {
      const pair = adaptersWithoutPreview()
      const errors = await Promise.all([
        pair.memory.readAgentPromptPreview(IDENTITY).catch((error: unknown) => error),
        pair.http.readAgentPromptPreview(IDENTITY).catch((error: unknown) => error),
        pair.rpc.readAgentPromptPreview(IDENTITY).catch((error: unknown) => error),
      ])
      for (const error of errors) {
        expect(error).toBeInstanceOf(ControlClientError)
        expect((error as ControlClientError).status).toBe(503)
        expect((error as ControlClientError).code).toBe('unavailable')
      }

      const controller = new AbortController()
      controller.abort()
      const aborted = await Promise.all([
        pair.memory.readAgentPromptPreview(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
        pair.http.readAgentPromptPreview(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
        pair.rpc.readAgentPromptPreview(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error),
      ])
      for (const error of aborted) expect(isAbortError(error)).toBe(true)

      const unknown = await Promise.all([
        pair.memory.readAgentPromptPreview(UNKNOWN_IDENTITY).catch((error: unknown) => error),
        pair.http.readAgentPromptPreview(UNKNOWN_IDENTITY).catch((error: unknown) => error),
        pair.rpc.readAgentPromptPreview(UNKNOWN_IDENTITY).catch((error: unknown) => error),
      ])
      for (const error of unknown) {
        expect(error).toBeInstanceOf(ControlClientError)
        expect((error as ControlClientError).status).toBe(503)
        expect((error as ControlClientError).code).toBe('unavailable')
      }
    })

    it('memory preview checks identity minimally, keeps 503 before 404 and forwards the triple to the stub', async () => {
      const core = createCore()
      const assertSpy = vi.spyOn(core, 'assertAgentIdentity')
      const detailSpy = vi.spyOn(core, 'agentDetail')
      const seen: { readonly agentName: string; readonly identity?: { readonly providerId: string; readonly origin: string } }[] = []
      const memory = createMemoryControlClient(core, {
        cwd: PROJECT,
        preview: async (agentName, _options, identity) => {
          seen.push({ agentName, ...(identity === undefined ? {} : { identity }) })
          return previewViewOf(PREVIEW_RESPONSE, agentName)
        },
      })

      await memory.readAgentPromptPreview(IDENTITY)
      expect(seen).toEqual([{ agentName: 'alpha', identity: { providerId: 'project-dsh', origin: 'user' } }])
      expect(assertSpy).toHaveBeenCalledWith('project-dsh', 'user', 'alpha', { cwd: PROJECT })
      expect(detailSpy).not.toHaveBeenCalled()

      seen.length = 0
      assertSpy.mockClear()
      const unknown = await memory.readAgentPromptPreview(UNKNOWN_IDENTITY).catch((error: unknown) => error)
      expect(unknown).toBeInstanceOf(ControlClientError)
      expect((unknown as ControlClientError).status).toBe(404)
      expect(seen).toEqual([])
      expect(assertSpy).toHaveBeenCalledTimes(1)
      expect(detailSpy).not.toHaveBeenCalled()

      const controller = new AbortController()
      controller.abort()
      assertSpy.mockClear()
      const aborted = await memory.readAgentPromptPreview(IDENTITY, { signal: controller.signal }).catch((error: unknown) => error)
      expect(isAbortError(aborted)).toBe(true)
      expect(seen).toEqual([])
      expect(assertSpy).not.toHaveBeenCalled()

      const noPreviewCore = createCore()
      const noPreviewAssert = vi.spyOn(noPreviewCore, 'assertAgentIdentity')
      const noPreview = createMemoryControlClient(noPreviewCore, { cwd: PROJECT })
      const unavailable = await noPreview.readAgentPromptPreview(UNKNOWN_IDENTITY).catch((error: unknown) => error)
      expect(unavailable).toBeInstanceOf(ControlClientError)
      expect((unavailable as ControlClientError).status).toBe(503)
      expect((unavailable as ControlClientError).code).toBe('unavailable')
      expect(noPreviewAssert).not.toHaveBeenCalled()
    })
  })
})

describe('frontend cache clear and registry writes on the new backend (#257)', () => {
  it('HTTP invalidate clears the cache with DELETE /cache?cwd=… and omits cwd for user-global', async () => {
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
    expect(requests[0]?.url.searchParams.get('cwd')).toBe(PROJECT)
    expect(requests[0]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)

    const userGlobal = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording })
    await userGlobal.invalidate()
    expect(requests).toHaveLength(2)
    expect(requests[1]?.method).toBe('DELETE')
    expect(requests[1]?.url.pathname).toBe('/agent-atelier/cache')
    expect(requests[1]?.url.search).toBe('')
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
