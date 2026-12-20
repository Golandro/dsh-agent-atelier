import { join } from 'node:path'

import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

import { createFailureRecorder } from '../src/control/index.ts'
import { CLIENT_MARKER_HEADER, dispatchControlRequest } from '../src/dsh/host/wire.ts'
import {
  AGENT_OBSERVATION_READER_SERVICE,
  createObservationReader,
  createObservationResolver,
} from '../src/dsh/host/observation-reader.ts'
import { applySummon } from '../src/dsh/host/summon.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { ObservationResolver } from '../src/control/index.ts'
import type { InMemoryControlOptions } from './support/memory.ts'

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
    const stateBody = state.body as { scanId: number; snapshot: { models: { modelName: string }[] } }
    expect(Object.keys(state.body as object).sort()).toEqual(['cwd', 'scanId', 'snapshot'])
    expect('healthObservation' in (state.body as object)).toBe(false)
    expect(stateBody.snapshot.models.every((model) => !('health' in model))).toBe(true)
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
