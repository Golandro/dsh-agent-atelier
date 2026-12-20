/**
 * The summon plugin row (ticket 07): the model-facing summon_agent tool, the
 * child-creation composition hook, and the runtime replacement of DSH's native
 * delegation entries.
 *
 * DSH 0.3.0 no longer carries persona/toolFilter on a subagent start
 * request, and system-prompt/assemble no longer carries tools (both moved to
 * Agent Presets and the tool registry). This row therefore composes on the one
 * seam the host still offers a bundle: agent/created runs before the child's
 * first prompt assembly, so the child's own scoped context can receive the
 * Agent's assembly sections and tool restriction. The child id is reserved by
 * this tool before the start call, which makes the correlation exact even when
 * several summons run concurrently.
 *
 * The native entries are hidden with tools.restrict() on every live Agent
 * scope; tools.getAll(agent) reads the restricted view, so the model never
 * sees both entry points. keepNativeSubagentTools: true is the documented
 * compatibility fallback.
 *
 * The host packages are never imported at runtime (ADR-0001): service and
 * event shapes are local structural mirrors; the clock-free decisions live in
 * src/control/summon.ts and are unit-tested there.
 */
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'

import type { Context } from '@deepseek-ai/cordis'

import {
  createFailureRecorder,
  errorMessage,
  missingRequiredTools,
  planSummonStart,
  readSummonArguments,
  summonRestriction,
} from '../../control/index.ts'
import { mountFailureLedger } from './failures.ts'
import { AGENT_LIVE_AGENTS_SERVICE, createLiveAgents } from './live-agents.ts'
import { AGENT_OBSERVATION_READER_SERVICE, createObservationReader } from './observation-reader.ts'
import { AGENT_SUMMON_HEALTH_SERVICE, createSummonHealth } from './summon-health.ts'

import type { HostLiveAgent, LiveAgents } from './live-agents.ts'
import type { SummonHealth } from './summon-health.ts'

import type { ComposedAgentSession, FailureRecorder } from '../../control/index.ts'
import type { AgentAssembly, AssemblyScope, AssemblySession, ChainObservations } from '../../contract/index.ts'

/** Model-facing name of this bundle's delegation entry. */
export const SUMMON_TOOL_NAME = 'summon_agent'

/** The native delegation entries the bundle replaces unless configured otherwise. */
export const DEFAULT_NATIVE_SUBAGENT_TOOLS = ['subagent', 'subagent_fork'] as const

/** Loader-row config of the summon row; every field is optional. */
export interface SummonPluginConfig {
  /**
   * Keep the native subagent/subagent_fork entries visible. The runtime
   * switch for a compatibility fallback; when true the bundle only adds the
   * summon entry and leaves native delegation untouched.
   */
  readonly keepNativeSubagentTools?: boolean | undefined
  /** Native tool names to hide; defaults to DEFAULT_NATIVE_SUBAGENT_TOOLS. */
  readonly nativeToolNames?: readonly string[] | undefined
  /**
   * Delegation-depth cap for the child. A number is enforced by the provider
   * when it supports depthLimit; 'provider-managed' leaves the budget to
   * the provider/child runtime. Omitted reads the host's current setting.
   */
  readonly maxDepth?: number | 'provider-managed' | undefined
}

/** One live Agent on the host registry (the members this row reads). */
interface HostAgent {
  readonly id: string
  readonly ctx: HostAgentContext
  readonly session: {
    readonly header: {
      readonly cwd?: string | undefined
      /** Coarse product origin; `subagent` marks a delegated child. */
      readonly origin?: string | undefined
      readonly delegationDepth?: number | undefined
    }
  }
}

/** Agent-scoped context slice: the two services composition touches. */
interface HostAgentContext {
  readonly tools?: {
    restrict(filter: { readonly deny: readonly string[] }): () => void
  } | undefined
  readonly systemPrompt?: unknown
}

/** The host tools service slice this row uses. */
interface HostTools {
  register(definition: HostToolDefinition): () => void
  /**
   * The entries one viewing scope's model step would declare. 0.3.0 deleted
   * `schemas()`; `getAll(scope)` is its replacement and reads the scope's
   * selected root (which is where `restrict()` lands), so the restricted view
   * still answers here.
   */
  getAll(scope?: HostAgent): readonly { readonly name: string }[]
}

/** The host agents registry slice. */
interface HostAgents {
  list(): readonly HostAgent[]
}

/** The host subagent service slice. */
interface HostSubagents {
  getProvider(name: string): HostSubagentProvider | undefined
  resolveMaxDepth(configured?: number | 'provider-managed'): number | undefined
  startActivation(spec: HostActivationSpec): Promise<HostActivation>
}

interface HostSubagentProvider {
  readonly name: string
  readonly capabilities: {
    readonly agentOptions: boolean
    readonly depthLimit: boolean
  }
  /**
   * Local/continuable creation capability. 0.3.0 replaced the old
   * "`prepareContinuable` exists" probe with an explicit `continuable: true`
   * declaration: the continuation manager owns identity reservation, creation
   * and delivery, and the provider's `start` is never called. Only such a
   * backend accepts a reserved child id, which is what makes the child Agent
   * correlatable at agent/created.
   */
  readonly continuable?: true
}

/**
 * The 0.3.0 activation spec: FLAT.
 *
 * `SubagentActivationSpec extends Omit<SubagentStartRequest, 'label'|'signal'>`,
 * so `prompt`, `parent`, `agentOptions`, `maxDepth` and `cwd` are siblings of
 * `provider`/`label`/`childId` — there is no nested `request` object any more.
 * Reading `parent.id` off a nested shape is exactly the TypeError this shape
 * removes.
 */
interface HostActivationSpec {
  readonly provider: string
  readonly label: string
  /** Reserved identity, local backends only. */
  readonly childId?: string | undefined
  readonly prompt: readonly { readonly type: 'text'; readonly text: string }[]
  readonly parent: HostAgent
  readonly agentOptions?: {
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string | undefined
  } | undefined
  readonly maxDepth?: number | undefined
  readonly cwd?: string | undefined
  readonly signal: AbortSignal
  readonly delivery: 'parent'
}

interface HostActivation {
  readonly childId: string
  readonly messageId?: string | undefined
  readonly result: Promise<unknown>
  dispose(): Promise<void>
}

/** The delegation service slice of the control core. */
interface HostAgentControl {
  composeSession(
    agentName: string,
    options?: {
      readonly cwd?: string | undefined
      readonly flavor?: 'spawn' | 'fork' | undefined
      /** The runtime failure ledger the executor recorded so far (07b). */
      readonly observations?: ChainObservations | undefined
      /** Epoch milliseconds the ledger was read at. */
      readonly now?: number | undefined
    },
  ): Promise<ComposedAgentSession>
}

/** The working-directory service slice. */
interface HostWorkingDirectory {
  ensure(agent: HostAgent, signal: AbortSignal): Promise<string>
}

/** One tool definition as the host registry takes it (the members this row fills). */
interface HostToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: Record<string, unknown>
    render(args: unknown, value: unknown): readonly { readonly type: 'text'; readonly text: string }[]
  }
  execute(args: unknown, exec: { readonly agent?: HostAgent | undefined; readonly signal: AbortSignal }): Promise<unknown>
  isConcurrencySafe?(args: unknown): boolean
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The host's serial creation event; listeners run after factory setup and
     * before AgentLoop releases queued input, which is exactly the composition
     * window ticket 07 needs. Declared locally because the host package is
     * type-only externally vendored and never imported (ADR-0001).
     */
    'agent/created'(this: unknown, payload: { readonly agent: HostAgent }): undefined | Promise<undefined>
    /**
     * The host's disposal event; the live-agent table drops the entry here so a
     * disposed Agent can never be assembled again (ticket 83).
     */
    'agent/disposed'(this: unknown, payload: { readonly agent: HostAgent }): void
  }
}

/** A reserved child id waiting for its child Agent to appear. */
interface PendingSummon {
  readonly session: ComposedAgentSession
}

/**
 * Mount the summon row.
 *
 * The tool, the composition listener and the replacement restrictions are one
 * concern: they share the pending summon ledger and the same compatibility
 * switch. Registration waits for the three host services the row consumes;
 * everything else is read at use time so a service mounted later is honoured.
 */
export function applySummon(ctx: Context, config: SummonPluginConfig = {}): void {
  const keepNative = config.keepNativeSubagentTools === true
  const nativeToolNames = normalizeNativeToolNames(config.nativeToolNames)
  const pending = new Map<string, PendingSummon>()
  // 07b: one in-memory, row-lived ledger. Both runtime legs write into it and
  // the tool below hands its current reading to chain resolution, so a route
  // that keeps failing is demoted on the next summon (R2 §2.2/§2.4).
  const clock = (): number => Date.now()
  const failures = createFailureRecorder()
  ctx.effect(() => mountFailureLedger(ctx, failures, { now: clock }))
  // #194: expose a read-only observation face over the same ledger and clock;
  // write methods stay private to this row and the key never enters contract.
  const observationReader = createObservationReader(failures, clock)
  ctx.effect(() => ctx.provide(AGENT_OBSERVATION_READER_SERVICE, observationReader))
  // Ticket 83's read face needs `agentName` → live Agent, and this row is the
  // only writer (see ./live-agents.ts). The table is provided here, next to its
  // writer, and one row-level listener drops entries on disposal.
  const liveAgents = createLiveAgents()
  ctx.effect(() => ctx.provide(AGENT_LIVE_AGENTS_SERVICE, liveAgents))
  // The mask-failure record (R2 F1): the readable half of "the mask could not be
  // applied to an Agent that already exists". Written here, read by the preview.
  const summonHealth = createSummonHealth()
  ctx.effect(() => ctx.provide(AGENT_SUMMON_HEALTH_SERVICE, summonHealth))
  ctx.effect(() => ctx.on('agent/disposed', (payload) => {
    const agent = payload.agent as unknown as HostLiveAgent
    liveAgents.forget(agent)
    summonHealth.forget(agent.id)
  }))
  ctx.inject(['tools', 'subagents', 'agents'], async (scope) => {
    const tools = scope.get('tools') as unknown as HostTools | undefined
    const agents = scope.get('agents') as unknown as HostAgents | undefined
    const subagents = scope.get('subagents') as unknown as HostSubagents | undefined
    if (tools === undefined || agents === undefined || subagents === undefined) {
      scope.logger.warn('summon_agent: host tools/subagents/agents services are unavailable; the row stays inert')
      return
    }
    // Register the tool AND the creation listener before the sweep, not after
    // (R2 F1). Order matters because of what happens when the sweep fails:
    // a throw inside this callback fails the injected child fiber, and a failed
    // fiber rolls back every effect it collected — including the registration
    // and the masks applied earlier in the loop. Registering first means the
    // rollback takes down the same set either way, and it keeps the failure
    // visible instead of leaving a live tool next to no listener.
    //
    // Registering the tool first also means the replacement only ever hides the
    // native entries once the bundle's own entry exists.
    scope.effect(() => tools.register(createSummonTool(scope, subagents, pending, config, failures, clock)))
    // One warning per row for the non-reserved path: the durable signal is
    // {@link SummonHealth}, and repeating the same line for every Agent a
    // session creates would bury it in noise.
    const warnMaskOnce = warnOnce((message) => { scope.logger.warn(message) })
    scope.effect(() => scope.on('agent/created', async (payload) => {
      await installRestrictions(scope, tools, payload.agent, nativeToolNames, keepNative, pending, summonHealth, warnMaskOnce)
    }))
    // Sweep the Agents that already exist (a hot-reloaded row). This loop is
    // awaited so a failure is not an unhandled rejection, but it deliberately
    // does NOT throw: these Agents are already created, so failing the row
    // cannot unmask them — it would only take the tool and the listener down
    // with it, which is the silent fail-open R2 found. See
    // {@link installRestrictions} for the two-path rule.
    for (const agent of agents.list()) {
      await installRestrictions(scope, tools, agent, nativeToolNames, keepNative, pending, summonHealth, warnMaskOnce)
    }
  })
}

/** Build the model-facing tool definition over the live host services. */
function createSummonTool(
  scope: Context,
  subagents: HostSubagents,
  pending: Map<string, PendingSummon>,
  config: SummonPluginConfig,
  failures: FailureRecorder,
  clock: () => number,
): HostToolDefinition {
  return {
    name: SUMMON_TOOL_NAME,
    description:
      'Summon one expert from the Agent Atelier roster by its stable agent name. '
      + 'The expert runs as a separate agent with its own persona, model chain and tool composition; '
      + 'this call starts it and immediately returns the child subagent id. '
      + 'The result is delivered back automatically when the expert finishes. '
      + 'Pick a name from the available_agents catalog; a fresh expert does not share this '
      + 'conversation, so restate the task fully.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        agent: {
          type: 'string',
          description: 'Stable agent name from the available_agents catalog, for example code-reviewer.',
        },
        description: {
          type: 'string',
          description: 'A short (3-5 word) label for this delegation, shown in the agent list. '
            + 'Use the language of the current request.',
        },
        prompt: {
          type: 'string',
          description: 'The complete task for the expert. A fresh child does not share this conversation, '
            + 'so include everything it needs; a forked child already sees the completed turns.',
        },
        flavor: {
          type: 'string',
          enum: ['spawn', 'fork'],
          description: 'spawn starts a fresh expert with no shared conversation context; fork seeds it with '
            + 'the completed turns of this conversation. Omit to use the expert default.',
        },
        cwd: {
          type: 'string',
          description: 'Initial working directory for the expert. Relative paths resolve against the caller '
            + 'current directory; omitted inherits it.',
        },

      },
      required: ['agent', 'description', 'prompt'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['activation'] },
          subagentId: { type: 'string' },
        },
        required: ['kind', 'subagentId'],
      },
      render(args, value) {
        const id = (value as { readonly subagentId?: unknown }).subagentId
        const agent = (args as { readonly agent?: unknown }).agent
        const shown = typeof id === 'string' ? id : 'subagent'
        return [{ type: 'text', text: typeof agent === 'string' ? 'started subagent ' + shown + ' (' + agent + ')' : 'started subagent ' + shown }]
      },
    },
    isConcurrencySafe: () => true,
    async execute(raw, exec) {
      const args = readSummonArguments(raw)
      const parent = exec.agent
      if (parent === undefined) throw new Error('summon_agent requires a calling agent')
      const control = scope.get('agentControl') as unknown as HostAgentControl | undefined
      if (control === undefined) throw new Error('summon_agent: the agent control service is unavailable')

      const parentCwd = await resolveParentCwd(scope, parent, exec.signal)
      let childCwd: string | undefined
      if (args.cwd !== undefined) {
        childCwd = isAbsolute(args.cwd) || parentCwd === undefined ? args.cwd : resolve(parentCwd, args.cwd)
      }
      // Read the ledger once and use the same instant for the read and the
      // resolution, so a rate-limit window cannot be judged against two clocks.
      const observedAt = clock()
      const ledger = failures.observations(observedAt)
      const composed = await control.composeSession(args.agent, {
        ...parentCwd === undefined ? {} : { cwd: parentCwd },
        ...args.flavor === undefined ? {} : { flavor: args.flavor },
        // An empty ledger is "no observations": pass nothing so the report
        // keeps the exact shape it had before R2 (see projectHealth).
        ...ledger.routes.length === 0 ? {} : { observations: ledger, now: observedAt },
      })
      exec.signal.throwIfAborted()

      const provider = subagents.getProvider(composed.parameters.flavor)
      if (provider === undefined) {
        throw new Error('summon_agent: subagent provider "' + composed.parameters.flavor + '" is not registered')
      }
      const maxDepth = config.maxDepth === 'provider-managed'
        ? undefined
        : typeof config.maxDepth === 'number' ? config.maxDepth : subagents.resolveMaxDepth(undefined)
      const plan = planSummonStart(composed, provider.capabilities, maxDepth)
      for (const warning of plan.warnings) scope.logger.warn('summon_agent: ' + warning)

      // Only a local (continuable) provider accepts a reserved child id:
      // external backends allocate the id themselves and never create a local
      // Agent, so there is nothing for agent/created to correlate. 0.3.0 made
      // this an explicit declaration rather than a method-presence probe.
      //
      // A provider without it cannot carry an atelier expert AT ALL: no child
      // Agent means no `agent/created`, hence no persona sections and no tool
      // mask. The tool description promises both, so starting the call anyway
      // would report success for a bare delegation (#132 §3.1 item 6). Refuse
      // instead — "what was promised must be delivered, or the call fails".
      if (provider.continuable !== true) {
        throw new Error(
          'summon_agent: provider "' + plan.provider + '" cannot host an Agent Atelier expert '
          + '(no local child Agent, so its persona and tool mask cannot be applied)',
        )
      }
      const childId = randomUUID()
      pending.set(childId, { session: composed })
      try {
        const activation = await subagents.startActivation({
          provider: plan.provider,
          label: args.description,
          childId,
          prompt: [{ type: 'text', text: args.prompt }],
          parent,
          ...plan.agentOptions === undefined ? {} : { agentOptions: plan.agentOptions },
          ...plan.maxDepth === undefined ? {} : { maxDepth: plan.maxDepth },
          ...childCwd === undefined ? {} : { cwd: childCwd },
          signal: exec.signal,
          delivery: 'parent',
        })
        // The child may never be created (concurrent duplicate id, failed
        // start); the settled activation is the fallback cleanup.
        void activation.result.then(
          () => { pending.delete(childId) },
          () => { pending.delete(childId) },
        )
        return { kind: 'activation', subagentId: activation.childId }
      } catch (error) {
        pending.delete(childId)
        throw error
      }
    },
  }
}

/**
 * Whole-agent composition at the host's creation seam.
 *
 * The pending entry only exists for children this bundle summoned. Anything
 * else (a native delegation, another plugin's Agent) gets the tool mask alone,
 * so this row never rewrites an unrelated Agent's prompt.
 *
 * ## Two failure paths, not one (R2 F1 + F2)
 *
 * Whether a mask failure may propagate depends on **whose creation this is**,
 * and the two answers are opposite:
 *
 * - **Reserved child** (`pending` hit): this call is the child's creation.
 *   Throwing fails the creation, so the unmasked Agent never exists — the
 *   restriction is enforced by refusing to run. Propagate.
 * - **Anything else** (the root Agent, a native delegation, another plugin's
 *   Agent): the Agent is already created and running. Failing the creation is
 *   not available, and throwing here would take down `summon_agent` and the
 *   `agent/created` listener with it — leaving every later Agent unmasked and
 *   the row looking healthy. That is the silent fail-open R2 measured. So this
 *   path **records** the failure in {@link SummonHealth} and warns once; the
 *   read face reports it, and the Agent keeps running as a plain Agent.
 *
 * F2's scope rule lives here too: `summonRestriction` returns a mask in a
 * normal deployment (the native entries exist and `keepNative` is off), so a
 * single scoped-tools shape drift would otherwise reject EVERY Agent creation
 * including the root — the session would not start. A non-reserved Agent is
 * exactly the case where that trade is wrong.
 */
async function installRestrictions(
  scope: Context,
  tools: HostTools,
  agent: HostAgent,
  nativeToolNames: readonly string[],
  keepNative: boolean,
  pending: Map<string, PendingSummon>,
  health: SummonHealth,
  warn: (message: string) => void,
): Promise<void> {
  const reserved = pending.get(agent.id)
  pending.delete(agent.id)
  if (reserved !== undefined) {
    // The only place both halves of the read face's key are in hand at once:
    // the atelier name (from the composed session) and the live host Agent.
    // Ticket 83's preview resolves `agentName` through this table; nowhere
    // else may guess it, because a session header carries the host's own name.
    const live = scope.get(AGENT_LIVE_AGENTS_SERVICE) as unknown as LiveAgents | undefined
    live?.record(reserved.session.agent.agentName, agent as unknown as HostLiveAgent)
    const assembly = scope.get('agentAssembly') as unknown as AgentAssembly | undefined
    if (assembly === undefined) {
      scope.logger.warn('summon_agent: the assembly service is unavailable; the summoned agent runs without its assembly sections')
    } else {
      try {
        await assembly.registerAssemblySections({
          scope: agent.ctx as unknown as AssemblyScope,
          session: reserved.session as unknown as AssemblySession,
        })
      } catch (error) {
        throw new Error('summon_agent: cannot mount the assembly for "' + reserved.session.agent.agentName + '": ' + errorMessage(error))
      }
    }
  }

  // The tool surface is part of what this bundle promises, so it is NOT
  // advisory (#132 §3.1 items 4 and 5). An Agent whose mask could not be
  // applied keeps BOTH delegation entry points visible and can re-enter
  // `summon_agent` without a depth guard — a silently unrestricted child is
  // worse than a failed summon, because the caller cannot see it.
  //
  // What "fail" means depends on whether this Agent's creation is still ours
  // to fail; see the two-path rule in this function's doc comment.
  const origin = agent.session.header.origin
  const globalNames = new Set(tools.getAll().map(schema => schema.name))
  const mask = summonRestriction({
    origin,
    keepNativeSubagentTools: keepNative,
    globalToolNames: globalNames,
    nativeToolNames,
    summonToolName: SUMMON_TOOL_NAME,
  })
  if (mask !== undefined) {
    const scoped = agent.ctx.tools
    // A mounted Agent scope without a callable `restrict` is a host shape
    // drift, not a minimal deployment: the mask was computed and cannot be
    // applied, so the restriction this row exists to enforce is gone.
    if (scoped === undefined || typeof scoped.restrict !== 'function') {
      const reason = 'agent "' + agent.id + '" has no scoped tools service; its tool mask cannot be applied'
      if (reserved === undefined) {
        // F2: not our creation. The root Agent reaching here means the session
        // itself would not start; the mask stays unapplied and is reported.
        health.record(agent.id, reason)
        warn('summon_agent: ' + reason)
        return
      }
      throw new Error('summon_agent: ' + reason)
    }
    // Tie the mask to this row's lifetime: a disposer the row keeps means
    // an unload/reload lifts the restriction instead of leaving a stale
    // mask on a still-live Agent (which would defeat keepNativeSubagentTools
    // after HMR).
    if (reserved === undefined) {
      // F1: a throwing `restrict()` on an Agent we did not create must not
      // fail the row — that rollback is what took the tool and the listener
      // down. Record it and carry on; the Agent stays usable and the failure
      // is readable.
      try {
        scope.effect(() => scoped.restrict(mask))
      } catch (error) {
        const reason = 'restrict() failed on agent "' + agent.id + '": ' + errorMessage(error)
        health.record(agent.id, reason)
        warn('summon_agent: ' + reason)
      }
    } else {
      // Our child: propagate. A `restrict()` that throws is a failed mask too,
      // so it is deliberately not wrapped: the error reaches the caller of the
      // creation, which fails it.
      scope.effect(() => scoped.restrict(mask))
    }
  }
  if (reserved !== undefined) {
    // Advisory by design (D9): a declared-but-invisible tool does not weaken a
    // boundary, it only tells the user their document names a tool this
    // deployment lacks. It stays a warning.
    const visible = new Set(tools.getAll(agent).map(schema => schema.name))
    const missing = missingRequiredTools(reserved.session, visible)
    if (missing.length > 0) {
      scope.logger.warn('summon_agent: "' + reserved.session.agent.agentName + '" declares required tools that are not visible: ' + missing.join(', '))
    }
  }
}

/** Resolve the caller's current directory, falling back to its session header. */
async function resolveParentCwd(ctx: Context, parent: HostAgent, signal: AbortSignal): Promise<string | undefined> {
  const workingDirectory = ctx.get('workingDirectory') as unknown as HostWorkingDirectory | undefined
  if (workingDirectory !== undefined && typeof workingDirectory.ensure === 'function') {
    try {
      const cwd = await workingDirectory.ensure(parent, signal)
      if (typeof cwd === 'string' && cwd !== '') return cwd
    } catch (error) {
      if (signal.aborted) throw error
      ctx.logger.warn('summon_agent: cannot resolve the caller working directory: ' + errorMessage(error))
    }
  }
  const cwd = parent.session.header.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

/** Forward the first warning only: one shape drift must not log once per Agent. */
function warnOnce(sink: (message: string) => void): (message: string) => void {
  let warned = false
  return (message) => {
    if (warned) return
    warned = true
    sink(message)
  }
}

/** Normalise the configured native tool names; defaults when absent or empty. */
function normalizeNativeToolNames(names: readonly string[] | undefined): readonly string[] {
  if (!Array.isArray(names)) return DEFAULT_NATIVE_SUBAGENT_TOOLS
  const kept = names.filter(name => typeof name === 'string' && name.trim() !== '')
  return kept.length === 0 ? DEFAULT_NATIVE_SUBAGENT_TOOLS : kept
}

/** Plugin entry: the loader mounts this module through its named apply. */
export const apply = applySummon
