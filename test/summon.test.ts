import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

import { createAssemblyService } from '../src/assembly/index.ts'
import {
  isDefaultBridge,
  missingRequiredTools,
  planSummonStart,
  readSummonArguments,
  summonRestriction,
} from '../src/control/index.ts'
import { AGENT_SUMMON_HEALTH_SERVICE } from '../src/dsh/host/summon-health.ts'
import { DEFAULT_NATIVE_SUBAGENT_TOOLS, SUMMON_TOOL_NAME, applySummon } from '../src/dsh/host/summon.ts'

import type { ComposedAgentSession } from '../src/control/index.ts'
import type { AgentDefinition, PromptSection } from '../src/contract/index.ts'
import { TEST_DIGESTS } from './support/digests.ts'

const ROUTE = { provider: 'deepseek', model: 'deepseek-chat' }

function definition(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    agentName: 'atlas',
    name: 'Atlas',
    description: 'code reviewer',
    body: 'You review code.',
    digests: TEST_DIGESTS,
    modelOrder: ['smart'],
    source: 'project-dsh',
    origin: 'user',
    providerId: 'test',
    extra: {},
    path: '/fixtures/atlas/atlas.agent.md',
    ...overrides,
  }
}

function composed(overrides: Partial<ComposedAgentSession> = {}): ComposedAgentSession {
  const agent = overrides.agent ?? definition()
  return {
    ok: true,
    agent,
    model: overrides.model ?? {
      modelName: 'chat',
      provider: 'deepseek',
      model: 'deepseek-chat',
      sysPrompt: 'Provider {{provider}} runs {{model}}.',
      available: true,
      source: 'user-dsh',
    },
    parameters: overrides.parameters ?? {
      route: ROUTE,
      reasoningEffort: 'high',
      persona: agent.body,
      toolFilter: agent.requiredTools ?? [],
      flavor: 'spawn',
      effortSource: 'agent',
    },
    report: overrides.report ?? ({ selectedBy: 'alias', candidates: [] } as unknown as ComposedAgentSession['report']),
    ...overrides,
  }
}

function defaultComposed(): ComposedAgentSession {
  return composed({
    agent: definition({ agentName: 'default', name: '默认', body: '', modelOrder: ['dsh-default'], origin: 'built-in', source: 'bundled', providerId: 'bundled' }),
    parameters: {
      route: ROUTE,
      persona: '',
      toolFilter: [],
      flavor: 'spawn',
      effortSource: 'none',
    } as unknown as ComposedAgentSession['parameters'],
  })
}

describe('readSummonArguments', () => {
  it('accepts the documented shape and drops absent optionals', () => {
    expect(readSummonArguments({ agent: 'atlas', description: 'review this', prompt: 'do it' })).toEqual({
      agent: 'atlas',
      description: 'review this',
      prompt: 'do it',
    })
    expect(readSummonArguments({ agent: 'atlas', description: 'review', prompt: 'x', flavor: 'fork', cwd: 'src' })).toMatchObject({
      flavor: 'fork',
      cwd: 'src',
    })
  })

  it('rejects a missing required field, an unknown field, and a bad flavor', () => {
    expect(() => readSummonArguments({ agent: 'atlas', prompt: 'x' })).toThrow(/description/)
    expect(() => readSummonArguments({ agent: 'atlas', description: 'x', prompt: 'y', extra: 1 })).toThrow(/unknown argument/)
    expect(() => readSummonArguments({ agent: 'atlas', description: 'x', prompt: 'y', flavor: 'team' })).toThrow(/flavor/)
  })
})

describe('planSummonStart', () => {
  it('carries the resolved route and effort for a normal agent', () => {
    const plan = planSummonStart(composed(), { agentOptions: true, depthLimit: true }, 2)
    expect(plan).toMatchObject({
      provider: 'spawn',
      agentOptions: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
      maxDepth: 2,
      warnings: [],
    })
  })

  it('leaves the default bridge without agentOptions so the provider inherits the parent route', () => {
    expect(isDefaultBridge(defaultComposed())).toBe(true)
    const plan = planSummonStart(defaultComposed(), { agentOptions: true, depthLimit: true }, undefined)
    expect(plan.agentOptions).toBeUndefined()
  })

  it('does not mistake a custom default, a persona or a raw model for the bridge', () => {
    expect(isDefaultBridge(composed())).toBe(false)
    expect(isDefaultBridge(composed({ agent: definition({ agentName: 'default', body: 'custom', modelOrder: ['smart'] }) }))).toBe(false)
  })

  it('warns but still plans when the provider lacks agentOptions (advisory: the child still runs)', () => {
    const noOptions = planSummonStart(composed(), { agentOptions: false, depthLimit: true }, 2)
    expect(noOptions.agentOptions).toBeUndefined()
    expect(noOptions.warnings[0]).toMatch(/does not support child agent options/)
    // Positive control for the depth case below: a missing *route* capability
    // degrades to "inherit the parent route", which is a real fallback.
    expect(noOptions.maxDepth).toBe(2)
  })

  it('refuses to plan a start it cannot depth-limit, instead of dropping the cap', () => {
    // THE FAIL-OPEN GUARD (#132 §3.1 item 7). "The provider cannot enforce the
    // cap" must never resolve to "the cap is cancelled": an unbounded
    // delegation tree is invisible to the caller, and the host's own budget is
    // a different guard. The positive control is the case above (depthLimit:
    // true ⇒ `maxDepth` is carried).
    expect(() => planSummonStart(composed(), { agentOptions: true, depthLimit: false }, 2))
      .toThrow(/cannot enforce maxDepth/)

    // No cap configured ⇒ nothing to enforce ⇒ the plan is unchanged.
    const uncapped = planSummonStart(composed(), { agentOptions: true, depthLimit: false }, undefined)
    expect(uncapped.maxDepth).toBeUndefined()
    expect(uncapped.warnings).toEqual([])
  })
})

describe('summonRestriction', () => {
  const globals = new Set(['subagent', 'subagent_fork', 'summon_agent', 'read'])

  it('hides the native entries on a root agent unless the compatibility switch is on', () => {
    expect(summonRestriction({
      origin: undefined,
      keepNativeSubagentTools: false,
      globalToolNames: globals,
      nativeToolNames: DEFAULT_NATIVE_SUBAGENT_TOOLS,
      summonToolName: SUMMON_TOOL_NAME,
    })).toEqual({ deny: ['subagent', 'subagent_fork'] })
    expect(summonRestriction({
      origin: undefined,
      keepNativeSubagentTools: true,
      globalToolNames: globals,
      nativeToolNames: DEFAULT_NATIVE_SUBAGENT_TOOLS,
      summonToolName: SUMMON_TOOL_NAME,
    })).toBeUndefined()
  })

  it('also hides the summon entry itself on a delegated child', () => {
    expect(summonRestriction({
      origin: 'subagent',
      keepNativeSubagentTools: false,
      globalToolNames: globals,
      nativeToolNames: DEFAULT_NATIVE_SUBAGENT_TOOLS,
      summonToolName: SUMMON_TOOL_NAME,
    })).toEqual({ deny: ['subagent', 'subagent_fork', 'summon_agent'] })
    expect(summonRestriction({
      origin: 'subagent',
      keepNativeSubagentTools: true,
      globalToolNames: globals,
      nativeToolNames: DEFAULT_NATIVE_SUBAGENT_TOOLS,
      summonToolName: SUMMON_TOOL_NAME,
    })).toEqual({ deny: ['summon_agent'] })
  })

  it('ignores names the global registry does not have', () => {
    expect(summonRestriction({
      origin: undefined,
      keepNativeSubagentTools: false,
      globalToolNames: new Set(['read']),
      nativeToolNames: DEFAULT_NATIVE_SUBAGENT_TOOLS,
      summonToolName: SUMMON_TOOL_NAME,
    })).toBeUndefined()
  })
})

describe('missingRequiredTools', () => {
  it('lists only declared tools missing from the live surface', () => {
    const session = composed({ agent: definition({ requiredTools: ['read', 'grep', 'missing'] }) })
    expect(missingRequiredTools(session, new Set(['read', 'grep']))).toEqual(['missing'])
  })
})

function fakeSystemPrompt(active: Map<string, PromptSection>): { section(section: PromptSection): () => void; getSectionOrder(name: string): number } {
  return {
    section(section) {
      active.set(section.name, section)
      return () => { active.delete(section.name) }
    },
    getSectionOrder(name) {
      return name === 'DEPLOYMENT_PERSONA_PREFIX' ? 0 : -1
    },
  }
}

/** The minimum a live Agent needs for the row: id, scoped ctx, durable header. */
/**
 * The scoped tool surface a live Agent exposes to this row.
 *
 * `missing` and `throwing` are the two host shape drifts the mask cannot
 * survive (#132 §3.1 items 4 and 5): without a callable `restrict` the mask
 * is simply not applied, and a `restrict` that throws fails the same way.
 */
type ScopedTools = 'ok' | 'missing' | 'throwing'

/** The minimum a live Agent needs for the row: id, scoped ctx, durable header. */
function fakeAgent(
  id: string,
  origin: string | undefined,
  masks: unknown[],
  active: Map<string, PromptSection>,
  scopedTools: ScopedTools = 'ok',
): unknown {
  const restrict = vi.fn((mask: unknown) => {
    if (scopedTools === 'throwing') throw new Error('restrict failed')
    masks.push(mask)
    return () => {}
  })
  return {
    id,
    session: { header: { cwd: '/workspace', ...origin === undefined ? {} : { origin, delegationDepth: 1 } } },
    ctx: {
      systemPrompt: fakeSystemPrompt(active),
      ...scopedTools === 'missing' ? {} : { tools: { restrict } },
    },
  }
}

describe('applySummon integration', () => {
  async function mount(options: {
    readonly keepNative?: boolean
    readonly capabilities?: { agentOptions: boolean; depthLimit: boolean }
    readonly session?: ComposedAgentSession
    readonly composeError?: Error
    /** How the summoned CHILD's scoped tool surface is shaped (items 4 and 5). */
    readonly childTools?: ScopedTools
    /**
     * How the ROOT Agent's scoped tool surface is shaped (R2 F1/F2).
     *
     * The root is the case where "fail the creation" is not available: it
     * already exists, and it is the Agent whose creation failure would mean the
     * session never starts.
     */
    readonly rootTools?: ScopedTools
    /** `false` models an external provider (item 6); defaults to a local one. */
    readonly continuable?: boolean
  } = {}): Promise<{
    readonly ctx: Context
    readonly tool: { execute(args: unknown, exec: unknown): Promise<unknown> }
    readonly childMasks: unknown[]
    readonly rootMasks: unknown[]
    readonly childSections: Map<string, PromptSection>
    readonly starts: unknown[]
    /** The readable mask-failure record (R2 F1); the row provides the service. */
    readonly health: { of(agentId: string): string | undefined; all(): readonly unknown[] }
    /** Every line the row sent to its logger, in order. */
    readonly warnings: string[]
  }> {
    const ctx = new Context()
    const rootMasks: unknown[] = []
    const childMasks: unknown[] = []
    const childSections = new Map<string, PromptSection>()
    const starts: unknown[] = []
    const warnings: string[] = []
    let tool: { execute(args: unknown, exec: unknown): Promise<unknown> } | undefined
    const root = fakeAgent('root', undefined, rootMasks, new Map(), options.rootTools ?? 'ok')
    const session = options.session ?? composed()
    const capabilities = options.capabilities ?? { agentOptions: true, depthLimit: true }

    ctx.provide('tools', {
      register(definition: unknown) {
        tool = definition as { execute(args: unknown, exec: unknown): Promise<unknown> }
        return () => {}
      },
      // 0.3.0: `schemas()` is gone; `getAll(scope)` reads the same effective
      // surface (the scope's selected root, restrictions applied).
      getAll(scope?: unknown) {
        if (scope !== undefined) return [{ name: 'read' }, { name: 'grep' }]
        return [{ name: 'subagent' }, { name: 'subagent_fork' }, { name: SUMMON_TOOL_NAME }, { name: 'read' }]
      },
    })
    ctx.provide('agents', { list: () => [root] })
    ctx.provide('subagents', {
      // 0.3.0 declares the local/continuable backend explicitly. `continuable:
      // false` models an external backend, which cannot host an atelier expert
      // (no local child ⇒ no agent/created ⇒ no persona, no mask).
      getProvider: () => ({ name: 'spawn', capabilities, ...options.continuable === false ? {} : { continuable: true as const } }),
      resolveMaxDepth: () => 2,
      startActivation: async (spec: { readonly childId?: string }) => {
        starts.push(spec)
        const childId = spec.childId ?? 'external-child'
        const child = fakeAgent(childId, 'subagent', childMasks, childSections, options.childTools ?? 'ok')
        // The host's own creation seam: a listener that throws fails the start,
        // exactly as it does in production (`agent/created` is a serial hook).
        await (ctx as unknown as { serial(...args: unknown[]): Promise<void> }).serial(ctx, 'agent/created', { agent: child })
        return { childId, result: Promise.resolve(undefined), dispose: async () => {} }
      },
    })
    // The row logs through its own context; capturing them lets a test tell
    // "warned once" apart from "recorded" (R2 F1 requires the second).
    ctx.logger.warn = ((...args: unknown[]) => { warnings.push(args.map(String).join(' ')) }) as never
    ctx.provide('agentControl', {
      composeSession: async () => {
        if (options.composeError !== undefined) throw options.composeError
        return session
      },
    })
    ctx.provide('agentAssembly', createAssemblyService())
    ctx.provide('workingDirectory', { ensure: async () => '/workspace' })
    applySummon(ctx, { keepNativeSubagentTools: options.keepNative === true })

    // The injection callback must have fired before any assertion.
    await Promise.resolve()
    await Promise.resolve()
    if (tool === undefined) throw new Error('summon tool was not registered')
    const health = ctx.get(AGENT_SUMMON_HEALTH_SERVICE) as unknown as {
      of(agentId: string): string | undefined
      all(): readonly unknown[]
    }
    return { ctx, tool, childMasks, rootMasks, childSections, starts, health, warnings }
  }

  it('hides the native entry points on the root agent', async () => {
    const mounted = await mount()
    expect(mounted.rootMasks).toEqual([{ deny: ['subagent', 'subagent_fork'] }])
  })

  it('starts the child with the resolved route and mounts its assembly sections before the first turn', async () => {
    const mounted = await mount()
    await mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root', session: { header: {} }, ctx: {} }, signal: new AbortController().signal })
    expect(mounted.starts).toHaveLength(1)
    expect(mounted.starts[0]).toMatchObject({
      provider: 'spawn',
      childId: expect.any(String),
      label: 'review',
      // 0.3.0's activation spec is FLAT: prompt/agentOptions/maxDepth are
      // siblings of provider/label, not members of a nested `request`.
      prompt: [{ type: 'text', text: 'read it' }],
      agentOptions: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
      maxDepth: 2,
      delivery: 'parent',
    })
    expect([...mounted.childSections.keys()]).toEqual(['atelier:model-sys', 'deployment:persona-prefix'])
    expect(mounted.childMasks).toEqual([{ deny: ['subagent', 'subagent_fork', 'summon_agent'] }])
  })

  it('honours keepNativeSubagentTools as a compatibility fallback', async () => {
    const mounted = await mount({ keepNative: true })
    expect(mounted.rootMasks).toEqual([])
    await mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal })
    expect(mounted.childMasks).toEqual([{ deny: ['summon_agent'] }])
  })

  it('omits agentOptions for the default bridge', async () => {
    const mounted = await mount({ session: defaultComposed() })
    await mounted.tool.execute({ agent: 'default', description: 'look', prompt: 'find it' }, { agent: { id: 'root' }, signal: new AbortController().signal })
    expect(mounted.starts[0]).not.toHaveProperty('agentOptions')
  })

  it('rejects the call and starts no child when the chain cannot be resolved', async () => {
    const mounted = await mount({ composeError: new Error('chain exhausted: smart -> fast') })
    await expect(
      mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'x' }, { agent: { id: 'root' }, signal: new AbortController().signal }),
    ).rejects.toThrow(/chain exhausted: smart -> fast/)
    expect(mounted.starts).toEqual([])
  })

  it('refuses to summon on a provider that cannot host an atelier expert', async () => {
    // THE FAIL-OPEN GUARD (#132 §3.1 item 6). An external (non-continuable)
    // backend never creates a local child Agent, so `agent/created` never
    // fires: the persona sections and the child tool mask are both absent,
    // while the tool description promises both. Starting anyway would report
    // "started subagent ..." for a bare delegation.
    const mounted = await mount({ continuable: false })
    await expect(
      mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal }),
    ).rejects.toThrow(/cannot host an Agent Atelier expert/)
    // Nothing was started, and no mask was computed for a child that cannot exist.
    expect(mounted.starts).toEqual([])
    expect(mounted.childMasks).toEqual([])

    // Positive control: the same fixture with a local provider starts the child
    // AND registers its persona section (see the sibling case above for the
    // exact section list).
    const local = await mount()
    await local.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal })
    expect(local.starts).toHaveLength(1)
    expect(local.childSections.has('deployment:persona-prefix')).toBe(true)
  })

  it('fails the child creation when the Agent has no scoped tools service to mask', async () => {
    // THE FAIL-OPEN GUARD (#132 §3.1 item 4). Without a callable `restrict` the
    // computed mask is silently dropped: the child keeps BOTH delegation entry
    // points and can re-enter `summon_agent` without a depth guard. That must
    // fail the creation, not degrade it.
    const mounted = await mount({ childTools: 'missing' })
    await expect(
      mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal }),
    ).rejects.toThrow(/no scoped tools service/)
    expect(mounted.childMasks).toEqual([])

    // Positive control: the normal path DOES mask the child.
    const masked = await mount()
    await masked.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal })
    expect(masked.childMasks).toEqual([{ deny: ['subagent', 'subagent_fork', 'summon_agent'] }])
  })

  it('records the failure instead of failing the row when an EXISTING Agent cannot be masked (R2 F1)', async () => {
    // THE REGRESSION R2 FOUND. The root Agent is already created, so failing
    // its creation is not available; throwing out of the inject callback only
    // fails the child fiber, which rolls back the tool registration, the
    // agent/created listener AND any mask the sweep had already applied — while
    // the row still reports ACTIVE. The unmasked Agent keeps running and the
    // only trace is one logger.error.
    //
    // So this path must NOT throw, and the failure must be READABLE. Both halves
    // are asserted here: no rejection, and a record the read face can show.
    const mounted = await mount({ rootTools: 'missing' })

    // The tool still exists: the row did not roll itself back.
    expect(mounted.tool).toBeDefined()
    // The root got no mask (it could not), and the reason is on the record.
    expect(mounted.rootMasks).toEqual([])
    expect(mounted.health.of('root')).toMatch(/no scoped tools service/)
    // The record is the visible half; the warning is only the noisy one.
    expect(mounted.warnings.filter(line => line.includes('no scoped tools service'))).toHaveLength(1)
  })

  it('records a throwing restrict() on an existing Agent instead of failing the row (R2 F1)', async () => {
    // Same rule for the other drift shape: `restrict()` exists and throws.
    const mounted = await mount({ rootTools: 'throwing' })

    expect(mounted.tool).toBeDefined()
    expect(mounted.rootMasks).toEqual([])
    expect(mounted.health.of('root')).toMatch(/restrict\(\) failed/)
  })

  it('does not reject a non-reserved Agent when its scoped tools are missing (R2 F2)', async () => {
    // F2: the throw must be scoped to the summon's OWN child. In a normal
    // deployment the mask is always computed, so an unscoped throw would reject
    // EVERY creation — including the root Agent, i.e. the session never starts.
    // The root here is exactly that case: it must survive.
    const mounted = await mount({ rootTools: 'missing' })
    expect(mounted.health.of('root')).toBeDefined()

    // Positive control: the reserved child in the same shape DOES fail its
    // creation, because that creation is still ours to fail.
    const child = await mount({ childTools: 'missing' })
    await expect(
      child.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal }),
    ).rejects.toThrow(/no scoped tools service/)
    expect(child.childMasks).toEqual([])
  })

  it('leaves a healthy Agent masked while another Agent is unmaskable (R2 F1: no rollback)', async () => {
    // The sweep must not take down the masks it already applied. With a
    // throwing root the previous behaviour rolled back the whole child fiber;
    // now the loop continues, so the summoned child is still masked.
    const mounted = await mount({ rootTools: 'throwing' })
    await mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal })
    expect(mounted.childMasks).toEqual([{ deny: ['subagent', 'subagent_fork', 'summon_agent'] }])
  })

  it('fails the child creation when applying the mask throws', async () => {
    // #132 §3.1 item 5: the old code wrapped "compute mask → apply mask →
    // verify required tools" in one try whose catch only warned ("the native
    // entries stay visible if it does"). A restriction that cannot be applied
    // is a boundary that does not exist, so it propagates instead.
    const mounted = await mount({ childTools: 'throwing' })
    await expect(
      mounted.tool.execute({ agent: 'atlas', description: 'review', prompt: 'read it' }, { agent: { id: 'root' }, signal: new AbortController().signal }),
    ).rejects.toThrow(/restrict failed/)
    expect(mounted.childMasks).toEqual([])
  })
})
