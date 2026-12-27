import { join } from 'node:path'

import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

import { planAssembly } from '../src/assembly/index.ts'
import { AGENT_CONTROL_SERVICE } from '../src/contract/index.ts'
import { createFailureRecorder, parseObservationRead } from '../src/control/index.ts'
import { AGENT_LIVE_AGENTS_SERVICE, createLiveAgents } from '../src/dsh/host/live-agents.ts'
import { CLIENT_MARKER_HEADER, dispatchControlRequest } from '../src/dsh/host/wire.ts'
import {
  AGENT_OBSERVATION_READER_SERVICE,
  createObservationReader,
  createObservationResolver,
} from '../src/dsh/host/observation-reader.ts'
import { createPromptPreview } from '../src/dsh/host/prompt-preview.ts'
import { applySummon } from '../src/dsh/host/summon.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { ComposeSessionOptions, ObservationRead, ObservationResolver } from '../src/control/index.ts'
import type { InMemoryControlCore, InMemoryControlOptions } from './support/memory.ts'

const PROJECT = '/obs-proj'
const HOME = '/obs-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const REGISTRY_PATH = join(AGENTS, 'registry.yaml')
const ALPHA_PATH = join(AGENTS, 'alpha', 'alpha.agent.md')

const REGISTRY = [
  'models:',
  '  chat: { provider: openai, model: gpt-5 }',
  '  fallback: { provider: openai, model: gpt-4o-mini }',
  '  off: { provider: vendor, model: retired, available: false }',
  'aliases:',
  '  smart: [chat, fallback]',
  '  offonly: [off]',
].join('\n')

const OBSERVED_ROUTES = {
  routes: [{ route: { provider: 'openai', model: 'gpt-5' }, failures: 2 }],
}

function createObservedCore(resolveObservations?: ObservationResolver): ReturnType<typeof createInMemoryControlCore> {
  const overrides: Partial<InMemoryControlOptions> = resolveObservations === undefined ? {} : { resolveObservations }
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [REGISTRY_PATH]: REGISTRY,
      [ALPHA_PATH]: '---\nname: Alpha\nmodelOrder: [smart]\n---\nAlpha body\n',
    },
    ...overrides,
  })
}

const JSON_HEADERS = {
  'content-type': 'application/json',
  [CLIENT_MARKER_HEADER]: '1',
}

describe('chainReport observation input', () => {
  it('reads the injected observation once and matches the relation projection for the same route', async () => {
    let calls = 0
    const core = createObservedCore(() => {
      calls += 1
      return { observations: OBSERVED_ROUTES, observedAt: 2000 }
    })

    const chain = await core.chainReport('alpha', { cwd: PROJECT })
    const view = await core.registryView({ space: 'merged', kind: 'model' }, { cwd: PROJECT })

    expect(calls).toBe(2)
    expect(chain.healthObservation).toEqual({ state: 'ready', observedAt: 2000 })
    expect(view.healthObservation).toEqual({ state: 'ready', observedAt: 2000 })
    const chatCandidate = chain.report.candidates.find((candidate) => candidate.modelName === 'chat')
    const chatRow = view.rows.find((row) => row.kind === 'model' && row.name === 'chat')
    expect(chatCandidate?.health).toBe('degraded')
    expect(chatRow?.kind === 'model' ? chatRow.health : undefined).toBe('degraded')
    const fallbackCandidate = chain.report.candidates.find((candidate) => candidate.modelName === 'fallback')
    const fallbackRow = view.rows.find((row) => row.kind === 'model' && row.name === 'fallback')
    expect(fallbackCandidate?.health).toBe('active')
    expect(fallbackRow?.kind === 'model' ? fallbackRow.health : undefined).toBe('active')
  })

  it('passes ready-empty observations so candidates get active health instead of staying unobserved', async () => {
    const core = createObservedCore(() => ({ observations: { routes: [] }, observedAt: 77 }))
    const chain = await core.chainReport('alpha', { cwd: PROJECT })

    expect(chain.healthObservation).toEqual({ state: 'ready', observedAt: 77 })
    expect(chain.report.candidates.map((candidate) => candidate.health)).toEqual(['active', 'active'])
  })

  it('keeps explicit options authoritative and does not call the injected closure', async () => {
    const resolver = vi.fn<ObservationResolver>(() => ({ observations: { routes: [] }, observedAt: 1 }))
    const core = createObservedCore(resolver)
    const explicit = {
      routes: [{ route: { provider: 'openai', model: 'gpt-4o-mini' }, failures: 2 }],
    }
    const chain = await core.chainReport('alpha', { cwd: PROJECT, observations: explicit, now: 5000 })

    expect(resolver).not.toHaveBeenCalled()
    expect(chain.healthObservation).toEqual({ state: 'ready', observedAt: 5000 })
    expect(chain.report.candidates.find((candidate) => candidate.modelName === 'fallback')?.health).toBe('degraded')
  })

  it('keeps composeSession on the explicit summon path instead of reading the injected closure', async () => {
    const resolver = vi.fn<ObservationResolver>(() => ({ observations: OBSERVED_ROUTES, observedAt: 2000 }))
    const core = createObservedCore(resolver)
    const session = await core.composeSession('alpha', { cwd: PROJECT })

    expect(resolver).not.toHaveBeenCalled()
    expect(session.report.candidates.every((candidate) => !('health' in candidate))).toBe(true)
    const chain = await core.chainReport('alpha', { cwd: PROJECT })
    expect(resolver).toHaveBeenCalledTimes(1)
    expect(chain.report.candidates.find((candidate) => candidate.modelName === 'chat')?.health).toBe('degraded')
  })

  it('propagates unavailable and controlled error states without failing the report', async () => {
    const missing = await createObservedCore().chainReport('alpha', { cwd: PROJECT })
    expect(missing.healthObservation).toEqual({ state: 'unavailable' })
    expect(missing.report.candidates.every((candidate) => !('health' in candidate))).toBe(true)

    const failed = await createObservedCore(() => ({ state: 'error', code: 'observation-read-failed' }))
      .chainReport('alpha', { cwd: PROJECT })
    expect(failed.healthObservation).toEqual({ state: 'error', code: 'observation-read-failed' })
    expect(failed.report.candidates.every((candidate) => !('health' in candidate))).toBe(true)

    const malformed = await createObservedCore((() => ({ state: 'ready', observedAt: 1 })) as unknown as ObservationResolver)
      .chainReport('alpha', { cwd: PROJECT })
    expect(malformed.healthObservation).toEqual({ state: 'error', code: 'observation-invalid-shape' })
  })
})

describe('wire /chain and /state observation boundary', () => {
  it('adds healthObservation to /chain while /state keeps its frozen shape', async () => {
    const core = createObservedCore(() => ({ observations: OBSERVED_ROUTES, observedAt: 2000 }))
    const chain = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: '/agent-atelier/chain',
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ agentName: 'alpha', cwd: PROJECT }),
      scanId: 3,
    })

    expect(chain.status).toBe(200)
    const chainBody = chain.body as {
      cwd: string
      exhausted: boolean
      healthObservation: unknown
      report: { candidates: { modelName?: string; health?: string }[] }
    }
    expect(chainBody.cwd).toBe(PROJECT)
    expect(chainBody.healthObservation).toEqual({ state: 'ready', observedAt: 2000 })
    expect(chainBody.report.candidates.find((candidate) => candidate.modelName === 'chat')?.health).toBe('degraded')

    const state = await dispatchControlRequest({
      control: core,
      method: 'GET',
      pathname: '/agent-atelier/state',
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      bodyText: null,
      scanId: 4,
    })
    expect(state.status).toBe(200)
    const stateBody = state.body as { cwd: string; scope: { cwd: string; projectRoot: string } }
    expect(Object.keys(state.body as object).sort()).toEqual(['cwd', 'scope'])
    expect(stateBody.cwd).toBe(PROJECT)
    expect(stateBody.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect('healthObservation' in (state.body as object)).toBe(false)
  })
})

describe('host observation reader handoff', () => {
  it('exposes only read() and folds the recorder against the injected clock', () => {
    const recorder = createFailureRecorder()
    recorder.record({
      route: { provider: 'openai', model: 'gpt-5' },
      code: 'SERVER',
      at: 1000,
      terminal: true,
      source: 'request-error',
      request: { sessionId: 's', turn: 1, step: 1 },
    })
    const reader = createObservationReader(recorder, () => 5000)

    expect(Object.keys(reader)).toEqual(['read'])
    expect(reader.read()).toEqual({
      observations: {
        routes: [{
          route: { provider: 'openai', model: 'gpt-5' },
          failures: 1,
          lastFailureCode: 'SERVER',
          lastFailureAt: 1000,
        }],
      },
      observedAt: 5000,
    })
  })

  it('maps shape drift, read throws and invalid results to controlled states with one warning', () => {
    let service: unknown = { read: () => { throw new Error('boom') } }
    const warnings: string[] = []
    const resolve = createObservationResolver({ get: () => service }, (message) => { warnings.push(message) })
    expect(resolve()).toEqual({ state: 'error', code: 'observation-read-failed' })
    expect(resolve()).toEqual({ state: 'error', code: 'observation-read-failed' })
    expect(warnings).toHaveLength(1)

    service = { nope: true }
    const shapeWarnings: string[] = []
    const shapeResolve = createObservationResolver({ get: () => service }, (message) => { shapeWarnings.push(message) })
    expect(shapeResolve()).toEqual({ state: 'error', code: 'observation-invalid-shape' })
    expect(shapeResolve()).toEqual({ state: 'error', code: 'observation-invalid-shape' })
    expect(shapeWarnings).toHaveLength(1)

    service = { read: () => ({ observations: { routes: [{ route: { provider: 1 } }] }, observedAt: 1 }) }
    expect(createObservationResolver({ get: () => service }, () => {})()).toEqual({ state: 'error', code: 'observation-invalid-shape' })

    const missingResolve = createObservationResolver({ get: () => undefined }, () => {})
    expect(missingResolve()).toBeUndefined()
  })

  it('provides the reader from a summon row, removes it on unload, and starts a fresh row on HMR', async () => {
    const ctx = new Context()
    const first = await ctx.plugin({ apply: applySummon })
    const firstReader = ctx.get(AGENT_OBSERVATION_READER_SERVICE) as { read(): { observedAt: number; observations: { routes: unknown[] } } } | undefined
    expect(firstReader).toBeDefined()
    const firstRead = firstReader?.read()
    expect(firstRead?.observations).toEqual({ routes: [] })
    expect(typeof firstRead?.observedAt).toBe('number')

    const resolve = createObservationResolver(ctx, () => {})
    expect(resolve()).toMatchObject({ state: 'ready', observations: { routes: [] }, observedAt: expect.any(Number) })

    await first.dispose()
    expect(ctx.get(AGENT_OBSERVATION_READER_SERVICE)).toBeUndefined()
    expect(resolve()).toBeUndefined()

    const second = await ctx.plugin({ apply: applySummon })
    const secondReader = ctx.get(AGENT_OBSERVATION_READER_SERVICE) as typeof firstReader
    expect(secondReader).toBeDefined()
    expect(secondReader).not.toBe(firstReader)
    expect(secondReader?.read().observations).toEqual({ routes: [] })
    await second.dispose()
  })
})

/**
 * Shared observation shape fixture (#214): one table drives both the control
 * parser exported from the public entry and the host resolver, so the two
 * cannot drift back into separate shape parsers. Valid shapes parse to the
 * same `{ observations, observedAt }` read; every invalid shape parses to
 * `undefined` and maps to the controlled `observation-invalid-shape` state.
 */
interface ObservationShapeFixture {
  readonly name: string
  readonly value: unknown
  readonly expected: ObservationRead | undefined
}

const OBSERVATION_SHAPE_FIXTURES: readonly ObservationShapeFixture[] = [
  {
    name: 'valid shape with optional route counters',
    value: {
      observations: {
        routes: [{
          route: { provider: 'openai', model: 'gpt-5' },
          failures: 2,
          lastFailureCode: 'SERVER',
          lastFailureAt: 100,
          rateLimitStreak: 3,
          rateLimitSince: 50,
        }],
      },
      observedAt: 2000,
    },
    expected: {
      observations: {
        routes: [{
          route: { provider: 'openai', model: 'gpt-5' },
          failures: 2,
          lastFailureCode: 'SERVER',
          lastFailureAt: 100,
          rateLimitStreak: 3,
          rateLimitSince: 50,
        }],
      },
      observedAt: 2000,
    },
  },
  {
    name: 'valid shape with only required route fields',
    value: {
      observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' } }] },
      observedAt: 0,
    },
    expected: {
      observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' } }] },
      observedAt: 0,
    },
  },
  {
    name: 'valid ready-empty shape',
    value: { observations: { routes: [] }, observedAt: 10 },
    expected: { observations: { routes: [] }, observedAt: 10 },
  },
  { name: 'missing observations field', value: { observedAt: 2000 }, expected: undefined },
  { name: 'missing observedAt field', value: { observations: { routes: [] } }, expected: undefined },
  { name: 'missing routes field', value: { observations: {}, observedAt: 2000 }, expected: undefined },
  { name: 'non-object value', value: null, expected: undefined },
  { name: 'non-finite observedAt (NaN)', value: { observations: { routes: [] }, observedAt: Number.NaN }, expected: undefined },
  { name: 'non-finite observedAt (Infinity)', value: { observations: { routes: [] }, observedAt: Number.POSITIVE_INFINITY }, expected: undefined },
  { name: 'non-numeric observedAt', value: { observations: { routes: [] }, observedAt: '2000' }, expected: undefined },
  { name: 'non-array routes', value: { observations: { routes: {} }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: missing route object', value: { observations: { routes: [{ failures: 1 }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: missing provider', value: { observations: { routes: [{ route: { model: 'gpt-5' } }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: missing model', value: { observations: { routes: [{ route: { provider: 'openai' } }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-string provider', value: { observations: { routes: [{ route: { provider: 1, model: 'gpt-5' } }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-string model', value: { observations: { routes: [{ route: { provider: 'openai', model: 1 } }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-string lastFailureCode', value: { observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' }, lastFailureCode: 1 }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-number lastFailureAt', value: { observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' }, lastFailureAt: '100' }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-finite failures', value: { observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' }, failures: Number.NaN }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-number rateLimitStreak', value: { observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' }, rateLimitStreak: '3' }] }, observedAt: 2000 }, expected: undefined },
  { name: 'illegal route: non-finite rateLimitSince', value: { observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' }, rateLimitSince: Number.POSITIVE_INFINITY }] }, observedAt: 2000 }, expected: undefined },
]

describe('shared observation shape fixture (#214)', () => {
  it.each(OBSERVATION_SHAPE_FIXTURES)('control parser: $name', ({ value, expected }) => {
    expect(parseObservationRead(value)).toEqual(expected)
  })

  it.each(OBSERVATION_SHAPE_FIXTURES)('host resolver: $name', ({ value, expected }) => {
    const warnings: string[] = []
    const resolve = createObservationResolver(
      { get: () => ({ read: () => value }) },
      (message) => { warnings.push(message) },
    )

    if (expected === undefined) {
      expect(resolve()).toEqual({ state: 'error', code: 'observation-invalid-shape' })
      expect(warnings).toEqual(['observation-invalid-shape'])
    } else {
      expect(resolve()).toEqual({ state: 'ready', observations: expected.observations, observedAt: expected.observedAt })
      expect(warnings).toEqual([])
    }
  })
})

describe('prompt-preview observation handoff (#206)', () => {
  const SIGNAL = new AbortController().signal
  const CHAT_ROUTE = { provider: 'openai', model: 'gpt-5' }
  const FALLBACK_ROUTE = { provider: 'openai', model: 'gpt-4o-mini' }
  const PREVIEW_REGISTRY = [
    'models:',
    '  chat: { provider: openai, model: gpt-5, sysPrompt: "chat {{provider}}/{{model}}" }',
    '  fallback: { provider: openai, model: gpt-4o-mini, sysPrompt: "fallback {{provider}}/{{model}}" }',
    'aliases:',
    '  smart: [chat, fallback]',
  ].join('\n')

  function previewCore(): InMemoryControlCore {
    return createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: {
        [join(PROJECT, '.git')]: '',
        [REGISTRY_PATH]: PREVIEW_REGISTRY,
        [ALPHA_PATH]: '---\nname: Alpha\nmodelOrder: [smart]\n---\nAlpha body\n',
      },
    })
  }

  /** Two terminal request failures on the declared first route: health demotes it. */
  function degradedRecorder() {
    const recorder = createFailureRecorder()
    for (const turn of [1, 2]) {
      recorder.record({
        route: CHAT_ROUTE,
        code: 'SERVER',
        at: 1000 + turn,
        terminal: true,
        source: 'request-error',
        request: { sessionId: 's', turn, step: 1 },
      })
    }
    return recorder
  }

  /**
   * A preview row over a real control core and a live agent stub. The stub's
   * services are enough for tier ①; the preview's plan comes from the same
   * chain resolution the control core hands back.
   */
  function previewOf(control: unknown, reader?: unknown, warnings?: string[]) {
    const ctx = new Context()
    ctx.provide(AGENT_CONTROL_SERVICE, control)
    if (reader !== undefined) ctx.provide(AGENT_OBSERVATION_READER_SERVICE, reader)
    const live = createLiveAgents()
    const tools = { getAll: () => [] }
    const systemPrompt = {
      assemble: async () => ({
        sections: [{ name: 'harness:identity', text: 'You are…' }],
        contexts: [],
        variables: {},
        tools: [],
      }),
    }
    live.record('alpha', {
      id: 'alpha-agent',
      ctx: {
        get: (name: string) => name === 'tools' ? tools : name === 'systemPrompt' ? systemPrompt : undefined,
      },
      model: { current: () => FALLBACK_ROUTE },
    } as never)
    ctx.provide(AGENT_LIVE_AGENTS_SERVICE, live)
    if (warnings !== undefined) {
      ctx.logger.warn = ((...args: unknown[]) => { warnings.push(args.map(String).join(' ')) }) as never
    }
    return createPromptPreview(ctx)
  }

  it('reads the ledger once with one instant and matches summon resolution when health changes the winner', async () => {
    const recorder = degradedRecorder()
    const core = previewCore()
    const filesBefore = [...core.files.entries()]
    const ledgerBefore = recorder.observations(5000)
    let reads = 0
    const reader = createObservationReader(recorder, () => 5000)
    const preview = previewOf(core, {
      read: () => {
        reads += 1
        return reader.read()
      },
    })

    const response = await preview.preview({ agentName: 'alpha', cwd: PROJECT, scanId: 1, signal: SIGNAL })

    // ① The preview reads the same ledger source as summon exactly once, and the
    //    read is pure: neither the ledger nor the workspace changed.
    expect(reads).toBe(1)
    expect(recorder.observations(5000)).toEqual(ledgerBefore)
    expect([...core.files.entries()]).toEqual(filesBefore)
    expect(response.degraded).toBeUndefined()

    // ② The degraded first route is moved behind the active one, so the plan
    //    shows the fallback route's model section.
    const planModel = response.plan?.sections.find((section) => section.name === 'atelier:model-sys')
    expect(planModel?.text).toBe('fallback openai/gpt-4o-mini')

    // ③ Summon reads the same recorder at one instant and passes both options;
    //    the preview plan is exactly the plan that session resolves to.
    const observedAt = 5000
    const summonSession = await core.composeSession('alpha', {
      cwd: PROJECT,
      observations: recorder.observations(observedAt),
      now: observedAt,
    })
    expect(summonSession.parameters.route).toEqual(FALLBACK_ROUTE)
    expect(response.plan).toEqual(planAssembly(summonSession))

    // ④ Negative control: without the ledger the declared first route wins, so
    //    the test would fail on the pre-fix preview path that passed no options.
    const unobservedSession = await core.composeSession('alpha', { cwd: PROJECT })
    expect(unobservedSession.parameters.route).toEqual(CHAT_ROUTE)
    const unobservedPlan = planAssembly(unobservedSession)
    expect(unobservedPlan.sections.find((section) => section.name === 'atelier:model-sys')?.text)
      .toBe('chat openai/gpt-5')
    expect(response.plan).not.toEqual(unobservedPlan)
  })

  it('passes neither observations nor now when the ledger is empty', async () => {
    const core = previewCore()
    const seen: ComposeSessionOptions[] = []
    const control = {
      ...core,
      composeSession: async (agentName: string, options?: ComposeSessionOptions) => {
        seen.push(options ?? {})
        return await core.composeSession(agentName, options)
      },
    }
    const reader = createObservationReader(createFailureRecorder(), () => 9000)
    const preview = previewOf(control, reader)

    const response = await preview.preview({ agentName: 'alpha', cwd: PROJECT, scanId: 2, signal: SIGNAL })

    expect(response.degraded).toBeUndefined()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual({ cwd: PROJECT })
    expect('observations' in (seen[0] ?? {})).toBe(false)
    expect('now' in (seen[0] ?? {})).toBe(false)
    // Empty ledger keeps the pre-R2 report shape: unobserved declaration order wins.
    expect(response.plan?.sections.find((section) => section.name === 'atelier:model-sys')?.text)
      .toBe('chat openai/gpt-5')
  })

  it('passes nothing when the reader is not mounted, and warns once without changing the tier on a failed read', async () => {
    const core = previewCore()
    const seen: ComposeSessionOptions[] = []
    const control = {
      ...core,
      composeSession: async (agentName: string, options?: ComposeSessionOptions) => {
        seen.push(options ?? {})
        return await core.composeSession(agentName, options)
      },
    }
    const absent = previewOf(control)
    const absentResponse = await absent.preview({ agentName: 'alpha', cwd: PROJECT, scanId: 3, signal: SIGNAL })
    expect(absentResponse.degraded).toBeUndefined()
    expect(seen[0]).toEqual({ cwd: PROJECT })

    const warnings: string[] = []
    const failing = previewOf(control, { read: () => { throw new Error('ledger exploded') } }, warnings)
    const first = await failing.preview({ agentName: 'alpha', cwd: PROJECT, scanId: 4, signal: SIGNAL })
    const second = await failing.preview({ agentName: 'alpha', cwd: PROJECT, scanId: 5, signal: SIGNAL })

    expect(first.degraded).toBeUndefined()
    expect(second.degraded).toBeUndefined()
    expect(seen.slice(1).every((options) => !('observations' in options) && !('now' in options))).toBe(true)
    expect(warnings).toEqual(['observation-read-failed'])
  })
})
