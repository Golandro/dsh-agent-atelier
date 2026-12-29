/**
 * Real-Gateway acceptance for strict result codecs (#213): mount the real host
 * Gateway and the real Client Remote contribution over an in-memory carrier,
 * then prove valid results survive and malformed business results fail at the
 * host `encode` boundary before crossing the wire.
 */
import { Context } from '@deepseek-ai/cordis'
import TypertGatewayService from '@deepseek-ai/dsh-api-gateway'
import { apply as applyClientGateway, inject as clientGatewayInject } from '@deepseek-ai/dsh-api-gateway/client'
import { describe, expect, it } from 'vitest'

import { createControlHandler } from '../src/control/index.ts'
import {
  AGENT_ENDPOINT_SERVICE,
  createHostEndpoint,
} from '../src/dsh/host/endpoint.ts'
import { mountEndpointRemote } from '../src/dsh/client/endpoint-remote.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { ConnectionRpcHandler } from '@deepseek-ai/dsh-client-connection'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { ControlHandler } from '../src/control/index.ts'

const REGISTRY_TEXT = [
  'models:',
  '  chat:',
  '    provider: openai',
  '    model: gpt-5',
  '    sysPrompt: Hello prompt',
  '    modelGroup: g',
  '  second:',
  '    provider: openai',
  '    model: gpt-4',
  '    modelGroup: g',
].join('\n')

const fixture = createControlFixture({
  projectRoot: '/codec-proj',
  dshHome: '/codec-home',
  registryText: REGISTRY_TEXT,
})
const PROJECT = fixture.projectRoot

interface RemoteFailure {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly details?: unknown
  }
}

type RemoteCall = (...args: unknown[]) => Promise<unknown>

interface GatewayBench {
  readonly hostCtx: Context
  readonly clientCtx: Context
  readonly peer: PeerScope
  namespace(): Record<string, RemoteCall>
  dispose(): Promise<void>
}

async function createGatewayBench(handler: ControlHandler): Promise<GatewayBench> {
  const endpoint = createHostEndpoint(handler)
  const descriptors = new Map(endpoint.contribution.invocations.map(
    descriptor => [`${descriptor.namespace}/${descriptor.method}`, descriptor],
  ))
  const hostCtx = new Context()
  let hostRpcHandler: ConnectionRpcHandler | undefined

  hostCtx.provide('typert', {
    local: {
      get: (key: string) => descriptors.get(key),
      hasSeen: (key: string) => descriptors.has(key),
    },
    lookups: {
      definitions: () => [],
      get: () => undefined,
    },
    contexts: {
      getHost: () => undefined,
      getClient: () => undefined,
    },
  })
  hostCtx.provide('remoteAccess', { decide: () => ({ kind: 'allow' }) })
  hostCtx.provide('connection', {
    rpc: {
      intercept: (_channel: string, _matches: unknown, handler: ConnectionRpcHandler) => {
        hostRpcHandler = handler
        return async () => {}
      },
    },
  })
  hostCtx.provide(AGENT_ENDPOINT_SERVICE, endpoint.service)
  await hostCtx.plugin(TypertGatewayService)

  const peer = {
    id: 'codec-test-owner',
    ctx: hostCtx,
    principal: { kind: 'owner' },
    signal: new AbortController().signal,
    interactions: 'none',
    dispose: async () => {},
  } as unknown as PeerScope

  const clientCtx = new Context()
  clientCtx.provide('typert', {
    remotes: {
      list: () => [],
      register: () => async () => {},
    },
    contexts: {
      getClient: () => undefined,
    },
  })
  clientCtx.provide('connection', {
    interactions: 'none',
    openWebSocket: () => {
      throw new Error('codec fixture does not open a WebSocket')
    },
    isLoopback: true,
    generation: { getSnapshot: () => undefined, subscribe: () => () => {} },
    state: { getSnapshot: () => undefined, subscribe: () => () => {} },
    reconnect: () => {},
    rpc: {
      call: async (channel: string, endpointKey: string, payload: unknown, signal: AbortSignal) => {
        if (channel !== '/api') throw new Error(`unexpected RPC channel ${channel}`)
        if (hostRpcHandler === undefined) throw new Error('host Gateway did not intercept /api')
        return await hostRpcHandler(endpointKey, payload, signal, peer)
      },
      open: async function* () {
        throw new Error('codec fixture does not open a stream')
      },
    },
    start: () => ({ stop: () => {} }),
  })
  await clientCtx.plugin({ inject: clientGatewayInject, apply: applyClientGateway })
  const mount = await mountEndpointRemote(clientCtx.get('remote'))
  if (mount === undefined) throw new Error('client Gateway did not mount the contribution')

  const namespace = (): Record<string, RemoteCall> => {
    const remote = clientCtx.get('remote') as Record<string, unknown>
    const candidate = remote['agent-atelier']
    if (typeof candidate !== 'object' || candidate === null) {
      throw new Error('client Gateway is missing the agent-atelier namespace')
    }
    return candidate as Record<string, RemoteCall>
  }

  return {
    hostCtx,
    clientCtx,
    peer,
    namespace,
    dispose: async () => {
      await mount.dispose()
      await clientCtx.fiber.dispose()
      await hostCtx.fiber.dispose()
    },
  }
}

function malformedHandler(): ControlHandler {
  const base = createControlHandler({ core: fixture.createCore() })
  return {
    ...base,
    async state() {
      return { value: { cwd: null }, etag: 'b3s:bad' }
    },
    async registryView() {
      return { value: 7, etag: 'b3s:bad' }
    },
    async promptLineage() {
      return { value: { cwd: null, scope: {}, layers: 'no', models: [] }, etag: 'b3s:bad' }
    },
    async agentDetail() {
      return {
        cwd: null,
        scope: {},
        entryETag: 'b3s:entry',
        chunks: [],
        framing: { kind: 'plain' },
        blocks: [],
        diagnostics: { errors: 0, hints: 1.5 },
      }
    },
    async agentChainReport() {
      return { cwd: null, report: {}, exhausted: 'no', healthObservation: {} } as never
    },
    async agentPromptPreview() {
      return { cwd: null, scanId: 'no' } as never
    },
    async modelDetail() {
      return {
        value: {
          cwd: null,
          scope: {},
          modelName: 'chat',
          provider: 'openai',
          model: 'gpt-5',
          available: true,
          source: 'project-dsh',
          path: '/project/.dsh/agents/registry.yaml',
          entryETag: 'b3s:entry',
          chunks: [],
        },
        etag: '',
      }
    },
    async listAgents() {
      return {
        cwd: null,
        scope: {},
        agents: [{ diagnostics: { errors: -1, hints: 0 } }],
      }
    },
    async modelChunk() {
      return { slot: 0, etag: '', text: 'no' }
    },
    async agentChunks() {
      return [{ slot: 0, etag: '', text: 'no' }]
    },
    async modelChunks() {
      return { slot: 0, etag: 'b3s:bad', text: 'no' }
    },
    async commit() {
      return { kind: 'report', cwd: null, report: { results: [] } }
    },
    async applyAgentWrite() {
      return { kind: 'report', cwd: null, report: { results: [] }, resource: {} }
    },
    async applyModelWrite() {
      return {
        kind: 'report',
        cwd: null,
        report: { results: [], digests: [] },
        resource: {
          modelName: 'chat',
          provider: 'openai',
          model: 'gpt-5',
          available: true,
          source: 'project-dsh',
          path: '/project/.dsh/agents/registry.yaml',
          entryETag: null,
          chunks: [],
          cwd: null,
        },
      }
    },
    async planAgentWrite() {
      return { cwd: null, plan: { entries: [], rejections: [] } }
    },
    async planGroupSelection() {
      return {
        cwd: null,
        plan: {
          base: '',
          rejections: [],
          effectiveMembers: [],
          unchanged: false,
          group: 'g',
          layer: 'project-dsh',
          operation: 'selectAll',
        },
      }
    },
  } as unknown as ControlHandler
}

async function failureOf(pending: Promise<unknown>): Promise<RemoteFailure> {
  const result = await pending as { readonly ok?: unknown; readonly error?: unknown }
  expect(result.ok).toBe(false)
  const failure = result as RemoteFailure
  expect(failure.error.code).toBe('gateway/internal')
  return failure
}

describe('strict result codec runtime validation (#213)', () => {
  it('round-trips valid unary results through the real Gateway host encode path', async () => {
    const bench = await createGatewayBench(createControlHandler({ core: fixture.createCore() }))
    try {
      const ns = bench.namespace()
      const snapshot = await ns.snapshot!(PROJECT) as { readonly ok: boolean; readonly value?: { readonly etag?: string; readonly value?: { readonly cwd?: string } } }
      expect(snapshot.ok).toBe(true)
      expect(snapshot.value?.etag).toMatch(/^b3s:/u)
      expect(snapshot.value?.value?.cwd).toBe(PROJECT)

      const registryView = await ns.registryView!('merged', 'model', undefined, undefined, undefined, undefined, PROJECT) as { readonly ok: boolean }
      expect(registryView.ok).toBe(true)
      const lineage = await ns.promptLineage!(PROJECT) as { readonly ok: boolean }
      expect(lineage.ok).toBe(true)
      const agents = await ns.listAgents!(PROJECT) as { readonly ok: boolean }
      expect(agents.ok).toBe(true)
      const detail = await ns.agentDetail!('project-dsh', 'user', 'alpha', PROJECT) as { readonly ok: boolean }
      expect(detail.ok).toBe(true)
      const agentChain = await ns.agentChainReport!('project-dsh', 'user', 'alpha', PROJECT) as { readonly ok: boolean }
      expect(agentChain.ok).toBe(true)
      const model = await ns.modelDetail!('chat', PROJECT) as {
        readonly ok: boolean
        readonly value?: { readonly etag?: string; readonly value?: { readonly modelName?: string } }
      }
      expect(model.ok).toBe(true)
      expect(model.value?.etag).toMatch(/^b3s:/u)
      expect(model.value?.value?.modelName).toBe('chat')
      const chunk = await ns.modelChunk!('chat', 0, PROJECT) as { readonly ok: boolean }
      expect(chunk.ok).toBe(true)
      const agentChunks = await ns.agentChunks!('project-dsh', 'user', 'alpha', PROJECT) as {
        readonly ok: boolean
        readonly value?: readonly unknown[]
      }
      expect(agentChunks.ok).toBe(true)
      expect(agentChunks.value).toEqual([{ slot: 0, text: 'Alpha body', etag: expect.any(String) }])
      const modelChunks = await ns.modelChunks!('chat', PROJECT) as { readonly ok: boolean; readonly value?: readonly unknown[] }
      expect(modelChunks.ok).toBe(true)
      expect(modelChunks.value).toEqual([{ slot: 0, text: 'Hello prompt', etag: expect.any(String) }])
      const plan = await ns.planAgentWrite!('project-dsh', 'user', 'alpha', [
        { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' },
      ], PROJECT) as { readonly ok: boolean }
      expect(plan.ok).toBe(true)
    } finally {
      await bench.dispose()
    }
  })

  it('rejects malformed unary results in the real Gateway host encode path', async () => {
    const bench = await createGatewayBench(malformedHandler())
    try {
      const ns = bench.namespace()
      const cases: readonly [string, Promise<unknown>, RegExp][] = [
        ['snapshot', ns.snapshot!(null), /snapshot\.value\.scope must be an object/u],
        ['registryView', ns.registryView!('merged', 'model', undefined, undefined, undefined, undefined, null), /registryView\.value must be an object/u],
        ['promptLineage', ns.promptLineage!(null), /promptLineage\.value\.layers must be an array/u],
        ['listAgents', ns.listAgents!(null), /listAgents\.agents\[0\]\.diagnostics\.errors must be a nonnegative integer/u],
        ['agentDetail', ns.agentDetail!('project-dsh', 'user', 'alpha', null), /agentDetail\.diagnostics\.hints must be a nonnegative integer/u],
        ['agentChainReport', ns.agentChainReport!('project-dsh', 'user', 'alpha', null), /chain\.exhausted must be a boolean/u],
        ['agentPromptPreview', ns.agentPromptPreview!('project-dsh', 'user', 'alpha', null), /promptPreview\.scanId must be a number/u],
        ['modelDetail', ns.modelDetail!('chat', null), /modelDetail\.etag must be a nonempty string/u],
        ['modelChunk', ns.modelChunk!('chat', 0, null), /chunk\.etag must be a nonempty string/u],
        ['agentChunks', ns.agentChunks!('project-dsh', 'user', 'alpha', null), /agentChunks\[0\]\.etag must be a nonempty string/u],
        ['modelChunks', ns.modelChunks!('chat', null), /modelChunks must be an array/u],
        ['commit', ns.commit!([], null), /commit\.report\.digests must be an array/u],
        ['applyAgentWrite', ns.applyAgentWrite!('project-dsh', 'user', 'alpha', [], undefined, null), /applyAgentWrite\.report\.digests must be an array/u],
        ['applyModelWrite', ns.applyModelWrite!('chat', [{ kind: 'setAvailable', modelName: 'chat', available: false }], undefined, null), /applyModelWrite\.resource\.cwd must be absent from a thin resource representation/u],
        ['planAgentWrite', ns.planAgentWrite!('project-dsh', 'user', 'alpha', [], null), /planAgentWrite\.plan\.base must be a nonempty string/u],
        ['planGroupSelection', ns.planGroupSelection!({ group: 'g', layer: 'project-dsh', operation: 'selectAll' }, null), /planGroupSelection\.plan\.base must be a nonempty string/u],
      ]
      for (const [method, pending, message] of cases) {
        const failure = await failureOf(pending)
        expect(failure.error.message, method).toMatch(message)
      }
    } finally {
      await bench.dispose()
    }
  })

  it('validates group-selection stream frames through the real Gateway stream path', async () => {
    const valid = await createGatewayBench(createControlHandler({ core: fixture.createCore() }))
    try {
      const stream = await valid.hostCtx.typertGateway.stream({
        peer: valid.peer,
        namespace: 'agent-atelier',
        method: 'applyGroupSelection',
        args: {
          request: { group: 'g', layer: 'project-dsh', operation: 'clear' },
          cwd: PROJECT,
        },
      })
      const frames: unknown[] = []
      for await (const frame of stream) frames.push(frame)
      expect(frames.map(frame => (frame as { readonly kind?: string }).kind)).toEqual(['accepted', 'committed', 'state'])
    } finally {
      await valid.dispose()
    }

    const base = createControlHandler({ core: fixture.createCore() })
    const malformed = {
      ...base,
      async *streamGroupSelection() {
        yield {
          kind: 'accepted',
          cwd: null,
          group: 'g',
          layer: 'project-dsh',
          operation: 'bogus',
        }
      },
    } as unknown as ControlHandler
    const broken = await createGatewayBench(malformed)
    try {
      const stream = await broken.hostCtx.typertGateway.stream({
        peer: broken.peer,
        namespace: 'agent-atelier',
        method: 'applyGroupSelection',
        args: {
          request: { group: 'g', layer: 'project-dsh', operation: 'clear' },
          cwd: PROJECT,
        },
      })
      await expect((async () => {
        for await (const frame of stream) void frame
      })()).rejects.toMatchObject({
        code: 'agent-atelier/internal',
        message: expect.stringContaining('applyGroupSelection frame.operation'),
      })
    } finally {
      await broken.dispose()
    }
  })
})
