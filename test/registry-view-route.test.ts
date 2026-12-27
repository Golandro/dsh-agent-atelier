import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  CONTROL_BASE_PATH,
  CONTROL_ROUTE_PATHS,
  MAX_QUERY_TEXT_LENGTH,
  dispatchControlRequest,
} from '../src/dsh/host/wire.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { ObservationResolver } from '../src/control/index.ts'
import type { InMemoryControlOptions } from './support/memory.ts'

const PROJECT = '/route-proj'
const HOME = '/route-home'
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

function createRouteCore(overrides: Partial<InMemoryControlOptions> = {}) {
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
  [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE,
}

async function getView(
  core: ReturnType<typeof createRouteCore>,
  search: Record<string, string> | URLSearchParams,
) {
  return await dispatchControlRequest({
    control: core,
    method: 'GET',
    pathname: `${CONTROL_BASE_PATH}/registry-view`,
    search: search instanceof URLSearchParams ? search : new URLSearchParams(search),
    headers: {},
    bodyText: null,
    scanId: 1,
  })
}

function errorCode(result: { body: unknown }): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

describe('GET /agent-atelier/registry-view', () => {
  it('is a registered GET route callable without mutation headers or body', async () => {
    const core = createRouteCore()
    const result = await getView(core, { space: 'merged', kind: 'model', cwd: PROJECT })

    expect([...CONTROL_ROUTE_PATHS]).toContain(`${CONTROL_BASE_PATH}/registry-view`)
    expect(result.status).toBe(200)
    expect(result.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    const body = result.body as {
      cwd: string
      scope: { cwd: string; projectRoot: string }
      query: Record<string, unknown>
      rows: unknown[]
      counts: { total: number; visible: number; spaces: Record<string, unknown> }
      availability: { spaces: Record<string, boolean>; layers: Record<string, unknown> }
      groups?: Record<string, unknown>
      healthObservation: { state: string }
    }
    expect(body.cwd).toBe(PROJECT)
    expect(body.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect(body.query).toEqual({
      space: 'merged',
      kind: 'model',
      text: '',
      onlyIssues: false,
      sort: 'name',
      direction: 'asc',
    })
    expect(body.rows.length).toBeGreaterThan(0)
    expect(body.counts.visible).toBe(body.rows.length)
    expect(body.counts.spaces.merged).toEqual({ models: 3, aliases: 2 })
    expect(body.availability.spaces).toEqual({ merged: true, project: true, user: true })
    expect(body.groups).toBeDefined()
    expect(body.healthObservation).toEqual({ state: 'unavailable' })
    expect('error' in body).toBe(false)
  })

  it('rejects missing, invalid, duplicate and unknown query parameters with 400 invalid-request', async () => {
    const core = createRouteCore()
    const cases: readonly URLSearchParams[] = [
      new URLSearchParams({ kind: 'model' }),
      new URLSearchParams({ space: 'merged' }),
      new URLSearchParams({ space: 'all', kind: 'model' }),
      new URLSearchParams({ space: 'merged', kind: 'entry' }),
      new URLSearchParams({ space: 'merged', kind: 'model', sort: 'size' }),
      new URLSearchParams({ space: 'merged', kind: 'model', direction: 'up' }),
      new URLSearchParams({ space: 'merged', kind: 'model', onlyIssues: 'TRUE' }),
      new URLSearchParams({ space: 'merged', kind: 'model', onlyIssues: '1' }),
      new URLSearchParams({ space: 'merged', kind: 'model', onlyIssues: '' }),
      new URLSearchParams({ space: 'merged', kind: 'model', foo: '1' }),
      new URLSearchParams([['space', 'merged'], ['space', 'user'], ['kind', 'model']]),
      new URLSearchParams([['space', 'merged'], ['kind', 'model'], ['cwd', PROJECT], ['cwd', PROJECT]]),
      new URLSearchParams({ space: 'merged', kind: 'model', text: 'a'.repeat(MAX_QUERY_TEXT_LENGTH + 1) }),
    ]

    for (const search of cases) {
      const result = await getView(core, search)
      expect(result.status).toBe(400)
      expect(errorCode(result)).toBe('invalid-request')
    }
  })

  it('applies the query rules and echoes normalized defaults', async () => {
    const core = createRouteCore()
    const tooLong = await getView(core, { space: 'merged', kind: 'model', text: 'a'.repeat(MAX_QUERY_TEXT_LENGTH) })
    expect(tooLong.status).toBe(200)

    const trimmed = await getView(core, { space: 'merged', kind: 'model', text: '  PROJECT-DSH  ', cwd: PROJECT })
    expect(trimmed.status).toBe(200)
    const trimmedBody = trimmed.body as { query: { text: string }; rows: { source: string }[] }
    expect(trimmedBody.query.text).toBe('PROJECT-DSH')
    expect(trimmedBody.rows.length).toBeGreaterThan(0)
    expect(trimmedBody.rows.every((row) => row.source === 'project-dsh')).toBe(true)

    const blank = await getView(core, { space: 'merged', kind: 'model', text: '   ', cwd: PROJECT })
    expect(blank.status).toBe(200)
    const blankBody = blank.body as { query: { text: string }; rows: unknown[] }
    expect(blankBody.query.text).toBe('')
    expect(blankBody.rows.length).toBe(3)

    const sorted = await getView(core, { space: 'merged', kind: 'model', onlyIssues: 'true', sort: 'refs', direction: 'desc', cwd: PROJECT })
    const sortedBody = sorted.body as { query: Record<string, unknown>; rows: { name: string; hasIssues: boolean }[] }
    expect(sortedBody.query).toMatchObject({ onlyIssues: true, sort: 'refs', direction: 'desc' })
    expect(sortedBody.rows.length).toBeGreaterThan(0)
    expect(sortedBody.rows.every((row) => row.hasIssues)).toBe(true)

    const aliases = await getView(core, { space: 'merged', kind: 'alias', cwd: PROJECT })
    expect(aliases.status).toBe(200)
    expect('groups' in (aliases.body as object)).toBe(false)
  })

  it('soft-falls back a malformed cwd and keeps project space unavailable without a root', async () => {
    const core = createRouteCore()
    const result = await getView(core, { space: 'project', kind: 'model', cwd: 'relative/path' })

    expect(result.status).toBe(200)
    const body = result.body as {
      cwd: null
      scope: { cwd: null; projectRoot: null }
      rows: unknown[]
      counts: { total: number; visible: number; spaces: { project: { models: number; aliases: number } } }
      availability: { spaces: { project: boolean } }
    }
    expect(body.cwd).toBeNull()
    expect(body.scope).toEqual({ cwd: null, projectRoot: null })
    expect(body.rows).toEqual([])
    expect(body.counts.total).toBe(0)
    expect(body.counts.visible).toBe(0)
    expect(body.counts.spaces.project).toEqual({ models: 0, aliases: 0 })
    expect(body.availability.spaces.project).toBe(false)

    const missing = await getView(core, { space: 'merged', kind: 'model', cwd: '' })
    expect(missing.status).toBe(200)
    expect((missing.body as { cwd: null }).cwd).toBeNull()
  })

  it('changes the content manifest token when group selection facts change', async () => {
    const core = createRouteCore()
    const query = { space: 'merged', kind: 'model', cwd: PROJECT }
    const before = await getView(core, query)
    expect(before.status).toBe(200)
    const beforeBody = before.body as { groups?: Record<string, { selection: unknown; activeMembers: string[] }> }
    expect(beforeBody.groups?.chat?.selection).toEqual({ mode: 'all', configured: false })
    expect(beforeBody.groups?.chat?.activeMembers).toEqual(['chat'])

    core.files.set(join(AGENTS, 'model-groups.yaml'), 'groups:\n  "chat": {"mode":"custom","active":["chat","ghost"]}\n')
    const after = await getView(core, query)
    expect(after.status).toBe(200)
    expect(after.headers?.etag).not.toBe(before.headers?.etag)
    const afterBody = after.body as typeof beforeBody
    expect(afterBody.groups?.chat?.selection).toEqual({ mode: 'custom', configured: true, active: ['chat', 'ghost'] })
    expect(afterBody.groups?.chat?.activeMembers).toEqual(['chat'])
  })

  it('stays read-only and does not relax the prompt-preview mutation fence', async () => {
    const core = createRouteCore()
    const before = new Map(core.files)
    await getView(core, { space: 'merged', kind: 'model', cwd: PROJECT })
    await getView(core, { space: 'merged', kind: 'alias', cwd: PROJECT })
    expect(core.files).toEqual(before)

    const wrongMethod = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/registry-view`,
      search: new URLSearchParams({ space: 'merged', kind: 'model' }),
      headers: {},
      bodyText: null,
      scanId: 2,
    })
    expect(wrongMethod.status).toBe(405)

    const previewBare = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/prompt-preview`,
      search: new URLSearchParams(),
      headers: {},
      bodyText: JSON.stringify({ agentName: 'alpha' }),
      scanId: 3,
    })
    expect(previewBare.status).toBe(403)
    expect(errorCode(previewBare)).toBe('forbidden')

    const previewNoContentType = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/prompt-preview`,
      search: new URLSearchParams(),
      headers: { [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE },
      bodyText: JSON.stringify({ agentName: 'alpha' }),
      scanId: 4,
    })
    expect(previewNoContentType.status).toBe(415)

    const previewNoBody = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/prompt-preview`,
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: null,
      scanId: 5,
    })
    expect(previewNoBody.status).toBe(400)
  })

  it('shares the top-level healthObservation shape and health values with /chain', async () => {
    const observations = {
      routes: [{ route: { provider: 'openai', model: 'gpt-5' }, failures: 2 }],
    }
    const resolveObservations: ObservationResolver = () => ({ observations, observedAt: 2000 })
    const core = createRouteCore({ resolveObservations })

    const chain = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/chain`,
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ agentName: 'alpha', cwd: PROJECT }),
      scanId: 6,
    })
    const view = await getView(core, { space: 'merged', kind: 'model', cwd: PROJECT })

    expect(chain.status).toBe(200)
    expect(view.status).toBe(200)
    const chainBody = chain.body as {
      healthObservation: { state: string; observedAt: number }
      report: { candidates: { modelName?: string; health?: string }[] }
    }
    const viewBody = view.body as {
      healthObservation: { state: string; observedAt: number }
      rows: { kind: string; name: string; health?: string }[]
    }
    expect(chainBody.healthObservation).toEqual({ state: 'ready', observedAt: 2000 })
    expect(viewBody.healthObservation).toEqual(chainBody.healthObservation)
    const candidate = chainBody.report.candidates.find((entry) => entry.modelName === 'chat')
    const row = viewBody.rows.find((entry) => entry.kind === 'model' && entry.name === 'chat')
    expect(candidate?.health).toBe('degraded')
    expect(row?.health).toBe(candidate?.health)
  })

  it('excludes observedAt from the content manifest token while keeping it in the response', async () => {
    let observedAt = 1000
    const resolveObservations: ObservationResolver = () => ({
      observations: { routes: [{ route: { provider: 'openai', model: 'gpt-5' }, failures: 2 }] },
      observedAt,
    })
    const core = createRouteCore({ resolveObservations })
    const first = await getView(core, { space: 'merged', kind: 'model', cwd: PROJECT })
    observedAt = 2000
    const second = await getView(core, { space: 'merged', kind: 'model', cwd: PROJECT })
    expect(first.headers?.etag).toMatch(/^"b3s:/u)
    expect(second.headers?.etag).toBe(first.headers?.etag)
    expect((first.body as { healthObservation: { observedAt: number } }).healthObservation.observedAt).toBe(1000)
    expect((second.body as { healthObservation: { observedAt: number } }).healthObservation.observedAt).toBe(2000)
  })

  it('keeps GET /state on the slim {cwd, scope} shape in the same read-only family', async () => {
    const core = createRouteCore()
    const state = await dispatchControlRequest({
      control: core,
      method: 'GET',
      pathname: `${CONTROL_BASE_PATH}/state`,
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      bodyText: null,
      scanId: 7,
    })
    expect(state.status).toBe(200)
    expect(Object.keys(state.body as object).sort()).toEqual(['cwd', 'scope'])
    expect(state.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    expect('healthObservation' in (state.body as object)).toBe(false)
  })
})
