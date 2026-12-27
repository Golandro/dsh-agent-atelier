import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  CONTROL_BASE_PATH,
  CONTROL_ROUTE_PATHS,
  dispatchControlRequest,
} from '../src/dsh/host/wire.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { ObservationResolver } from '../src/control/index.ts'
import type { AgentAssembly } from '../src/contract/index.ts'
import type { PromptPreview } from '../src/dsh/host/prompt-preview.ts'
import type { InMemoryControlOptions } from './support/memory.ts'

const PROJECT = '/lineage-proj'
const HOME = '/lineage-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const REGISTRY_PATH = join(AGENTS, 'registry.yaml')
const ALPHA_PATH = join(AGENTS, 'alpha', 'alpha.agent.md')

const REGISTRY = [
  'models:',
  '  chat:',
  '    provider: openai',
  '    model: gpt-5',
  '    sysPrompt: "ws prompt"',
  '  off:',
  '    provider: vendor',
  '    model: retired',
  '    available: false',
  'aliases:',
  '  smart: [chat]',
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

async function getLineage(
  core: ReturnType<typeof createRouteCore>,
  search: Record<string, string> | URLSearchParams,
  extra: { readonly headers?: Record<string, string>; readonly preview?: PromptPreview | undefined } = {},
) {
  return await dispatchControlRequest({
    control: core,
    method: 'GET',
    pathname: `${CONTROL_BASE_PATH}/prompt-lineage`,
    search: search instanceof URLSearchParams ? search : new URLSearchParams(search),
    headers: extra.headers ?? {},
    bodyText: null,
    scanId: 1,
    ...(extra.preview === undefined ? {} : { preview: extra.preview }),
  })
}

function errorCode(result: { body: unknown }): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

describe('GET /agent-atelier/prompt-lineage', () => {
  it('is a registered GET route callable without mutation headers or body', async () => {
    const core = createRouteCore()
    const result = await getLineage(core, { cwd: PROJECT })

    expect([...CONTROL_ROUTE_PATHS]).toContain(`${CONTROL_BASE_PATH}/prompt-lineage`)
    expect(result.status).toBe(200)
    expect(result.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    const body = result.body as {
      cwd: string
      scope: { cwd: string; projectRoot: string }
      layers: { source: string; state: string }[]
      models: { name: string; source: string; sysPrompt?: string }[]
    }
    expect(body.cwd).toBe(PROJECT)
    expect(body.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect(body.layers.map((layer) => [layer.source, layer.state])).toEqual([
      ['project-dsh', 'declared'],
      ['user-dsh', 'missing'],
    ])
    expect(body.models.map((model) => model.name)).toEqual(['chat', 'off'])
    expect(body.models.find((model) => model.name === 'chat')).toMatchObject({
      source: 'project-dsh',
      sysPrompt: 'ws prompt',
    })
    expect('error' in body).toBe(false)
  })

  it('strictly accepts only cwd and soft-falls back malformed or missing cwd', async () => {
    const core = createRouteCore()
    const cases: readonly URLSearchParams[] = [
      new URLSearchParams({ foo: '1' }),
      new URLSearchParams({ cwd: PROJECT, space: 'merged' }),
      new URLSearchParams([['cwd', PROJECT], ['cwd', PROJECT]]),
    ]
    for (const search of cases) {
      const result = await getLineage(core, search)
      expect(result.status).toBe(400)
      expect(errorCode(result)).toBe('invalid-request')
    }

    const malformed = await getLineage(core, { cwd: 'relative/path' })
    expect(malformed.status).toBe(200)
    expect(malformed.body).toMatchObject({
      cwd: null,
      scope: { cwd: null, projectRoot: null },
      layers: [{ source: 'project-dsh', state: 'not-scanned' }, { source: 'user-dsh', state: 'missing' }],
      models: [],
    })

    const missing = await getLineage(core, {})
    expect(missing.status).toBe(200)
    expect((missing.body as { cwd: null }).cwd).toBeNull()

    const empty = await getLineage(core, { cwd: '' })
    expect(empty.status).toBe(200)
    expect((empty.body as { cwd: null }).cwd).toBeNull()
  })

  it('stays read-only and keeps the prompt-preview mutation fence intact', async () => {
    const core = createRouteCore()
    const before = new Map(core.files)
    await getLineage(core, { cwd: PROJECT })
    expect(core.files).toEqual(before)

    const wrongMethod = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/prompt-lineage`,
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ cwd: PROJECT }),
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

  it('honours If-None-Match with a bodyless 304 and moves only after successful writes', async () => {
    const core = createRouteCore()
    const first = await getLineage(core, { cwd: PROJECT })
    const etag = first.headers?.etag as string
    expect(etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)

    const cached = await getLineage(core, { cwd: PROJECT }, { headers: { 'if-none-match': etag } })
    expect(cached.status).toBe(304)
    expect(cached.body).toBeUndefined()
    expect(cached.headers?.etag).toBe(etag)

    const rejected = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/commit`,
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ edits: [{ kind: 'setFrontmatterField', agentName: 'ghost', field: 'description', value: 'x' }], cwd: PROJECT }),
      scanId: 6,
    })
    expect(rejected.status).toBe(400)
    expect((await getLineage(core, { cwd: PROJECT })).headers?.etag).toBe(etag)

    const failed = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/registry`,
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ edit: { kind: 'setAvailable', modelName: 'ghost', available: false }, cwd: PROJECT }),
      scanId: 7,
    })
    expect(failed.status).toBe(404)
    expect((await getLineage(core, { cwd: PROJECT })).headers?.etag).toBe(etag)

    const written = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/registry`,
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ edit: { kind: 'setSysPrompt', modelName: 'chat', sysPrompt: 'next' }, cwd: PROJECT }),
      scanId: 8,
    })
    expect(written.status).toBe(200)
    const after = await getLineage(core, { cwd: PROJECT })
    expect(after.status).toBe(200)
    expect(after.headers?.etag).not.toBe(etag)
    expect((after.body as { models: { name: string; sysPrompt?: string }[] }).models.find((model) => model.name === 'chat')?.sysPrompt).toBe('next')
  })

  it('never touches preview, assembly or observation', async () => {
    const plan = vi.fn()
    const registerAssemblySections = vi.fn()
    const assembly = { plan, registerAssemblySections } as unknown as AgentAssembly
    const resolveObservations = vi.fn(() => ({ observations: { routes: [] }, observedAt: 2000 })) as unknown as ObservationResolver
    const preview = vi.fn()
    const core = createRouteCore({ assembly, resolveObservations })
    const result = await getLineage(core, { cwd: PROJECT }, { preview: { preview } as unknown as PromptPreview })

    expect(result.status).toBe(200)
    expect(plan).not.toHaveBeenCalled()
    expect(registerAssemblySections).not.toHaveBeenCalled()
    expect(resolveObservations).not.toHaveBeenCalled()
    expect(preview).not.toHaveBeenCalled()
  })
})
