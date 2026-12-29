import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  createControlHandler,
} from '../src/control/index.ts'
import { ENDPOINT_OPERATIONS } from '../src/control/client-contract/endpoint-operations.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createControlFixture } from './support/control-fixture.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { ControlDispatchInput, ControlDispatchResult } from '../src/dsh/host/index.ts'
import type { DocumentEdit, RegistryEdit, WritePlan, WriteReport } from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/rest-write-proj'
const HOME = '/rest-write-home'
const DOC_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n  kimi:\n    provider: moonshot\n    model: kimi-2\n    available: false\naliases:\n  smart: [gpt5]\n'
const fixture = createControlFixture({
  projectRoot: PROJECT,
  dshHome: HOME,
  docText: DOC_TEXT,
  registryText: REGISTRY_TEXT,
})
const { docPath: DOC, registryPath: REGISTRY, createCore } = fixture
const USER_REGISTRY = join(HOME, 'agents', 'registry.yaml')
const BASE = '/agent-atelier'
const AGENT_PATH = `${BASE}/agents/project-dsh/user/alpha`
const AGENT_WRITE_PLANS = `${AGENT_PATH}/write-plans`
const MODEL_PATH = `${BASE}/models/gpt5`
const MODEL_WRITE_PLANS = `${MODEL_PATH}/write-plans`
const ALIAS_PATH = `${BASE}/aliases/smart`
const ALIAS_WRITE_PLANS = `${ALIAS_PATH}/write-plans`
const JSON_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json',
  [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE,
}
const DESCRIPTION_EDIT: DocumentEdit = { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' }

interface CallOptions {
  readonly method?: string | undefined
  readonly body?: unknown
  readonly bodyText?: string | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly search?: URLSearchParams | undefined
}

function requestOf(core: InMemoryControlCore, pathname: string, options: CallOptions = {}): ControlDispatchInput {
  const method = options.method ?? (options.body === undefined && options.bodyText === undefined ? 'GET' : 'PATCH')
  const headers = options.headers ?? (method === 'GET' ? {} : JSON_HEADERS)
  return {
    control: core,
    method,
    pathname,
    search: options.search ?? new URLSearchParams(),
    headers,
    bodyText: options.bodyText ?? (options.body === undefined ? null : JSON.stringify(options.body)),
    scanId: 1,
  }
}

async function call(core: InMemoryControlCore, pathname: string, options: CallOptions = {}): Promise<ControlDispatchResult> {
  return await dispatchControlRequest(requestOf(core, pathname, options))
}

function cwdSearch(): URLSearchParams {
  return new URLSearchParams({ cwd: PROJECT })
}

function errorCode(result: ControlDispatchResult): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

function reportOf(result: ControlDispatchResult): WriteReport | undefined {
  return (result.body as { report?: WriteReport }).report
}

describe('REST resource write face (#261)', () => {
  it('serves write-plan resources as the bare WritePlan with strict cwd query and ignores any base', async () => {
    const core = createCore()
    const aliasEdit: readonly RegistryEdit[] = [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }]
    const response = await call(core, ALIAS_WRITE_PLANS, {
      method: 'POST',
      search: cwdSearch(),
      body: { edits: aliasEdit, base: 'ignored-by-the-plan' },
    })
    expect(response.status).toBe(200)
    expect(response.headers).toBeUndefined()
    const plan = response.body as WritePlan
    expect(Object.keys(plan).sort()).toEqual(['base', 'entries', 'rejections'])
    expect(plan.base).toMatch(/^wbase:v1:b3s:[A-Za-z0-9_-]{43}$/u)
    expect('cwd' in plan).toBe(false)
    expect(plan.entries).toHaveLength(1)
    expect(plan.entries[0]?.file).toBe(REGISTRY)
    expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)

    const agentResponse = await call(core, AGENT_WRITE_PLANS, {
      method: 'POST',
      search: cwdSearch(),
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(agentResponse.status).toBe(200)
    const agentPlan = agentResponse.body as WritePlan
    expect(agentPlan.base).toMatch(/^wbase:v1:/u)
    expect(agentPlan.entries[0]?.file).toBe(DOC)
    expect(core.files.get(DOC)).toBe(DOC_TEXT)

    const modelResponse = await call(core, MODEL_WRITE_PLANS, {
      method: 'POST',
      search: cwdSearch(),
      body: { edits: [{ kind: 'setAvailable', modelName: 'gpt5', available: false }] },
    })
    expect(modelResponse.status).toBe(200)
    expect(String((modelResponse.body as WritePlan).base)).toMatch(/^wbase:v1:/u)
  })

  it('soft-falls a malformed write-plan cwd to user-global and rejects unknown or duplicate query keys', async () => {
    const globalDoc = join(HOME, 'agents', 'global', 'global.agent.md')
    const globalCore = createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: {
        [join(PROJECT, '.git')]: '',
        [globalDoc]: '---\nname: Global\n---\nglobal body\n',
      },
    })
    const response = await call(globalCore, `${BASE}/agents/user-dsh/user/global/write-plans`, {
      method: 'POST',
      search: new URLSearchParams({ cwd: 'relative/path' }),
      body: { edits: [{ kind: 'setBlockText', agentName: 'global', blockId: 'prose', text: 'new body\n' }] },
    })
    expect(response.status).toBe(200)
    const plan = response.body as WritePlan
    expect(plan.entries[0]?.file).toBe(globalDoc)
    expect(globalCore.files.get(globalDoc)).toBe('---\nname: Global\n---\nglobal body\n')

    const core = createCore()
    const unknownKey = await call(core, ALIAS_WRITE_PLANS, {
      method: 'POST',
      search: new URLSearchParams({ cwd: PROJECT, extra: '1' }),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(unknownKey.status).toBe(400)
    expect(errorCode(unknownKey)).toBe('invalid-request')

    const duplicateCwd = await call(core, ALIAS_WRITE_PLANS, {
      method: 'POST',
      search: new URLSearchParams([['cwd', PROJECT], ['cwd', PROJECT]]),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(duplicateCwd.status).toBe(400)
    expect(errorCode(duplicateCwd)).toBe('invalid-request')
  })

  it('PATCHes an agent resource with a representation body, no wrapper, net-zero unchanged and no If-Match condition', async () => {
    const core = createCore()
    const response = await call(core, AGENT_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      headers: { ...JSON_HEADERS, 'if-match': '"ignored"' },
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(response.status).toBe(200)
    expect(response.headers).toBeUndefined()
    const body = response.body as Record<string, unknown>
    expect(body.cwd).toBeUndefined()
    expect(body.scope).toBeUndefined()
    expect(body.report).toBeUndefined()
    expect(body.unchanged).toBeUndefined()
    expect('body' in body).toBe(false)
    expect('digests' in body).toBe(false)
    expect(body).toMatchObject({
      agentName: 'alpha',
      description: 'second',
      providerId: 'project-dsh',
      origin: 'user',
      source: 'project-dsh',
    })
    expect(typeof body.entryETag).toBe('string')
    expect(Array.isArray(body.chunks)).toBe(true)
    expect(core.files.get(DOC)).toContain('description: second')

    const detail = await call(core, AGENT_PATH, { search: cwdSearch() })
    const detailBody = detail.body as Record<string, unknown>
    expect(detailBody.framing).toEqual({ kind: 'fenced', opening: '---\n', closing: '---\n' })
    expect(Array.isArray(detailBody.blocks)).toBe(true)
    expect('framing' in body).toBe(false)
    expect('blocks' in body).toBe(false)
    const { cwd: _cwd, scope: _scope, framing: _framing, blocks: _blocks, ...expected } = detailBody
    expect(body).toEqual(expected)

    const netZero = await call(core, AGENT_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(netZero.status).toBe(200)
    const netZeroBody = netZero.body as Record<string, unknown>
    expect(netZeroBody.unchanged).toBe(true)
    expect(netZeroBody).toMatchObject({ agentName: 'alpha', description: 'second' })
    expect(core.files.get(DOC)).toContain('description: second')
  })

  it('PATCH/POST/DELETE models and aliases with 200 / 201 / 204 and keeps the alias collection read', async () => {
    const core = createCore()
    const createModel = await call(core, `${BASE}/models/fresh`, {
      method: 'POST',
      search: cwdSearch(),
      body: { edits: [{ kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', source: 'project-dsh' }] },
    })
    expect(createModel.status).toBe(201)
    expect(createModel.body).toMatchObject({ modelName: 'fresh' })
    expect(core.files.get(REGISTRY)).toContain('fresh:')

    const patchModel = await call(core, `${BASE}/models/fresh`, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'setSysPrompt', modelName: 'fresh', sysPrompt: 'Hello' }] },
    })
    expect(patchModel.status).toBe(200)
    expect(core.files.get(REGISTRY)).toContain('sysPrompt: Hello')

    const deleteModel = await call(core, `${BASE}/models/fresh`, {
      method: 'DELETE',
      search: cwdSearch(),
      body: { edits: [{ kind: 'deleteModel', modelName: 'fresh' }] },
    })
    expect(deleteModel.status).toBe(204)
    expect(deleteModel.body).toBeUndefined()
    expect(deleteModel.headers).toBeUndefined()
    expect(core.files.get(REGISTRY)).not.toContain('fresh:')

    const createAlias = await call(core, `${BASE}/aliases/fast`, {
      method: 'POST',
      search: cwdSearch(),
      body: { edits: [{ kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' }] },
    })
    expect(createAlias.status).toBe(201)
    expect(createAlias.body).toMatchObject({ alias: 'fast', targets: ['gpt5'] })

    const patchAlias = await call(core, ALIAS_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(patchAlias.status).toBe(200)
    expect(patchAlias.body).toMatchObject({ alias: 'smart', targets: ['kimi'] })

    const deleteAlias = await call(core, ALIAS_PATH, {
      method: 'DELETE',
      search: cwdSearch(),
      body: { edits: [{ kind: 'deleteAlias', alias: 'smart' }] },
    })
    expect(deleteAlias.status).toBe(204)
    expect(core.files.get(REGISTRY)).not.toContain('smart:')

    const collection = await call(core, `${BASE}/aliases`, { search: cwdSearch() })
    expect(collection.status).toBe(200)
    const aliases = (collection.body as { aliases: { alias: string }[] }).aliases.map((alias) => alias.alias)
    expect(aliases).toContain('fast')
  })

  it('maps invalid-request, edit-rejected, stale-plan and write-stage failures with the frozen report/rejection rules', async () => {
    const core = createCore()
    const unknownModel = await call(core, `${BASE}/models/ghost`, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'setAvailable', modelName: 'ghost', available: false }] },
    })
    expect(unknownModel.status).toBe(400)
    expect(errorCode(unknownModel)).toBe('invalid-request')
    expect(reportOf(unknownModel)).toBeUndefined()

    const wrongIdentity = await call(core, `${BASE}/agents/project-dsh/built-in/alpha`, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(wrongIdentity.status).toBe(400)
    expect(errorCode(wrongIdentity)).toBe('invalid-request')

    const rejected = await call(core, ALIAS_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'ghost' }] },
    })
    expect(rejected.status).toBe(400)
    expect(errorCode(rejected)).toBe('edit-rejected')
    const rejectedBody = rejected.body as { rejections?: unknown[]; report?: unknown }
    expect(rejectedBody.rejections).toHaveLength(1)
    expect(rejectedBody.report).toBeUndefined()
    expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)

    const planResponse = await call(core, ALIAS_WRITE_PLANS, {
      method: 'POST',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    const base = (planResponse.body as WritePlan).base
    const external = REGISTRY_TEXT + '\n'
    core.files.set(REGISTRY, external)
    const stale = await call(core, ALIAS_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }], base },
    })
    expect(stale.status).toBe(409)
    expect(errorCode(stale)).toBe('stale-plan')
    expect(reportOf(stale)).toBeUndefined()
    expect(core.files.get(REGISTRY)).toBe(external)

    const withoutSmart = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n'
    core.files.set(REGISTRY, withoutSmart)
    const staleFirst = await call(core, ALIAS_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }], base },
    })
    expect(staleFirst.status).toBe(409)
    expect(errorCode(staleFirst)).toBe('stale-plan')
    const rejectedWithoutBase = await call(core, ALIAS_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(rejectedWithoutBase.status).toBe(400)
    expect(errorCode(rejectedWithoutBase)).toBe('edit-rejected')
    expect(core.files.get(REGISTRY)).toBe(withoutSmart)
  })

  it('carries the full WriteReport on write-stage failures and keeps digest failures report-free', async () => {
    const conflictReport: WriteReport = {
      results: [{ ok: false, file: DOC, code: 'conflict', message: 'file changed on disk since it was composed' }],
      digests: [],
    }
    const conflictCore = {
      ...createCore(),
      applyResourcePlan: async () => ({ kind: 'report', report: conflictReport }),
    } as InMemoryControlCore
    const conflict = await call(conflictCore, AGENT_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(conflict.status).toBe(409)
    expect(errorCode(conflict)).toBe('conflict')
    expect(reportOf(conflict)).toEqual(conflictReport)

    const partialCore = createCore()
    const originalRename = partialCore.fileSystem.renameFile.bind(partialCore.fileSystem)
    vi.spyOn(partialCore.fileSystem, 'renameFile').mockImplementation(async (from, to) => {
      if (to === USER_REGISTRY) throw new Error('disk full')
      await originalRename(from, to)
    })
    const partial = await call(partialCore, MODEL_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: {
        edits: [
          { kind: 'addModel', modelName: 'gpt5', provider: 'vendor', model: 'm', source: 'user-dsh' },
          { kind: 'setAvailable', modelName: 'gpt5', available: false },
        ],
      },
    })
    expect(partial.status).toBe(500)
    expect(errorCode(partial)).toBe('internal')
    const partialReport = reportOf(partial)
    expect(partialReport?.results.some((row) => row.ok)).toBe(true)
    expect(partialReport?.results.some((row) => !row.ok && row.code === 'io-error')).toBe(true)
    expect(partialCore.files.get(REGISTRY)).toContain('available: false')
    expect(partialCore.files.has(USER_REGISTRY)).toBe(false)

    const digestCore = {
      ...createCore(),
      applyResourcePlan: async () => { throw new Error('post-write digest read failed') },
    } as InMemoryControlCore
    const digestFailure = await call(digestCore, AGENT_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(digestFailure.status).toBe(500)
    expect(errorCode(digestFailure)).toBe('internal')
    expect(reportOf(digestFailure)).toBeUndefined()
  })

  it('enforces marker, content-type and body fences on every new write route and advertises Allow', async () => {
    const core = createCore()
    const cases: readonly (readonly [string, string, string, CallOptions])[] = [
      [AGENT_PATH, 'POST', 'GET, PATCH', { body: { edits: [DESCRIPTION_EDIT] } }],
      [MODEL_PATH, 'PUT', 'GET, PATCH, POST, DELETE', { body: { edits: [{ kind: 'deleteModel', modelName: 'kimi' }] } }],
      [ALIAS_PATH, 'GET', 'PATCH, POST, DELETE', {}],
      [AGENT_WRITE_PLANS, 'GET', 'POST', {}],
    ]
    for (const [pathname, method, allow, options] of cases) {
      const result = await call(core, pathname, { ...options, method, search: cwdSearch(), headers: {} })
      expect(result.status, `${method} ${pathname}`).toBe(405)
      expect(result.headers?.allow, `${method} ${pathname}`).toBe(allow)
    }

    const noMarker = await call(core, AGENT_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      headers: { 'content-type': 'application/json' },
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(noMarker.status).toBe(403)
    expect(errorCode(noMarker)).toBe('forbidden')

    const noContentType = await call(core, AGENT_PATH, {
      method: 'PATCH',
      search: cwdSearch(),
      headers: { [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE },
      body: { edits: [DESCRIPTION_EDIT] },
    })
    expect(noContentType.status).toBe(415)
    expect(errorCode(noContentType)).toBe('unsupported-media-type')

    for (const [pathname, method] of [[AGENT_PATH, 'PATCH'], [MODEL_PATH, 'DELETE'], [ALIAS_PATH, 'PATCH'], [AGENT_WRITE_PLANS, 'POST']] as const) {
      const missingBody = await call(core, pathname, {
        method,
        search: cwdSearch(),
        headers: JSON_HEADERS,
      })
      expect(missingBody.status, `${method} ${pathname}`).toBe(400)
      expect(errorCode(missingBody)).toBe('invalid-request')
    }
    for (const [pathname, method] of [[AGENT_WRITE_PLANS, 'POST'], [AGENT_PATH, 'PATCH'], [MODEL_PATH, 'DELETE']] as const) {
      const deletedWithoutMarker = await call(core, pathname, {
        method,
        search: cwdSearch(),
        headers: { 'content-type': 'application/json' },
        body: { edits: [] },
      })
      expect(deletedWithoutMarker.status).toBe(403)
    }
  })

  it('decodes percent-encoded path segments, rejects malformed ones, and the HTTP client encodes segments', async () => {
    const core = createCore()
    const encodedAlias = await call(core, `${BASE}/aliases/sm%61rt`, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(encodedAlias.status).toBe(200)
    expect(core.files.get(REGISTRY)).toContain('smart: [kimi]')

    const malformed = await call(core, `${BASE}/aliases/sm%ZZ`, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(malformed.status).toBe(400)
    expect(errorCode(malformed)).toBe('invalid-request')

    const encodedSlash = await call(core, `${BASE}/aliases/smart%2Fextra`, {
      method: 'PATCH',
      search: cwdSearch(),
      body: { edits: [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }] },
    })
    expect(encodedSlash.status).toBe(400)
    expect(errorCode(encodedSlash)).toBe('invalid-request')

    const seen: string[] = []
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      seen.push(url.pathname)
      return new Response(JSON.stringify({
        modelName: 'a b',
        provider: 'openai',
        model: 'm',
        available: false,
        source: 'project-dsh',
        path: '/project/.dsh/agents/registry.yaml',
        entryETag: null,
        chunks: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: fakeFetch, cwd: PROJECT })
    await http.applyModelWrite('a b', [{ kind: 'setAvailable', modelName: 'a b', available: false }])
    expect(seen[0]).toBe('/agent-atelier/models/a%20b')
  })

  it('accepts a body cwd fallback on resource writes when the strict query omits it', async () => {
    const core = createCore()
    const response = await call(core, AGENT_PATH, {
      method: 'PATCH',
      body: { edits: [DESCRIPTION_EDIT], cwd: PROJECT },
    })
    expect(response.status).toBe(200)
    expect(core.files.get(DOC)).toContain('description: second')
  })

  it('exposes the RPC resource write methods with plan base, apply digests and mapped RemoteErrors', async () => {
    expect(ENDPOINT_OPERATIONS.planAgentWrite.parameters.map((parameter) => parameter.name)).toEqual([
      'providerId',
      'origin',
      'agentName',
      'edits',
      'cwd',
    ])
    expect(ENDPOINT_OPERATIONS.applyAgentWrite.parameters.map((parameter) => parameter.name)).toEqual([
      'providerId',
      'origin',
      'agentName',
      'edits',
      'base',
      'cwd',
    ])
    expect(ENDPOINT_OPERATIONS.planModelWrite.parameters.map((parameter) => parameter.name)).toEqual(['modelName', 'edits', 'cwd'])
    expect(ENDPOINT_OPERATIONS.applyModelWrite.parameters.map((parameter) => parameter.name)).toEqual(['modelName', 'edits', 'base', 'cwd'])
    expect(ENDPOINT_OPERATIONS.planAliasWrite.parameters.map((parameter) => parameter.name)).toEqual(['alias', 'edits', 'cwd'])
    expect(ENDPOINT_OPERATIONS.applyAliasWrite.parameters.map((parameter) => parameter.name)).toEqual(['alias', 'edits', 'base', 'cwd'])

    const core = createCore()
    const service = createHostEndpoint(createControlHandler({ core })).service
    const planned = await service.planAgentWrite('project-dsh', 'user', 'alpha', [DESCRIPTION_EDIT], PROJECT)
    expect(planned).toMatchObject({ cwd: PROJECT, plan: { rejections: [] } })
    expect(planned.plan.base).toMatch(/^wbase:v1:b3s:/u)
    const applied = await service.applyAgentWrite('project-dsh', 'user', 'alpha', [DESCRIPTION_EDIT], planned.plan.base, PROJECT)
    expect(applied.cwd).toBe(PROJECT)
    expect(applied.report.results).toEqual([{ ok: true, file: DOC, editIndices: [0] }])
    expect(applied.report.digests.map((digest) => digest.resourceId)).toEqual(['agent:alpha'])
    expect(applied.resource).toMatchObject({
      agentName: 'alpha',
      name: 'Alpha',
      description: 'second',
      providerId: 'project-dsh',
      origin: 'user',
      source: 'project-dsh',
      diagnostics: { errors: 0, hints: expect.any(Number) },
    })
    expect(applied.resource.diagnostics).toEqual(
      (await core.listAgents({ cwd: PROJECT })).agents.find((agent) => agent.agentName === 'alpha')?.diagnostics,
    )
    expect('body' in applied.resource).toBe(false)
    expect('framing' in applied.resource).toBe(false)
    expect('blocks' in applied.resource).toBe(false)
    expect('cwd' in applied.resource).toBe(false)
    expect('scope' in applied.resource).toBe(false)
    expect(applied.resource.entryETag).toBe(applied.report.digests[0]?.entryETag)
    expect(applied.resource.chunks).toEqual(applied.report.digests[0]?.chunks)

    const modelApplied = await service.applyModelWrite('gpt5', [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }], undefined, PROJECT)
    expect(modelApplied.report.digests).toEqual([])
    expect(modelApplied.resource).toMatchObject({ modelName: 'gpt5', modelGroup: 'team', available: true })
    expect('sysPrompt' in (modelApplied.resource ?? {})).toBe(false)
    expect(modelApplied.resource?.entryETag).toBeNull()
    expect(modelApplied.resource?.chunks).toEqual([])

    const deleted = await service.applyModelWrite('kimi', [{ kind: 'deleteModel', modelName: 'kimi' }], undefined, PROJECT)
    expect(deleted.report.digests).toEqual([])
    expect(deleted.resource).toBeUndefined()

    const aliasApplied = await service.applyAliasWrite('smart', [{ kind: 'remapAlias', alias: 'smart', target: 'gpt5' }], undefined, PROJECT)
    expect(aliasApplied.report.digests).toEqual([])
    expect(aliasApplied.resource).toMatchObject({ alias: 'smart', targets: ['gpt5'] })

    const missingCore = {
      ...createCore(),
      applyResourcePlan: async () => ({ kind: 'report', report: { results: [{ ok: true, file: DOC }], digests: [] } }),
    } as InMemoryControlCore
    const missingService = createHostEndpoint(createControlHandler({ core: missingCore })).service
    const missingError = await missingService.applyAgentWrite('project-dsh', 'user', 'alpha', [DESCRIPTION_EDIT], undefined, PROJECT)
      .catch((error: unknown) => error) as { code?: string; details?: { cwd?: string; report?: unknown; resource?: unknown } }
    expect(missingError).toMatchObject({ code: 'agent-atelier/internal', details: { cwd: PROJECT } })
    expect(missingError.details?.report).toBeUndefined()
    expect(missingError.details?.resource).toBeUndefined()

    await expect(service.applyAgentWrite('project-dsh', 'user', 'alpha', [DESCRIPTION_EDIT], 'stale', PROJECT))
      .rejects.toMatchObject({ code: 'agent-atelier/stale-plan', message: 'the write plan base does not match the current read set', details: { cwd: PROJECT } })
    await expect(service.applyAliasWrite('smart', [{ kind: 'remapAlias', alias: 'smart', target: 'ghost' }], undefined, PROJECT))
      .rejects.toMatchObject({ code: 'agent-atelier/edit-rejected', details: { cwd: PROJECT, rejections: [expect.any(Object)] } })
    await expect(service.planModelWrite('ghost', [{ kind: 'setAvailable', modelName: 'ghost', available: false }], PROJECT))
      .rejects.toMatchObject({ code: 'agent-atelier/invalid-request', details: { cwd: PROJECT } })

    const digestCore = {
      ...createCore(),
      applyResourcePlan: async () => { throw new Error('post-write digest read failed') },
    } as InMemoryControlCore
    const digestService = createHostEndpoint(createControlHandler({ core: digestCore })).service
    await expect(digestService.applyAgentWrite('project-dsh', 'user', 'alpha', [DESCRIPTION_EDIT], undefined, PROJECT))
      .rejects.toMatchObject({ code: 'agent-atelier/internal', details: { cwd: PROJECT } })
    const failure = await digestService.applyAgentWrite('project-dsh', 'user', 'alpha', [DESCRIPTION_EDIT], undefined, PROJECT).catch((error: unknown) => error) as { details?: { report?: unknown } }
    expect(failure.details?.report).toBeUndefined()
  })
})
