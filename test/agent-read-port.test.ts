/**
 * Agent-collection read port (#268): memory, HTTP and RPC adapters answer the
 * same `GET /agent-atelier/agents` payload; the HTTP adapter uses a read-only
 * GET with the soft cwd query and no mutation headers.
 */
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CLIENT_MARKER_HEADER, isAbortError } from '../src/control/client-contract/client-errors.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createControlHandler, createMemoryControlClient } from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { AgentAtelierRpcRemote } from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/agents-proj'
const HOME = '/agents-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')

function createCore(): InMemoryControlCore {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [join(AGENTS, 'registry.yaml')]: 'models:\n  fast: { provider: acme, model: chat }\n',
      [join(AGENTS, 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\nmodelOrder: [missing-alias]\n---\nAlpha body\n',
      [join(AGENTS, 'beta', 'beta.agent.md')]: '---\nname: Beta\n---\nBeta body\n',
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

function rpcRemoteOf(core: InMemoryControlCore): AgentAtelierRpcRemote {
  const service = createHostEndpoint(createControlHandler({ core })).service
  return {
    'agent-atelier': {
      listAgents: async (cwd: string | null | undefined, signal?: AbortSignal) => ({ ok: true, value: await service.listAgents(cwd, signal) }),
    },
  } as unknown as AgentAtelierRpcRemote
}

function adapters() {
  const memoryCore = createCore()
  const httpCore = createCore()
  const rpcCore = createCore()
  return {
    memoryCore,
    httpCore,
    rpcCore,
    memory: createMemoryControlClient(memoryCore, { cwd: PROJECT }),
    http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: bridge(httpCore), cwd: PROJECT }),
    rpc: createRpcControlClient({ remote: rpcRemoteOf(rpcCore), cwd: PROJECT }),
  }
}

describe('agent-read port adapters (#268)', () => {
  it('returns the same agent collection through memory, HTTP and RPC', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.listAgents(),
      pair.http.listAgents(),
      pair.rpc.listAgents(),
    ])

    expect(http).toEqual(memory)
    expect(rpc).toEqual(memory)
    expect(memory.cwd).toBe(PROJECT)
    expect(memory.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect(memory.agents.map((agent) => agent.agentName).sort()).toEqual(['alpha', 'beta'])
    for (const agent of memory.agents) {
      expect('body' in agent).toBe(false)
      expect(typeof agent.entryETag).toBe('string')
      expect(Array.isArray(agent.chunks)).toBe(true)
      expect(agent.diagnostics).toEqual({ errors: expect.any(Number), hints: expect.any(Number) })
    }
    expect(memory.agents.find((agent) => agent.agentName === 'alpha')?.diagnostics).toEqual({ errors: 1, hints: 0 })
    expect(memory.agents.find((agent) => agent.agentName === 'beta')?.diagnostics).toEqual({ errors: 0, hints: 1 })
  })

  it('sends GET /agents with the cwd query and no mutation headers', async () => {
    const core = createCore()
    const requests: { url: URL; method: string | undefined; headers: Record<string, string> }[] = []
    const recording: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      requests.push({ url, method: init?.method, headers: Object.fromEntries(new Headers(init?.headers).entries()) })
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })

    await http.listAgents()
    const request = requests[0]
    expect(request?.method).toBe('GET')
    expect(request?.url.pathname).toBe('/agent-atelier/agents')
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({ cwd: PROJECT })
    expect(request?.headers[CLIENT_MARKER_HEADER]).toBeUndefined()
    expect(request?.headers['content-type']).toBeUndefined()
  })

  it('uses a per-call cwd on the HTTP query and rejects pre-aborted calls through every adapter', async () => {
    const core = createCore()
    const requests: URL[] = []
    const recording: typeof fetch = async (input, init) => {
      requests.push(new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url))
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })
    await http.listAgents({ cwd: '/other-proj' })
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({ cwd: '/other-proj' })

    const pair = adapters()
    const soft = await Promise.all([
      pair.memory.listAgents({ cwd: '' }),
      pair.http.listAgents({ cwd: '' }),
      pair.rpc.listAgents({ cwd: '' }),
    ])
    expect(soft[1]).toEqual(soft[0])
    expect(soft[2]).toEqual(soft[0])
    expect(soft[0].scope.cwd).toBeNull()

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.listAgents({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.listAgents({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.listAgents({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })
})
