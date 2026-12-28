import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { PROMPT_PREVIEW_SIDE_EFFECTS } from '../src/contract/index.ts'
import { emptyPromptSegments } from '../src/assembly/index.ts'
import { ENDPOINT_OPERATION_METHODS } from '../src/control/client-contract/endpoint-operations.ts'
import {
  CLIENT_MARKER_HEADER,
  EndpointUnavailableError,
  UnknownAgentError,
} from '../src/control/index.ts'
import { createControlHandler } from '../src/control/index.ts'
import { CONTROL_ROUTE_PATHS, dispatchControlRequest } from '../src/dsh/host/wire.ts'
import { createControlFixture } from './support/control-fixture.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { PromptPreviewResponse } from '../src/contract/index.ts'
import type { ControlDispatchInput, ControlDispatchResult, PromptPreviewRequest } from '../src/dsh/host/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const fixture = createControlFixture({ projectRoot: '/rest-proj', dshHome: '/rest-home' })
const { projectRoot: PROJECT, dshHome: HOME, agentsDir: AGENTS, createCore } = fixture
const PROVIDER = 'project-dsh'
const ORIGIN = 'user'
const NAME = 'alpha'
const BASE = '/agent-atelier'
const AGENT = `agents/${PROVIDER}/${ORIGIN}/${NAME}`
const AGENT_PATH = `${BASE}/${AGENT}`
const AGENT_CHUNKS_PATH = `${BASE}/${AGENT}/chunks`
const CHAIN_REPORT_PATH = `${BASE}/${AGENT}/chain-report`
const PROMPT_PREVIEWS_PATH = `${BASE}/${AGENT}/prompt-previews`
const CACHE_PATH = `${BASE}/cache`
const OLD_COMPOSE = `${BASE}/compose`
const OLD_CHAIN = `${BASE}/chain`
const OLD_PROMPT_PREVIEW = `${BASE}/prompt-preview`
const OLD_INVALIDATE = `${BASE}/invalidate`

const JSON_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json',
  [CLIENT_MARKER_HEADER]: '1',
}
const MARKER_ONLY_HEADERS: Readonly<Record<string, string>> = { [CLIENT_MARKER_HEADER]: '1' }

type PreviewPort = NonNullable<ControlDispatchInput['preview']>

interface CallOptions {
  readonly method?: string | undefined
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly search?: URLSearchParams | undefined
  readonly scanId?: number | undefined
  readonly preview?: NonNullable<ControlDispatchInput['preview']> | undefined
}

function defaultMethod(pathname: string): string {
  if (pathname === CACHE_PATH) return 'DELETE'
  if (pathname === `${BASE}/agents` || pathname.startsWith(`${BASE}/agents/`)) {
    return pathname.endsWith('/prompt-previews') ? 'POST' : 'GET'
  }
  if (pathname === `${BASE}/models` || pathname.startsWith(`${BASE}/models/`)) return 'GET'
  if (pathname === `${BASE}/state` || pathname === `${BASE}/registry-view` || pathname === `${BASE}/prompt-lineage`
    || pathname === `${BASE}/aliases` || pathname === `${BASE}/findings`
    || pathname === `${BASE}/assemblies` || pathname === `${BASE}/registry-layers`) return 'GET'
  return 'POST'
}

function requestOf(core: InMemoryControlCore, pathname: string, options: CallOptions = {}): ControlDispatchInput {
  const method = options.method ?? defaultMethod(pathname)
  const headers = options.headers ?? (method === 'GET'
    ? {}
    : pathname === CACHE_PATH ? MARKER_ONLY_HEADERS : JSON_HEADERS)
  return {
    control: core,
    method,
    pathname,
    search: options.search ?? new URLSearchParams(),
    headers,
    bodyText: options.body === undefined ? null : JSON.stringify(options.body),
    scanId: options.scanId ?? 1,
    ...(options.preview === undefined ? {} : { preview: options.preview }),
  }
}

async function call(core: InMemoryControlCore, pathname: string, options: CallOptions = {}): Promise<ControlDispatchResult> {
  return await dispatchControlRequest(requestOf(core, pathname, options))
}

function errorCode(result: ControlDispatchResult): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

function cwdSearch(cwd: string = PROJECT): URLSearchParams {
  return new URLSearchParams({ cwd })
}

function previewResponse(request: PromptPreviewRequest): PromptPreviewResponse {
  return {
    cwd: request.cwd,
    scanId: request.scanId,
    assembledAt: '2026-01-01T00:00:00.000Z',
    ledger: [],
    segments: emptyPromptSegments(),
    degraded: { tier: 'static', reason: 'host unavailable', missing: [] },
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [{ message: 'note' }],
  }
}

describe('REST resource routes (#258)', () => {
  it('removes GET document and serves chunk arrays as bare JSON arrays without HTTP ETags', async () => {
    const core = createCore()
    const gone = await call(core, `${AGENT_PATH}/document`, { search: cwdSearch() })
    expect(gone.status).toBe(404)
    expect(errorCode(gone)).toBe('not-found')

    const canonical = await call(core, AGENT_CHUNKS_PATH, { search: cwdSearch() })
    expect(canonical.status).toBe(200)
    expect(canonical.headers).toBeUndefined()
    expect(Array.isArray(canonical.body)).toBe(true)
    expect(canonical.body).toEqual([{ slot: 0, text: 'Alpha body', etag: expect.any(String) }])

    const conditional = await call(core, AGENT_CHUNKS_PATH, {
      search: cwdSearch(),
      headers: { 'if-none-match': '*' },
    })
    expect(conditional.status).toBe(200)
    expect(conditional.headers).toBeUndefined()
    expect(conditional.body).toEqual(canonical.body)

    const modelChunks = await call(core, `${BASE}/models/gpt5/chunks`, { search: cwdSearch() })
    expect(modelChunks.status).toBe(200)
    expect(modelChunks.headers).toBeUndefined()
    expect(modelChunks.body).toEqual([])
  })

  it('serves GET chain-report with the same payload as /chain, keeping exhaustion at 200', async () => {
    const core = createCore()
    const canonical = await call(core, CHAIN_REPORT_PATH, { search: cwdSearch() })
    const alias = await call(core, OLD_CHAIN, { body: { agentName: NAME, cwd: PROJECT } })

    expect(canonical.status).toBe(200)
    expect(canonical.headers).toBeUndefined()
    expect(canonical.body).toEqual(alias.body)
    const body = canonical.body as { cwd: string; exhausted: boolean; healthObservation: unknown; report: unknown }
    expect(body.cwd).toBe(PROJECT)
    expect(body.exhausted).toBe(true)
    expect(body.healthObservation).toBeDefined()
    expect(body.report).toBeDefined()
  })

  it('maps unknown and malformed identities and strict query failures on chunks/chain-report', async () => {
    const core = createCore()
    for (const pathname of [AGENT_CHUNKS_PATH, CHAIN_REPORT_PATH]) {
      const unknownName = await call(core, `${BASE}/agents/${PROVIDER}/${ORIGIN}/ghost/${pathname.split('/').at(-1)}`, { search: cwdSearch() })
      expect(unknownName.status).toBe(404)
      expect(errorCode(unknownName)).toBe('not-found')

      const wrongOrigin = await call(core, `${BASE}/agents/${PROVIDER}/built-in/${NAME}/${pathname.split('/').at(-1)}`, { search: cwdSearch() })
      expect(wrongOrigin.status).toBe(404)

      const invalidOrigin = await call(core, `${BASE}/agents/${PROVIDER}/bogus/${NAME}/${pathname.split('/').at(-1)}`, { search: cwdSearch() })
      expect(invalidOrigin.status).toBe(400)
      expect(errorCode(invalidOrigin)).toBe('invalid-request')

      const unknownQuery = await call(core, pathname, { search: new URLSearchParams({ cwd: PROJECT, extra: '1' }) })
      expect(unknownQuery.status).toBe(400)
      expect(errorCode(unknownQuery)).toBe('invalid-request')

      const duplicateCwd = await call(core, pathname, { search: new URLSearchParams([['cwd', PROJECT], ['cwd', PROJECT]]) })
      expect(duplicateCwd.status).toBe(400)
      expect(errorCode(duplicateCwd)).toBe('invalid-request')

      const encodedSlash = await call(core, `${BASE}/agents/${PROVIDER}%2Fdsh/${ORIGIN}/${NAME}/${pathname.split('/').at(-1)}`, { search: cwdSearch() })
      expect(encodedSlash.status).toBe(400)
      expect(errorCode(encodedSlash)).toBe('invalid-request')
    }
  })

  it('soft-falls back a malformed cwd query to user-global on the new resources', async () => {
    const globalDoc = join(HOME, 'agents', 'global', 'global.agent.md')
    const core = createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: {
        [join(PROJECT, '.git')]: '',
        [globalDoc]: '---\nname: Global\n---\nglobal body\n',
      },
    })
    const chunks = await call(core, `${BASE}/agents/user-dsh/user/global/chunks`, {
      search: new URLSearchParams({ cwd: 'relative/path' }),
    })
    expect(chunks.status).toBe(200)
    expect(chunks.body).toEqual([{ slot: 0, text: 'global body', etag: expect.any(String) }])
    const hiddenProject = await call(core, AGENT_CHUNKS_PATH, {
      search: new URLSearchParams({ cwd: 'relative/path' }),
    })
    expect(hiddenProject.status).toBe(404)

    const report = await call(core, `${BASE}/agents/user-dsh/user/global/chain-report`, {
      search: new URLSearchParams({ cwd: '' }),
    })
    expect(report.status).toBe(200)
    expect((report.body as { cwd: string | null }).cwd).toBeNull()
  })

  it('enforces per-subresource methods and Allow headers under the /agents prefix', async () => {
    const core = createCore()
    const cases: readonly (readonly [string, string, string])[] = [
      [AGENT_CHUNKS_PATH, 'POST', 'GET'],
      [CHAIN_REPORT_PATH, 'DELETE', 'GET'],
      [PROMPT_PREVIEWS_PATH, 'GET', 'POST'],
      [AGENT_PATH, 'POST', 'GET, PATCH'],
      [`${AGENT_PATH}/write-plans`, 'GET', 'POST'],
      [`${BASE}/agents/${PROVIDER}/${ORIGIN}/${NAME}/chunks/0`, 'POST', 'GET'],
      [`${BASE}/agents`, 'POST', 'GET'],
      [`${BASE}/models`, 'POST', 'GET'],
      [`${BASE}/models/gpt5`, 'PUT', 'GET, PATCH, POST, DELETE'],
      [`${BASE}/models/gpt5/chunks`, 'POST', 'GET'],
      [`${BASE}/models/gpt5/write-plans`, 'GET', 'POST'],
      [`${BASE}/aliases/smart`, 'GET', 'PATCH, POST, DELETE'],
      [`${BASE}/aliases/smart/write-plans`, 'GET', 'POST'],
    ]
    for (const [pathname, method, allow] of cases) {
      const result = await call(core, pathname, { method, search: cwdSearch() })
      expect(result.status, `${method} ${pathname}`).toBe(405)
      expect(errorCode(result)).toBe('method-not-allowed')
      expect(result.headers?.allow, `${method} ${pathname}`).toBe(allow)
    }
    const unknownSubpath = await call(core, `${BASE}/agents/${PROVIDER}/${ORIGIN}/${NAME}/unknown`, {
      method: 'GET',
      headers: {},
      search: cwdSearch(),
    })
    expect(unknownSubpath.status).toBe(404)
  })

  it('serves POST prompt-previews with the mutation envelope and preserves the preview payload', async () => {
    const core = createCore()
    const seen: PromptPreviewRequest[] = []
    const preview: PreviewPort = {
      async preview(request) {
        seen.push(request)
        return previewResponse(request)
      },
    }
    const canonical = await call(core, PROMPT_PREVIEWS_PATH, {
      search: cwdSearch(),
      scanId: 9,
      preview,
    })
    expect(canonical.status).toBe(200)
    expect(canonical.headers).toBeUndefined()
    const body = canonical.body as PromptPreviewResponse
    expect(body.scanId).toBe(9)
    expect(body.degraded?.tier).toBe('static')
    expect(body.sideEffects).toEqual(PROMPT_PREVIEW_SIDE_EFFECTS)
    expect(body.notes).toEqual([{ message: 'note' }])
    expect(seen[0]).toMatchObject({
      agentName: NAME,
      cwd: PROJECT,
      scanId: 9,
      identity: { providerId: PROVIDER, origin: ORIGIN },
    })

    // Same response as the legacy action route for the same scan token.
    seen.length = 0
    const alias = await call(core, OLD_PROMPT_PREVIEW, {
      body: { agentName: NAME, cwd: PROJECT },
      scanId: 9,
      preview,
    })
    expect(alias.status).toBe(200)
    expect(alias.body).toEqual(canonical.body)
    expect('identity' in (seen[0] ?? {})).toBe(false)
  })

  it('enforces method, marker/content-type fencers and 404/503 mappings on prompt-previews', async () => {
    const core = createCore()
    const preview: PreviewPort = { async preview(request) { return previewResponse(request) } }

    const wrongMethod = await call(core, PROMPT_PREVIEWS_PATH, { method: 'GET', headers: {}, preview })
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers?.allow).toBe('POST')

    const noMarker = await call(core, PROMPT_PREVIEWS_PATH, {
      headers: { 'content-type': 'application/json' },
      preview,
    })
    expect(noMarker.status).toBe(403)
    expect(errorCode(noMarker)).toBe('forbidden')

    const noContentType = await call(core, PROMPT_PREVIEWS_PATH, {
      headers: MARKER_ONLY_HEADERS,
      preview,
    })
    expect(noContentType.status).toBe(415)
    expect(errorCode(noContentType)).toBe('unsupported-media-type')

    const noBodyOk = await call(core, PROMPT_PREVIEWS_PATH, { preview })
    expect(noBodyOk.status).toBe(200)

    const missingPreview = await call(core, PROMPT_PREVIEWS_PATH)
    expect(missingPreview.status).toBe(503)
    expect(errorCode(missingPreview)).toBe('unavailable')

    const identityChecked: PreviewPort = {
      async preview(request) {
        await core.composeSession(request.agentName, {
          cwd: request.cwd ?? undefined,
          ...(request.identity === undefined ? {} : { identity: request.identity }),
        })
        return previewResponse(request)
      },
    }
    const missingIdentity = await call(core, `${BASE}/agents/${PROVIDER}/${ORIGIN}/ghost/prompt-previews`, {
      preview: identityChecked,
    })
    expect(missingIdentity.status).toBe(404)
    expect(errorCode(missingIdentity)).toBe('not-found')

    const unknownAgent: PreviewPort = {
      async preview() { throw new UnknownAgentError('ghost') },
    }
    const missingName = await call(core, PROMPT_PREVIEWS_PATH, { preview: unknownAgent })
    expect(missingName.status).toBe(404)
    expect(missingName.headers).toBeUndefined()
  })

  it('serves DELETE /cache?cwd=… as 204 with marker only, idempotent, scoped and token-free', async () => {
    const core = createCore()
    const beforeState = await call(core, `${BASE}/state`, { search: cwdSearch() })
    const stateToken = beforeState.headers?.etag
    expect(stateToken).toMatch(/^"b3s:/u)

    // Prime the scan, then add a new agent on disk; the cached generation hides it.
    const first = await call(core, AGENT_PATH, { search: cwdSearch() })
    expect(first.status).toBe(200)
    const betaDoc = join(AGENTS, 'beta', 'beta.agent.md')
    core.files.set(betaDoc, '---\nname: Beta\n---\nbeta body\n')
    const cached = await call(core, `${BASE}/agents/${PROVIDER}/${ORIGIN}/beta`, { search: cwdSearch() })
    expect(cached.status).toBe(404)

    const cleared = await call(core, CACHE_PATH, { method: 'DELETE', headers: MARKER_ONLY_HEADERS, search: cwdSearch() })
    expect(cleared.status).toBe(204)
    expect(cleared.body).toBeUndefined()
    expect(cleared.headers).toBeUndefined()

    const fresh = await call(core, `${BASE}/agents/${PROVIDER}/${ORIGIN}/beta`, { search: cwdSearch() })
    expect(fresh.status).toBe(200)

    const again = await call(core, CACHE_PATH, { method: 'DELETE', headers: MARKER_ONLY_HEADERS, search: cwdSearch() })
    expect(again.status).toBe(204)
    const afterState = await call(core, `${BASE}/state`, { search: cwdSearch() })
    expect(afterState.headers?.etag).toBe(stateToken)

    const noMarker = await call(core, CACHE_PATH, { method: 'DELETE', headers: {} })
    expect(noMarker.status).toBe(403)
    expect(errorCode(noMarker)).toBe('forbidden')

    // Content-type and body are not required, and are not rejected either.
    const withJson = await call(core, CACHE_PATH, { method: 'DELETE', headers: JSON_HEADERS, body: {} })
    expect(withJson.status).toBe(204)
  })

  it('rejects non-DELETE methods on /cache with Allow: DELETE and registers the route', async () => {
    const core = createCore()
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'HEAD']) {
      const result = await call(core, CACHE_PATH, { method, headers: {} })
      expect(result.status, method).toBe(405)
      expect(errorCode(result)).toBe('method-not-allowed')
      expect(result.headers?.allow).toBe('DELETE')
    }
    expect([...CONTROL_ROUTE_PATHS]).toContain(CACHE_PATH)
    expect([...CONTROL_ROUTE_PATHS].filter((path) => path.endsWith('/cache'))).toHaveLength(1)
  })

  it('keeps the legacy action routes as compatible aliases with unchanged shapes', async () => {
    const core = createCore()
    const compose = await call(core, OLD_COMPOSE, { body: { agentName: NAME, cwd: PROJECT } })
    expect(compose.status).toBe(200)
    expect(Object.keys(compose.body as object).sort()).toEqual(['cwd', 'document'])

    const chain = await call(core, OLD_CHAIN, { body: { agentName: NAME, cwd: PROJECT } })
    expect(chain.status).toBe(200)
    expect(Object.keys(chain.body as object).sort()).toEqual(['cwd', 'exhausted', 'healthObservation', 'report'])

    const invalidate = await call(core, OLD_INVALIDATE, { body: {}, scanId: 5 })
    expect(invalidate.status).toBe(200)
    expect(invalidate.body).toEqual({ ok: true, scanId: 5 })

    // Legacy routes keep their existing envelopes; the new resource write routes
    // answer invalid-request (not 405) for a body without edits.
    const plan = await call(core, `${BASE}/plan`, { body: { edits: [], cwd: PROJECT } })
    expect(plan.status).toBe(200)
    expect(Object.keys(plan.body as object).sort()).toEqual(['cwd', 'plan'])
    const patchUnknown = await call(core, `${BASE}/agents/${PROVIDER}/${ORIGIN}/${NAME}`, {
      method: 'PATCH',
      body: { description: 'x' },
      search: cwdSearch(),
    })
    expect(patchUnknown.status).toBe(400)
    expect(errorCode(patchUnknown)).toBe('invalid-request')
  })

  it('keeps the single RPC namespace, the twenty legacy methods, the six resource-write methods, the two group-selection methods and the group-availability method', () => {
    expect(ENDPOINT_OPERATION_METHODS).toEqual([
      'snapshot',
      'registryView',
      'compose',
      'chain',
      'plan',
      'commit',
      'applyRegistryEdit',
      'invalidate',
      'promptPreview',
      'promptLineage',
      'listAgents',
      'listModels',
      'listAliases',
      'agentDetail',
      'modelDetail',
      'agentChunk',
      'modelChunk',
      'agentChunks',
      'modelChunks',
      'findings',
      'assemblies',
      'registryLayers',
      'planAgentWrite',
      'applyAgentWrite',
      'planModelWrite',
      'applyModelWrite',
      'planAliasWrite',
      'applyAliasWrite',
      'planGroupSelection',
      'applyGroupSelection',
      'applyGroupAvailability',
    ])
    expect(ENDPOINT_OPERATION_METHODS).toHaveLength(31)
    for (const restDerived of ['document', 'chainReport', 'promptPreviews', 'cache', 'agentDocument', 'chain-report', 'prompt-previews']) {
      expect(ENDPOINT_OPERATION_METHODS).not.toContain(restDerived)
    }
  })

  it('routes the new resources through the shared handler identity methods', async () => {
    const core = createCore()
    const handler = createControlHandler({ core })
    const detail = await handler.agentDetail(PROVIDER, ORIGIN, NAME, PROJECT)
    expect(detail.agentName).toBe(NAME)
    expect(detail.diagnostics).toEqual({ errors: 0, hints: 1 })
    expect(detail.framing).toEqual({ kind: 'fenced', opening: '---\n', closing: '---\n' })
    expect(detail.blocks.map((block) => [block.id, block.kind])).toEqual([['frontmatter', 'frontmatter'], ['prose', 'prose']])
    const chunks = await handler.agentChunks(PROVIDER, ORIGIN, NAME, PROJECT)
    expect(chunks).toEqual([{ slot: 0, text: 'Alpha body', etag: detail.chunks[0]?.etag }])
    expect(await handler.modelChunks('gpt5', PROJECT)).toEqual([])
    const chain = await handler.agentChainReport(PROVIDER, ORIGIN, NAME, PROJECT)
    expect(chain.exhausted).toBe(true)
    await expect(handler.agentChunks(PROVIDER, ORIGIN, 'ghost', PROJECT)).rejects.toMatchObject({ name: 'ResourceNotFoundError' })
    await expect(handler.agentChainReport(PROVIDER, 'built-in', NAME, PROJECT)).rejects.toMatchObject({ name: 'ResourceNotFoundError' })
    await expect(handler.agentPromptPreview(PROVIDER, ORIGIN, NAME, PROJECT)).rejects.toBeInstanceOf(EndpointUnavailableError)
  })
})
