/**
 * Ticket 07 acceptance, in process: the real tool registry and executor with
 * this bundle's summon row. The prompt side is covered by the sibling test.
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'

import { createAssemblyService } from '../src/assembly/index.ts'
import { applySummon } from '../src/dsh/host/summon.ts'
import { mintScope, ownContext } from './support/host.ts'

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Scope } from '@deepseek-ai/dsh-scope'
import type { ComposedAgentSession } from '../src/contract/index.ts'

const ROUTE = { provider: 'deepseek', model: 'deepseek-chat' }
const SIGNAL = new AbortController().signal

interface Mounted {
  readonly ctx: Context
  readonly agent: Agent
  readonly row: { dispose(): Promise<void> }
  readonly starts: unknown[]
  readonly composeError?: Error
}

function composed(persona = 'You review code.'): ComposedAgentSession {
  const agent = {
    agentName: 'atlas',
    name: 'Atlas',
    description: 'code reviewer',
    body: persona,
    modelOrder: ['smart'],
    source: 'project-dsh' as const,
    origin: 'user' as const,
    providerId: 'test',
    extra: {},
    path: '/fixtures/atlas/atlas.agent.md',
  }
  return {
    ok: true,
    agent,
    parameters: {
      route: ROUTE,
      reasoningEffort: 'high',
      persona,
      toolFilter: [],
      flavor: 'spawn',
      effortSource: 'agent',
    },
    report: { selectedBy: 'raw', candidates: [] } as unknown as ComposedAgentSession['report'],
  }
}

function nativeTool(name: string): ReturnType<typeof defineTool> {
  return defineTool({
    name,
    description: 'native delegation entry used by the fixture',
    parameters: { prompt: { type: 'string' } },
    output: {
      schema: { type: 'object', properties: {}, additionalProperties: false },
      render: () => [{ type: 'text', text: 'native' }],
    },
    async execute() {
      return {}
    },
  })
}

async function mount(options: {
  readonly keepNative?: boolean | undefined
  readonly composeError?: Error | undefined
  readonly external?: boolean | undefined
} = {}): Promise<Mounted> {
  const ctx = ownContext(new Context())
  // 0.3.0's service graph is deeper than rc.1's: SystemPrompt now injects
  // `sessionProjections`, which injects `sessionData`, and `ToolRuntime` injects
  // `systemPrompt`; a hand-built prefix suspends silently instead of failing.
  // The testkit mounts that exact prerequisite chain (and the native root that
  // replaced the deleted `dsh-tool-executor-native`).
  await mountAgentLoopTestDependencies(ctx)
  ctx.tools.register(nativeTool('subagent'))
  ctx.tools.register(nativeTool('subagent_fork'))

  // 0.3.0's testkit already mounts the REAL AgentRegistry, so the fixture Agent
  // must be published through it instead of being a hand-written `agents` stub
  // (providing over the real service throws "already registered").
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(SessionId('root'), { provider: ROUTE.provider, model: ROUTE.model })
  const scope: Scope = await mintScope(ctx, agent as unknown as object, ['tools', 'systemPrompt'])
  ;(agent as unknown as { ctx: Context }).ctx = scope.ctx

  const starts: unknown[] = []
  ctx.provide('subagents', {
    getProvider: () => ({
      name: 'spawn',
      capabilities: { agentOptions: true, depthLimit: true },
      // 0.3.0 declares the local/continuable backend explicitly; the old
      // method-presence probe (`prepareContinuable`) no longer exists.
      ...options.external === true ? {} : { continuable: true as const },
    }),
    resolveMaxDepth: () => undefined,
    startActivation: async (spec: { childId?: string }) => {
      starts.push(spec)
      const childId = spec.childId ?? 'external-child'
      return { childId, result: Promise.resolve(undefined), dispose: async () => {} }
    },
  })
  ctx.provide('agentControl', {
    composeSession: async () => {
      if (options.composeError !== undefined) throw options.composeError
      return composed()
    },
  })
  ctx.provide('agentAssembly', createAssemblyService())
  ctx.provide('workingDirectory', { ensure: async () => '/workspace' })

  const row = ctx.plugin({ apply: (inner: Context) => applySummon(inner, { keepNativeSubagentTools: options.keepNative === true }) })
  await row.await()
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { ctx, agent, row, starts, ...options.composeError === undefined ? {} : { composeError: options.composeError } }
}

function surface(ctx: Context, agent: Agent): string[] {
  return ctx.tools.getAll(agent).map((definition) => definition.name)
}

async function call(ctx: Context, agent: Agent, argumentsValue: unknown) {
  return executeModelToolFixture(ctx, {
    callId: ToolCallId('call-1'),
    name: 'summon_agent',
    arguments: argumentsValue,
    signal: SIGNAL,
    agent,
  })
}

describe('real tool registry + summon row', () => {
  it('hides the native entries from the Agent surface but not from the global view', async () => {
    const { ctx, agent } = await mount()
    expect(surface(ctx, agent)).toEqual(['summon_agent'])
    expect(ctx.tools.getAll().map((definition) => definition.name)).toEqual(['subagent', 'subagent_fork', 'summon_agent'])
  })

  it('lifts the mask when the row unloads, and keeps it off after a keepNative remount', async () => {
    const { ctx, agent, row } = await mount()
    await row.dispose()
    await Promise.resolve()
    expect(surface(ctx, agent)).toEqual(['subagent', 'subagent_fork'])

    const again = ctx.plugin({ apply: (inner: Context) => applySummon(inner, { keepNativeSubagentTools: true }) })
    await again.await()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(surface(ctx, agent)).toEqual(['subagent', 'subagent_fork', 'summon_agent'])
  })

  it('honours keepNativeSubagentTools on a fresh mount', async () => {
    const { ctx, agent } = await mount({ keepNative: true })
    expect(surface(ctx, agent)).toEqual(['subagent', 'subagent_fork', 'summon_agent'])
  })

  it('starts the child with the composed route, label and prompt', async () => {
    const { ctx, agent, starts } = await mount()
    const result = await call(ctx, agent, { agent: 'atlas', description: 'review', prompt: 'read it' })
    expect(result.isError).not.toBe(true)
    expect(starts).toHaveLength(1)
    // 0.3.0's activation spec is FLAT: prompt/agentOptions are siblings of
    // provider/label, not members of a nested `request` object.
    expect(starts[0]).toMatchObject({
      provider: 'spawn',
      label: 'review',
      prompt: [{ type: 'text', text: 'read it' }],
      agentOptions: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
    })
  })

  it('refuses an external (non-continuable) provider instead of delegating without the expert', async () => {
    // #132 §3.1 item 6. An external backend never creates a local child Agent,
    // so `agent/created` never fires and the persona/tool mask this bundle
    // promises are simply not applied. The old behaviour started the call
    // anyway and returned success; the refusal is the honest answer.
    const { ctx, agent, starts } = await mount({ external: true })
    const result = await call(ctx, agent, { agent: 'atlas', description: 'review', prompt: 'read it' })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toMatch(/cannot host an Agent Atelier expert/)
    expect(starts).toEqual([])
  })

  it('turns a chain-exhausted start into an isError result with no child', async () => {
    const { ctx, agent, starts } = await mount({ composeError: new Error('chain exhausted: smart -> fast') })
    const result = await call(ctx, agent, { agent: 'atlas', description: 'review', prompt: 'x' })
    expect(result.isError).toBe(true)
    expect(starts).toEqual([])
    const text = result.content.filter((block) => block.type === 'text').map((block) => block.text).join('')
    expect(text).toContain('chain exhausted: smart -> fast')
  })
})
