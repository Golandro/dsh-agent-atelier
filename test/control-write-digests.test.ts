import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { promptDigestsOf } from '../src/catalog/digest.ts'
import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  ControlClientError,
  createControlHandler,
  createHttpControlClient,
} from '../src/control/index.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { TypertCodec } from '@deepseek-ai/dsh-typert-protocol'
import type { WriteReportDigest } from '../src/contract/index.ts'
import type { WriteReport } from '../src/control/index.ts'

const PROJECT = '/digest-proj'
const DSH_HOME = '/digest-home'
const AGENTS_DIR = join(PROJECT, '.dsh', 'agents')
const REGISTRY = join(AGENTS_DIR, 'registry.yaml')
const ALPHA_DOC = join(AGENTS_DIR, 'alpha', 'alpha.agent.md')
const BETA_DOC = join(AGENTS_DIR, 'beta', 'beta.agent.md')
const EMPTY_DOC = join(AGENTS_DIR, 'empty', 'empty.agent.md')

const ALPHA_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const BETA_TEXT = '---\nname: Beta\ndescription: first\n---\nBeta body\n'
const EMPTY_TEXT = '---\nname: Empty\ndescription: empty\n---\n'
const REGISTRY_TEXT = [
  'models:',
  '  gpt5:',
  '    provider: openai',
  '    model: gpt-5',
  '    sysPrompt: Talk.',
  '  bare:',
  '    provider: openai',
  '    model: gpt-bare',
  'aliases:',
  '  smart: [gpt5]',
].join('\n') + '\n'

const JSON_HEADERS = { 'content-type': 'application/json', [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE }

const fixture = createControlFixture({
  projectRoot: PROJECT,
  dshHome: DSH_HOME,
  docText: ALPHA_TEXT,
  registryText: REGISTRY_TEXT,
  extraFiles: {
    [BETA_DOC]: BETA_TEXT,
    [EMPTY_DOC]: EMPTY_TEXT,
  },
})

function agentDigest(name: string, body: string): WriteReportDigest {
  const digests = promptDigestsOf(body)
  return {
    resourceId: `agent:${name}`,
    entryETag: digests.entryETag,
    chunks: digests.chunks.map((chunk) => ({ slot: chunk.slot, etag: chunk.etag })),
  }
}

function modelDigest(name: string, sysPrompt: string | null): WriteReportDigest {
  if (sysPrompt === null) return { resourceId: `model:${name}`, entryETag: null, chunks: [] }
  const digests = promptDigestsOf(sysPrompt)
  return {
    resourceId: `model:${name}`,
    entryETag: digests.entryETag,
    chunks: digests.chunks.map((chunk) => ({ slot: chunk.slot, etag: chunk.etag })),
  }
}

async function callLegacy(core: ReturnType<typeof fixture.createCore>, pathname: string, body: unknown) {
  return await dispatchControlRequest({
    control: core,
    method: 'POST',
    pathname,
    search: new URLSearchParams(),
    headers: JSON_HEADERS,
    bodyText: JSON.stringify(body),
    scanId: 1,
  })
}

function encoderOf(codec: TypertCodec): (value: unknown) => unknown {
  if (codec.mode !== 'strict') throw new Error('expected a strict codec')
  const encode = codec.encode
  if (encode === undefined) throw new Error('expected a strict result codec with encode')
  return (value) => encode(value, () => null)
}

describe('WriteReport.digests on the write face', () => {
  it('maps a multi-agent commit to sorted digests, including an empty-body agent', async () => {
    const core = fixture.createCore()
    const betaDoc = await core.compose('beta', { cwd: PROJECT })
    const alphaDoc = await core.compose('alpha', { cwd: PROJECT })
    const emptyDoc = await core.compose('empty', { cwd: PROJECT })
    const plan = {
      entries: [
        ...core.plan(betaDoc, [{ kind: 'setBlockText', agentName: 'beta', blockId: 'prose', text: 'Beta changed\n' }]).entries,
        ...core.plan(alphaDoc, [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' }]).entries,
        ...core.plan(emptyDoc, [{ kind: 'setFrontmatterField', agentName: 'empty', field: 'description', value: 'next' }]).entries,
      ],
      rejections: [],
    }

    expect(plan.entries.map((entry) => entry.agentName)).toEqual(['beta', 'alpha', 'empty'])
    expect(plan.entries.every((entry) => !('digests' in entry))).toBe(true)
    const report = await core.commit(plan, { cwd: PROJECT })
    expect(report.results.every((result) => result.ok)).toBe(true)
    expect(report.digests).toEqual([
      agentDigest('alpha', 'Alpha changed'),
      agentDigest('beta', 'Beta changed'),
      agentDigest('empty', ''),
    ])
    expect(report.digests[2]?.chunks).toHaveLength(1)
    expect(report.digests[2]?.chunks[0]?.etag).not.toBe(report.digests[2]?.entryETag)
  })

  it('derives resource representations and digests from one same-source post-write read', async () => {
    const core = fixture.createCore()
    const agentApplied = await core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' }],
    }, { cwd: PROJECT })
    expect(agentApplied.kind).toBe('report')
    if (agentApplied.kind !== 'report') return
    const agents = await core.listAgents({ cwd: PROJECT })
    expect(agentApplied.resource).toEqual(agents.agents.find((agent) => agent.agentName === 'alpha'))
    expect(agentApplied.resource).toMatchObject({ diagnostics: { errors: 0, hints: expect.any(Number) } })
    if (agentApplied.resource === undefined || !('agentName' in agentApplied.resource)) throw new Error('expected an agent representation')
    expect(agentApplied.resource.entryETag).toBe(agentApplied.report.digests[0]?.entryETag)
    expect(agentApplied.resource.chunks).toEqual(agentApplied.report.digests[0]?.chunks)
    expect(agentApplied.resource).not.toHaveProperty('body')
    expect(agentApplied.resource).not.toHaveProperty('framing')
    expect(agentApplied.resource).not.toHaveProperty('blocks')

    const modelApplied = await core.applyResourcePlan({
      resource: { kind: 'model', name: 'gpt5' },
      edits: [{ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Fresh prompt.' }],
    }, { cwd: PROJECT })
    expect(modelApplied.kind).toBe('report')
    if (modelApplied.kind !== 'report') return
    const models = await core.listModels({ cwd: PROJECT })
    expect(modelApplied.resource).toEqual(models.models.find((model) => model.modelName === 'gpt5'))
    if (modelApplied.resource === undefined || !('modelName' in modelApplied.resource)) throw new Error('expected a model representation')
    expect(modelApplied.resource.entryETag).toBe(modelApplied.report.digests[0]?.entryETag)
    expect(modelApplied.resource.chunks).toEqual(modelApplied.report.digests[0]?.chunks)
    expect(modelApplied.resource).not.toHaveProperty('sysPrompt')

    const groupApplied = await core.applyResourcePlan({
      resource: { kind: 'model', name: 'gpt5' },
      edits: [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'fast' }],
    }, { cwd: PROJECT })
    expect(groupApplied.kind).toBe('report')
    if (groupApplied.kind !== 'report') return
    expect(groupApplied.report.digests).toEqual([])
    expect(groupApplied.resource).toMatchObject({ modelName: 'gpt5', modelGroup: 'fast' })

    const aliasApplied = await core.applyResourcePlan({
      resource: { kind: 'alias', name: 'smart' },
      edits: [{ kind: 'remapAlias', alias: 'smart', target: 'bare' }],
    }, { cwd: PROJECT })
    expect(aliasApplied.kind).toBe('report')
    if (aliasApplied.kind !== 'report') return
    expect(aliasApplied.report.digests).toEqual([])
    expect(aliasApplied.resource).toMatchObject({ alias: 'smart', targets: ['bare'] })
  })
  it('lists only successful agents on a partial failure and no digests when every write fails', async () => {
    const core = fixture.createCore()
    const alphaDoc = await core.compose('alpha', { cwd: PROJECT })
    const betaDoc = await core.compose('beta', { cwd: PROJECT })
    const plan = {
      entries: [
        ...core.plan(alphaDoc, [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' }]).entries,
        ...core.plan(betaDoc, [{ kind: 'setBlockText', agentName: 'beta', blockId: 'prose', text: 'Beta changed\n' }]).entries,
      ],
      rejections: [],
    }
    core.files.set(BETA_DOC, 'changed on disk\n')
    const partial = await core.commit(plan, { cwd: PROJECT })
    expect(partial.results).toEqual([
      { ok: true, file: ALPHA_DOC },
      { ok: false, file: BETA_DOC, code: 'conflict', message: expect.any(String), messageKey: 'diagnostic.write.conflict.changedOnDisk', params: { file: BETA_DOC } },
    ])
    expect(partial.digests).toEqual([agentDigest('alpha', 'Alpha changed')])

    const failedCore = fixture.createCore()
    const failedBase = await failedCore.compose('beta', { cwd: PROJECT })
    const failedPlan = failedCore.plan(failedBase, [
      { kind: 'setBlockText', agentName: 'beta', blockId: 'prose', text: 'Beta changed\n' },
    ])
    failedCore.files.set(BETA_DOC, 'changed on disk\n')
    const failed = await failedCore.commit(failedPlan, { cwd: PROJECT })
    expect(failed.results[0]?.ok).toBe(false)
    expect(failed.digests).toEqual([])
  })

  it('produces digests only for prompt-affecting registry edits and null-ETag model boundaries', async () => {
    const core = fixture.createCore()

    const setPrompt = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'New prompt.' }, { cwd: PROJECT })
    expect(setPrompt.results).toEqual([{ ok: true, file: REGISTRY }])
    expect(setPrompt.digests).toEqual([modelDigest('gpt5', 'New prompt.')])

    const cleared = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: '' }, { cwd: PROJECT })
    expect(cleared.results[0]?.ok).toBe(true)
    expect(cleared.digests).toEqual([modelDigest('gpt5', null)])

    const added = await core.applyRegistryEdit({
      kind: 'addModel', modelName: 'added', provider: 'openai', model: 'gpt-added', sysPrompt: 'Added.', source: 'project-dsh',
    }, { cwd: PROJECT })
    expect(added.digests).toEqual([modelDigest('added', 'Added.')])

    const blank = await core.applyRegistryEdit({
      kind: 'addModel', modelName: 'blank', provider: 'openai', model: 'gpt-blank', source: 'project-dsh',
    }, { cwd: PROJECT })
    expect(blank.digests).toEqual([modelDigest('blank', null)])

    const emptyPrompt = await core.applyRegistryEdit({
      kind: 'addModel', modelName: 'empty-prompt', provider: 'openai', model: 'gpt-empty', sysPrompt: '', source: 'project-dsh',
    }, { cwd: PROJECT })
    expect(emptyPrompt.digests).toEqual([modelDigest('empty-prompt', null)])

    const noPromptEdit = await core.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false }, { cwd: PROJECT })
    expect(noPromptEdit.digests).toEqual([])
    const aliasAdd = await core.applyRegistryEdit({ kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' }, { cwd: PROJECT })
    expect(aliasAdd.digests).toEqual([])
    const aliasRemap = await core.applyRegistryEdit({ kind: 'remapAlias', alias: 'smart', target: 'bare' }, { cwd: PROJECT })
    expect(aliasRemap.digests).toEqual([])
    const aliasDelete = await core.applyRegistryEdit({ kind: 'deleteAlias', alias: 'fast' }, { cwd: PROJECT })
    expect(aliasDelete.digests).toEqual([])
    const modelDelete = await core.applyRegistryEdit({ kind: 'deleteModel', modelName: 'bare' }, { cwd: PROJECT })
    expect(modelDelete.results[0]?.ok).toBe(true)
    expect(modelDelete.digests).toEqual([])
    const refused = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'ghost', sysPrompt: 'x' }, { cwd: PROJECT })
    expect(refused.results[0]?.ok).toBe(false)
    expect(refused.digests).toEqual([])
  })

  it('keeps /plan free of digest metadata and keeps legacy write envelopes report-only', async () => {
    const core = fixture.createCore()
    const planned = await callLegacy(core, '/agent-atelier/plan', {
      edits: [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' }],
      cwd: PROJECT,
    })
    expect(planned.status).toBe(200)
    expect(Object.keys(planned.body as object).sort()).toEqual(['cwd', 'plan'])
    const plan = (planned.body as { plan: { entries: Record<string, unknown>[] } }).plan
    expect(Object.keys(plan).sort()).toEqual(['entries', 'rejections'])
    expect(plan.entries[0]?.agentName).toBe('alpha')
    expect(plan.entries[0] !== undefined && 'digests' in plan.entries[0]).toBe(false)
    expect(JSON.stringify(planned.body)).not.toContain('"digests"')

    const committed = await callLegacy(core, '/agent-atelier/commit', {
      edits: [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' }],
      cwd: PROJECT,
    })
    expect(committed.status).toBe(200)
    expect(committed.headers).toBeUndefined()
    expect(Object.keys(committed.body as object).sort()).toEqual(['cwd', 'report'])
    const report = (committed.body as { report: WriteReport }).report
    expect(Object.keys(report).sort()).toEqual(['digests', 'results'])
    expect(report.digests).toEqual([agentDigest('alpha', 'Alpha changed')])
    expect(committed.headers?.etag).toBeUndefined()
    expect(JSON.stringify(committed.body)).not.toContain('"token"')
    expect(JSON.stringify(committed.body)).not.toContain('"snapshot"')

    const registry = await callLegacy(core, '/agent-atelier/registry', {
      edit: { kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Legacy prompt.' },
      cwd: PROJECT,
    })
    expect(registry.status).toBe(200)
    expect(registry.headers).toBeUndefined()
    expect(Object.keys(registry.body as object).sort()).toEqual(['cwd', 'report'])
    expect((registry.body as { report: WriteReport }).report.digests).toEqual([modelDigest('gpt5', 'Legacy prompt.')])

    const missing = await callLegacy(core, '/agent-atelier/registry', {
      edit: { kind: 'setSysPrompt', modelName: 'ghost', sysPrompt: 'x' },
      cwd: PROJECT,
    })
    expect(missing.status).toBe(404)
    expect(missing.headers).toBeUndefined()
    expect(Object.keys(missing.body as object).sort()).toEqual(['cwd', 'error', 'report'])
    expect((missing.body as { report: WriteReport }).report.digests).toEqual([])
  })

  it('validates required digests in the RPC result codec and carries them on RPC writes', async () => {
    const core = fixture.createCore()
    const endpoint = createHostEndpoint(createControlHandler({ core }))
    const committed = await endpoint.service.commit([
      { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Rpc changed\n' },
    ], PROJECT, undefined)
    expect(committed.cwd).toBe(PROJECT)
    expect(committed.report.digests).toEqual([agentDigest('alpha', 'Rpc changed')])
    const applied = await endpoint.service.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Rpc prompt.' }, PROJECT, undefined)
    expect(applied.report.digests).toEqual([modelDigest('gpt5', 'Rpc prompt.')])

    const descriptor = endpoint.contribution.invocations.find((candidate) => candidate.method === 'commit')
    if (descriptor === undefined) throw new Error('missing commit descriptor')
    const parseResult = encoderOf(descriptor.result)
    expect(parseResult(committed)).toBe(committed)
    expect(() => parseResult({ cwd: PROJECT, report: { results: [] } })).toThrow(TypeError)
    expect(() => parseResult({
      cwd: PROJECT,
      report: { results: [], digests: [{ resourceId: 'agent:a', entryETag: null, chunks: [{ slot: 0, etag: 'b3s:x' }] }] },
    })).toThrow(TypeError)
    expect(() => parseResult({
      cwd: PROJECT,
      report: { results: [], digests: [
        { resourceId: 'model:b', entryETag: 'b3s:b', chunks: [{ slot: 0, etag: 'b3s:b0' }] },
        { resourceId: 'agent:a', entryETag: 'b3s:a', chunks: [{ slot: 0, etag: 'b3s:a0' }] },
      ] },
    })).toThrow(TypeError)
    expect(() => parseResult({
      cwd: PROJECT,
      report: { results: [], digests: [{ resourceId: 'agent:a', entryETag: 'b3s:a', chunks: [
        { slot: 1, etag: 'b3s:a1' },
        { slot: 0, etag: 'b3s:a0' },
      ] }] },
    })).toThrow(TypeError)
  })

  it('passes digested reports opaquely through the HTTP adapter and rejects a missing digests field', async () => {
    const serverDigests = [{ resourceId: 'agent:custom', entryETag: 'b3s:opaque-entry', chunks: [{ slot: 0, etag: 'b3s:opaque-chunk' }] }]
    const fetchOk: typeof fetch = async () => new Response(JSON.stringify({
      cwd: PROJECT,
      report: { results: [{ ok: true, file: REGISTRY }], digests: serverDigests },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
    const client = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: fetchOk, cwd: PROJECT })
    const report = await client.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false })
    expect(report.digests).toEqual(serverDigests)

    const fetchMissing: typeof fetch = async () => new Response(JSON.stringify({
      cwd: PROJECT,
      report: { results: [{ ok: true, file: REGISTRY }] },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
    const badClient = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: fetchMissing, cwd: PROJECT })
    await expect(badClient.commit([])).rejects.toMatchObject({ status: 500, code: 'internal' })
    await expect(badClient.commit([])).rejects.toBeInstanceOf(ControlClientError)
  })
})
