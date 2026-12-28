/**
 * Registry relation projection port (ticket #196): the memory and HTTP
 * adapters must answer the same `RegistryView` for one query, and the HTTP
 * adapter must use the strict GET query string without mutation headers.
 */
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CLIENT_MARKER_HEADER, isAbortError } from '../src/control/client-contract/client-errors.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { ControlClientError, createMemoryControlClient } from '../src/control/index.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { RegistryViewQuery } from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/view-proj'
const HOME = '/view-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')

const REGISTRY = [
  'models:',
  '  chat: { provider: acme, model: gpt-5 }',
  '  slow: { provider: acme, model: gpt-4o-mini }',
  'aliases:',
  '  smart: [chat, slow]',
].join('\n')

function createCore(): InMemoryControlCore {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [join(AGENTS, 'registry.yaml')]: REGISTRY,
      [join(AGENTS, 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\nmodelOrder: [smart]\n---\nAlpha body\n',
    },
  })
}

function bridge(core: InMemoryControlCore): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const result = await dispatchControlRequest({
      control: core,
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      bodyText: typeof init?.body === 'string' ? init.body : null,
      signal: init?.signal ?? undefined,
      scanId: 1,
    })
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: { 'content-type': 'application/json' },
    })
  }
}

function adapters() {
  const memoryCore = createCore()
  const httpCore = createCore()
  return {
    memoryCore,
    httpCore,
    memory: createMemoryControlClient(memoryCore, { cwd: PROJECT }),
    http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: bridge(httpCore), cwd: PROJECT }),
  }
}

const QUERY: RegistryViewQuery = {
  space: 'merged',
  kind: 'alias',
  text: ' smart ',
  onlyIssues: false,
  sort: 'refs',
  direction: 'desc',
}

describe('registry-view port adapters', () => {
  it('returns the same projected view through memory and HTTP', async () => {
    const pair = adapters()
    const [memory, http] = await Promise.all([pair.memory.registryView(QUERY), pair.http.registryView(QUERY)])

    expect(http).toEqual(memory)
    expect(memory.query).toEqual({
      space: 'merged',
      kind: 'alias',
      text: 'smart',
      onlyIssues: false,
      sort: 'refs',
      direction: 'desc',
    })
    expect(memory.rows.map((row) => row.name)).toEqual(['smart'])
    expect(memory.counts.visible).toBe(1)
    expect(memory.healthObservation).toEqual({ state: 'unavailable' })
  })

  it('sends the strict query string and cwd on GET without mutation headers', async () => {
    const core = createCore()
    const requests: { url: URL; method: string | undefined; headers: Record<string, string> }[] = []
    const recording: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      requests.push({ url, method: init?.method, headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })

    await http.registryView(QUERY)
    const request = requests[0]
    expect(request?.method).toBe('GET')
    expect(request?.url.pathname).toBe('/agent-atelier/registry-view')
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
      cwd: PROJECT,
      space: 'merged',
      kind: 'alias',
      text: ' smart ',
      onlyIssues: 'false',
      sort: 'refs',
      direction: 'desc',
    })
    expect(request?.headers[CLIENT_MARKER_HEADER]).toBeUndefined()
    expect(request?.headers['content-type']).toBeUndefined()
  })

  it('omits absent optional query fields and uses a per-call cwd', async () => {
    const core = createCore()
    const requests: URL[] = []
    const recording: typeof fetch = async (input, init) => {
      requests.push(new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url))
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })

    await http.registryView({ space: 'user', kind: 'model' }, { cwd: '/other-proj' })
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      cwd: '/other-proj',
      space: 'user',
      kind: 'model',
    })
  })

  it('rejects pre-aborted calls with the same abort error through both adapters', async () => {
    const pair = adapters()
    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.registryView(QUERY, { signal: controller.signal }).catch((error: unknown) => error),
      pair.http.registryView(QUERY, { signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })

  it('maps a non-2xx registry-view response to the shared client error', async () => {
    const failing: typeof fetch = async () => new Response(
      JSON.stringify({ error: { code: 'internal', message: 'view failed' } }),
      { status: 500, headers: { 'content-type': 'application/json' } },
    )
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: failing, cwd: PROJECT })
    const error = await http.registryView(QUERY).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ControlClientError)
    expect(error).toMatchObject({ status: 500, code: 'internal', message: 'view failed' })
  })

  it('surfaces the host 400 invalid-request for a malformed query', async () => {
    const pair = adapters()
    const malformed = { ...QUERY, space: 'all' } as unknown as RegistryViewQuery
    const error = await pair.http.registryView(malformed).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ControlClientError)
    expect(error).toMatchObject({ status: 400, code: 'invalid-request' })
  })

  it('rejects a malformed 2xx registry-view body as an internal client error', async () => {
    const malformed: typeof fetch = async () => new Response(
      JSON.stringify({ cwd: PROJECT, query: {}, rows: [] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: malformed, cwd: PROJECT })
    const error = await http.registryView(QUERY).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ControlClientError)
    expect(error).toMatchObject({ status: 500, code: 'internal' })
  })

  it('rethrows a network failure without abort unchanged', async () => {
    const failure = new Error('offline')
    const http = createHttpControlClient({
      baseUrl: 'http://host/agent-atelier',
      fetchImpl: async () => { throw failure },
      cwd: PROJECT,
    })
    await expect(http.registryView(QUERY)).rejects.toBe(failure)
  })

  it('forwards the abort signal and rejects an in-flight HTTP call as AbortError', async () => {
    let seen: AbortSignal | undefined
    let markStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const hanging: typeof fetch = (_input, init) => new Promise((_resolve, reject) => {
      seen = init?.signal ?? undefined
      markStarted()
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: hanging, cwd: PROJECT })
    const controller = new AbortController()
    const request = http.registryView(QUERY, { signal: controller.signal })
    await started
    controller.abort()
    const error = await request.catch((reason: unknown) => reason)

    expect(seen).toBe(controller.signal)
    expect(isAbortError(error)).toBe(true)
  })
})
