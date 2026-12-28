import { describe, expect, it, vi } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  ControlClientError,
  createControlHandler,
  createMemoryControlClient,
  isAbortError,
  isGroupAvailabilityCapable,
} from '../src/control/index.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type {
  AgentAtelierRpcNamespace,
  GroupAvailabilityPort,
  RpcControlResult,
} from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/avail-proj'
const HOME = '/avail-home'
const REGISTRY_TEXT = [
  'models:',
  '  alpha:',
  '    provider: p',
  '    model: m1',
  '    modelGroup: g',
  '  beta:',
  '    provider: p',
  '    model: m2',
  '    modelGroup: g',
  '    available: false',
  '  gamma:',
  '    provider: p',
  '    model: m3',
  '    modelGroup: g',
  '  solo:',
  '    provider: p',
  '    model: m4',
].join('\n') + '\n'
const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, registryText: REGISTRY_TEXT })
const REGISTRY = fixture.registryPath

type AdapterName = 'memory' | 'http' | 'rpc'
const ADAPTERS: readonly AdapterName[] = ['memory', 'http', 'rpc']

interface HttpCall {
  readonly method: string
  readonly pathname: string
  readonly body: Record<string, unknown>
  readonly headers: Record<string, string>
}

function bridge(core: InMemoryControlCore, calls: HttpCall[]): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    const bodyText = typeof init?.body === 'string' ? init.body : null
    calls.push({
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      body: bodyText === null ? {} : JSON.parse(bodyText) as Record<string, unknown>,
      headers,
    })
    const result = await dispatchControlRequest({
      control: core,
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
      headers,
      bodyText,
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
  const namespace = {
    applyGroupAvailability: (request: Parameters<AgentAtelierRpcNamespace['applyGroupAvailability']>[0], cwd?: string | null, signal?: AbortSignal) =>
      wrap(() => service.applyGroupAvailability(request, cwd, signal)),
  } as unknown as AgentAtelierRpcNamespace
  return { 'agent-atelier': namespace }
}

function clientFor(adapter: AdapterName, core: InMemoryControlCore, calls: HttpCall[] = []): GroupAvailabilityPort {
  switch (adapter) {
    case 'memory':
      return createMemoryControlClient(core)
    case 'http':
      return createHttpControlClient({ baseUrl: 'http://atelier.test/agent-atelier', cwd: PROJECT, fetchImpl: bridge(core, calls) })
    case 'rpc':
      return createRpcControlClient({ remote: rpcRemoteOf(core), cwd: PROJECT })
  }
}

describe('GroupAvailabilityPort: three adapters, one contract (#269)', () => {
  it('structural guard accepts only a callable applyGroupAvailability member', () => {
    expect(isGroupAvailabilityCapable(undefined)).toBe(false)
    expect(isGroupAvailabilityCapable({})).toBe(false)
    expect(isGroupAvailabilityCapable({ applyGroupAvailability: 'nope' })).toBe(false)
    const core = fixture.createCore()
    for (const adapter of ADAPTERS) {
      expect(isGroupAvailabilityCapable(clientFor(adapter, core))).toBe(true)
    }
  })

  for (const adapter of ADAPTERS) {
    it(`${adapter}: opens the group, then reports an idempotent unchanged result`, async () => {
      const core = fixture.createCore()
      const calls: HttpCall[] = []
      const client = clientFor(adapter, core, calls)
      const report = await client.applyGroupAvailability({ group: 'g', action: 'open' }, { cwd: PROJECT })
      expect(report).toMatchObject({ group: 'g', action: 'open', skipped: [], digests: [] })
      expect(report.unchanged).toBeUndefined()
      expect(report.results).toHaveLength(1)
      expect(report.results[0]).toMatchObject({ ok: true, file: REGISTRY })
      expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT.replace('    available: false\n', '    available: true\n'))

      const again = await client.applyGroupAvailability({ group: 'g', action: 'open' }, { cwd: PROJECT })
      expect(again).toMatchObject({ group: 'g', action: 'open', results: [], skipped: [], digests: [], unchanged: true })

      if (adapter === 'http') {
        expect(calls).toHaveLength(2)
        for (const call of calls) {
          expect(call.method).toBe('PATCH')
          expect(call.pathname).toBe('/agent-atelier/model-groups/availability')
          expect(call.headers[CLIENT_MARKER_HEADER.toLowerCase()]).toBe(CLIENT_MARKER_VALUE)
          expect(call.headers['content-type']).toBe('application/json')
          expect(Object.keys(call.body).sort()).toEqual(['action', 'cwd', 'group'])
        }
        expect(calls[0]?.body).toEqual({ group: 'g', action: 'open', cwd: PROJECT })
      }
    })

    it(`${adapter}: maps a plan rejection onto ControlClientError(400 edit-rejected) with rejections`, async () => {
      const core = fixture.createCore()
      const client = clientFor(adapter, core)
      const error = await client.applyGroupAvailability({ group: 'ghost', action: 'close' }, { cwd: PROJECT })
        .then(() => undefined, (caught: unknown) => caught)
      expect(error).toBeInstanceOf(ControlClientError)
      if (!(error instanceof ControlClientError)) return
      expect(error.status).toBe(400)
      expect(error.code).toBe('edit-rejected')
      expect(error.rejections?.[0]).toMatchObject({ code: 'not-found', editIndex: 0 })
      expect(error.report).toBeUndefined()
    })

    it(`${adapter}: maps a write-stage failure report onto ControlClientError with the report`, async () => {
      const core = fixture.createCore()
      vi.spyOn(core.fileSystem, 'renameFile').mockRejectedValue(new Error('disk full'))
      const client = clientFor(adapter, core)
      const error = await client.applyGroupAvailability({ group: 'g', action: 'open' }, { cwd: PROJECT })
        .then(() => undefined, (caught: unknown) => caught)
      expect(error).toBeInstanceOf(ControlClientError)
      if (!(error instanceof ControlClientError)) return
      expect(error.status).toBe(500)
      expect(error.code).toBe('internal')
      const report = error.report as { group?: string; results?: readonly { ok: boolean }[] } | undefined
      expect(report?.group).toBe('g')
      expect(report?.results?.some((row) => !row.ok)).toBe(true)
      expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
    })

    it(`${adapter}: rejects a pre-aborted call with AbortError and refuses unknown envelope fields`, async () => {
      const core = fixture.createCore()
      const client = clientFor(adapter, core)
      const controller = new AbortController()
      controller.abort()
      const aborted = await client.applyGroupAvailability({ group: 'g', action: 'open' }, { cwd: PROJECT, signal: controller.signal })
        .then(() => undefined, (caught: unknown) => caught)
      expect(isAbortError(aborted)).toBe(true)
      const invalid = await client.applyGroupAvailability(
        { group: 'g', action: 'open', base: 'x' } as unknown as Parameters<GroupAvailabilityPort['applyGroupAvailability']>[0],
        { cwd: PROJECT },
      ).then(() => undefined, (caught: unknown) => caught)
      expect(invalid).toBeInstanceOf(ControlClientError)
      if (!(invalid instanceof ControlClientError)) return
      expect(invalid.status).toBe(400)
      expect(invalid.code).toBe('invalid-request')
    })
  }
})
