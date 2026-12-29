import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

import { createControlHandler, createMemoryControlClient } from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { CONTROL_BASE_PATH, dispatchControlRequest } from '../src/dsh/host/wire.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { AgentAtelierRpcRemote, RpcControlResult } from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'
import type { ControlDispatchResult } from '../src/dsh/host/wire.ts'
import type { HostEndpointService } from '../src/dsh/host/endpoint.ts'

const PROJECT = '/res-proj'
const HOME = '/res-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const USER_AGENTS = join(HOME, 'agents')
const REGISTRY = join(AGENTS, 'registry.yaml')
const USER_REGISTRY = join(USER_AGENTS, 'registry.yaml')
const ALPHA_DOC = join(AGENTS, 'alpha', 'alpha.agent.md')
const BETA_DOC = join(USER_AGENTS, 'beta', 'beta.agent.md')

const REGISTRY_TEXT = [
  'models:',
  '  chat:',
  '    provider: openai',
  '    model: gpt-5',
  '    sysPrompt: "system prompt\\nline two"',
  '  empty:',
  '    provider: openai',
  '    model: gpt-4o-mini',
  '    sysPrompt: ""',
  '  no-prompt:',
  '    provider: vendor',
  '    model: retired',
  '  shared:',
  '    provider: openai',
  '    model: gpt-4o',
  '    sysPrompt: project prompt',
  'aliases:',
  '  smart: [chat, no-prompt]',
  '  other: [empty]',
].join('\n')

const USER_REGISTRY_TEXT = [
  'models:',
  '  shared:',
  '    provider: openai',
  '    model: gpt-4o-mini',
  '    sysPrompt: user prompt',
].join('\n')

function createCore(): InMemoryControlCore {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [REGISTRY]: REGISTRY_TEXT,
      [USER_REGISTRY]: USER_REGISTRY_TEXT,
      [ALPHA_DOC]: '---\nname: Alpha\nmodelOrder: [smart]\n---\nAlpha body\n',
      [BETA_DOC]: '---\nname: Beta\nmodelOrder: [other]\n---\nBeta body\n',
    },
  })
}

async function read(
  core: InMemoryControlCore,
  pathname: string,
  options: { readonly search?: URLSearchParams | Record<string, string>; readonly headers?: Record<string, string>; readonly method?: string } = {},
): Promise<ControlDispatchResult> {
  return await dispatchControlRequest({
    control: core,
    method: options.method ?? 'GET',
    pathname,
    search: options.search instanceof URLSearchParams ? options.search : new URLSearchParams(options.search ?? {}),
    headers: options.headers ?? {},
    bodyText: null,
    scanId: 1,
  })
}

function errorCode(result: ControlDispatchResult): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

interface FailureLike { readonly code: string; readonly message: string; readonly details?: unknown }
function isFailureLike(value: unknown): value is FailureLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { code?: unknown }).code === 'string'
    && typeof (value as { message?: unknown }).message === 'string'
}

function rpcRemoteOf(service: HostEndpointService): AgentAtelierRpcRemote {
  const wrap = async <T>(run: () => Promise<T>): Promise<RpcControlResult<T>> => {
    try {
      return { ok: true, value: await run() }
    } catch (error) {
      if (isFailureLike(error)) return { ok: false, error: { code: error.code, message: error.message, details: error.details } }
      throw error
    }
  }
  return {
    'agent-atelier': {
      snapshot: (cwd, signal) => wrap(() => service.snapshot(cwd, signal)),
      registryView: (space, kind, text, onlyIssues, sort, direction, cwd, signal) =>
        wrap(() => service.registryView(space, kind, text, onlyIssues, sort, direction, cwd, signal)),
      compose: (agentName, cwd, signal) => wrap(() => service.compose(agentName, cwd, signal)),
      chain: (agentName, cwd, signal) => wrap(() => service.chain(agentName, cwd, signal)),
      agentChainReport: (providerId, origin, agentName, cwd, signal) =>
        wrap(() => service.agentChainReport(providerId, origin, agentName, cwd, signal)),
      plan: (edits, cwd, signal) => wrap(() => service.plan(edits, cwd, signal)),
      commit: (edits, cwd, signal) => wrap(() => service.commit(edits, cwd, signal)),
      applyRegistryEdit: (edit, cwd, signal) => wrap(() => service.applyRegistryEdit(edit, cwd, signal)),
      invalidate: (cwd, signal) => wrap(() => service.invalidate(cwd, signal)),
      promptPreview: (agentName, cwd, signal) => wrap(() => service.promptPreview(agentName, cwd, signal)),
      agentPromptPreview: (providerId, origin, agentName, cwd, signal) =>
        wrap(() => service.agentPromptPreview(providerId, origin, agentName, cwd, signal)),
      promptLineage: (cwd, signal) => wrap(() => service.promptLineage(cwd, signal)),
      listAgents: (cwd, signal) => wrap(() => service.listAgents(cwd, signal)),
      listModels: (cwd, signal) => wrap(() => service.listModels(cwd, signal)),
      listAliases: (cwd, signal) => wrap(() => service.listAliases(cwd, signal)),
      agentDetail: (providerId, origin, agentName, cwd, signal) => wrap(() => service.agentDetail(providerId, origin, agentName, cwd, signal)),
      modelDetail: (modelName, cwd, signal) => wrap(() => service.modelDetail(modelName, cwd, signal)),
      agentChunk: (providerId, origin, agentName, slot, cwd, signal) => wrap(() => service.agentChunk(providerId, origin, agentName, slot, cwd, signal)),
      modelChunk: (modelName, slot, cwd, signal) => wrap(() => service.modelChunk(modelName, slot, cwd, signal)),
      agentChunks: (providerId, origin, agentName, cwd, signal) => wrap(() => service.agentChunks(providerId, origin, agentName, cwd, signal)),
      modelChunks: (modelName, cwd, signal) => wrap(() => service.modelChunks(modelName, cwd, signal)),
      findings: (cwd, signal) => wrap(() => service.findings(cwd, signal)),
      assemblies: (cwd, signal) => wrap(() => service.assemblies(cwd, signal)),
      registryLayers: (cwd, signal) => wrap(() => service.registryLayers(cwd, signal)),
      planAgentWrite: (providerId, origin, agentName, edits, cwd, signal) =>
        wrap(() => service.planAgentWrite(providerId, origin, agentName, edits, cwd, signal)),
      applyAgentWrite: (providerId, origin, agentName, edits, base, cwd, signal) =>
        wrap(() => service.applyAgentWrite(providerId, origin, agentName, edits, base, cwd, signal)),
      planGroupSelection: (request, cwd, signal) => wrap(() => service.planGroupSelection(request, cwd, signal)),
      applyGroupSelection: (request, cwd, signal) => service.applyGroupSelection(request, cwd, signal),
      applyGroupAvailability: (request, cwd, signal) => wrap(() => service.applyGroupAvailability(request, cwd, signal)),
      planModelWrite: (modelName, edits, cwd, signal) =>
        wrap(() => service.planModelWrite(modelName, edits, cwd, signal)),
      applyModelWrite: (modelName, edits, base, cwd, signal) =>
        wrap(() => service.applyModelWrite(modelName, edits, base, cwd, signal)),
      planAliasWrite: (alias, edits, cwd, signal) =>
        wrap(() => service.planAliasWrite(alias, edits, cwd, signal)),
      applyAliasWrite: (alias, edits, base, cwd, signal) =>
        wrap(() => service.applyAliasWrite(alias, edits, base, cwd, signal)),
    },
  }
}

describe('read resource collections and details', () => {
  it('GET /agents, /models and /aliases return deterministic metadata without prompt bodies or HTTP ETags', async () => {
    const core = createCore()
    const alpha = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    const agents = await read(core, `${CONTROL_BASE_PATH}/agents`, { search: { cwd: PROJECT }, headers: { 'if-none-match': '"anything"' } })
    expect(agents.status).toBe(200)
    expect(agents.headers).toBeUndefined()
    const agentsBody = agents.body as { cwd: string; scope: object; agents: Record<string, unknown>[] }
    expect(agentsBody.cwd).toBe(PROJECT)
    expect(agentsBody.agents.map((agent) => agent.agentName)).toEqual(['alpha', 'beta'])
    for (const agent of agentsBody.agents) {
      expect('body' in agent).toBe(false)
      expect('digests' in agent).toBe(false)
      expect(typeof agent.entryETag).toBe('string')
      expect(agent.chunks).toEqual([{ slot: 0, etag: expect.any(String) }])
      expect(agent.diagnostics).toEqual({ errors: 0, hints: 0 })
      expect('findings' in agent).toBe(false)
    }
    const { cwd: _cwd, scope: _scope, framing: _framing, blocks: _blocks, ...alphaResource } = alpha
    expect(agentsBody.agents[0]).toMatchObject(alphaResource)
    expect('framing' in agentsBody.agents[0]!).toBe(false)
    expect('blocks' in agentsBody.agents[0]!).toBe(false)
    expect(await read(core, `${CONTROL_BASE_PATH}/agents`, { search: { cwd: PROJECT } })).toEqual(agents)

    const snapshot = await core.snapshot({ cwd: PROJECT })
    const models = await read(core, `${CONTROL_BASE_PATH}/models`, { search: { cwd: PROJECT }, headers: { 'if-none-match': '"anything"' } })
    expect(models.status).toBe(200)
    expect(models.headers).toBeUndefined()
    const modelsBody = models.body as { models: Record<string, unknown>[] }
    expect(modelsBody.models.map((model) => model.modelName)).toEqual(['chat', 'empty', 'no-prompt', 'shared'])
    for (const model of modelsBody.models) {
      expect('sysPrompt' in model).toBe(false)
      expect('digests' in model).toBe(false)
    }
    const chatModel = modelsBody.models.find((model) => model.modelName === 'chat')
    const snapshotChat = snapshot.models.find((model) => model.modelName === 'chat')
    expect(chatModel?.entryETag).toBe(snapshotChat?.digests?.entryETag)
    expect(chatModel?.chunks).toEqual(snapshotChat?.digests?.chunks)
    const noPrompt = modelsBody.models.find((model) => model.modelName === 'no-prompt')
    expect(noPrompt).toMatchObject({ entryETag: null, chunks: [] })

    const aliases = await read(core, `${CONTROL_BASE_PATH}/aliases`, { search: { cwd: PROJECT } })
    expect(aliases.status).toBe(200)
    expect(aliases.headers).toBeUndefined()
    expect((aliases.body as { aliases: { alias: string }[] }).aliases.map((alias) => alias.alias)).toEqual(['smart', 'other'])
  })

  it('details expose metadata + entryETag + ordered chunks without prompt text; only model detail carries a manifest ETag', async () => {
    const core = createCore()
    const agent = await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha`, { search: { cwd: PROJECT }, headers: { 'if-none-match': '*' } })
    expect(agent.status).toBe(200)
    expect(agent.headers).toBeUndefined()
    const agentBody = agent.body as Record<string, unknown>
    expect(agentBody.agentName).toBe('alpha')
    expect('body' in agentBody).toBe(false)
    expect(agentBody.chunks).toEqual([{ slot: 0, etag: expect.any(String) }])
    expect(typeof agentBody.entryETag).toBe('string')
    expect(agentBody.framing).toEqual({ kind: 'fenced', opening: '---\n', closing: '---\n' })
    expect(agentBody.diagnostics).toEqual({ errors: 0, hints: 0 })
    expect(agentBody.blocks).toEqual([
      { id: 'frontmatter', kind: 'frontmatter', file: ALPHA_DOC, text: 'name: Alpha\nmodelOrder: [smart]\n' },
      { id: 'prose', kind: 'prose', file: ALPHA_DOC, text: 'Alpha body\n' },
    ])

    const model = await read(core, `${CONTROL_BASE_PATH}/models/chat`, { search: { cwd: PROJECT } })
    expect(model.status).toBe(200)
    expect(model.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    const modelBody = model.body as Record<string, unknown>
    expect('sysPrompt' in modelBody).toBe(false)
    expect(modelBody.entryETag).toBe((await core.modelDetail('chat', { cwd: PROJECT })).entryETag)
    expect(modelBody.chunks).toEqual([{ slot: 0, etag: expect.any(String) }])

    const modelWrapper = await read(core, `${CONTROL_BASE_PATH}/models/chat`, { search: { cwd: PROJECT }, headers: { 'if-none-match': '*' } })
    expect(modelWrapper.status).toBe(200)
    expect(modelWrapper.headers?.etag).toBe(model.headers?.etag)
    for (const condition of ['*', '"b3s:other"', `W/${model.headers?.etag as string}`, `${model.headers?.etag as string}, "b3s:other"`]) {
      const unmatched = await read(core, `${CONTROL_BASE_PATH}/models/chat`, { search: { cwd: PROJECT }, headers: { 'if-none-match': condition } })
      expect(unmatched.status).toBe(200)
      expect(unmatched.body).toEqual(model.body)
      expect(unmatched.headers?.etag).toBe(model.headers?.etag)
    }
    const unquoted = await read(core, `${CONTROL_BASE_PATH}/models/chat`, {
      search: { cwd: PROJECT },
      headers: { 'if-none-match': (model.headers?.etag as string).slice(1, -1) },
    })
    expect(unquoted.status).toBe(200)
    const cachedModel = await read(core, `${CONTROL_BASE_PATH}/models/chat`, {
      search: { cwd: PROJECT },
      headers: { 'if-none-match': model.headers?.etag as string },
    })
    expect(cachedModel.status).toBe(304)
    expect(cachedModel.body).toBeUndefined()
    expect(cachedModel.headers?.etag).toBe(model.headers?.etag)
    expect(cachedModel.headers?.['cache-control']).toBe('no-store')

    const noPrompt = await read(core, `${CONTROL_BASE_PATH}/models/no-prompt`, { search: { cwd: PROJECT } })
    expect(noPrompt.status).toBe(200)
    expect(noPrompt.body).toMatchObject({ entryETag: null, chunks: [] })
    expect(noPrompt.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    expect(noPrompt.headers?.etag).not.toBe(model.headers?.etag)

    expect((await read(core, `${CONTROL_BASE_PATH}/agents/user-dsh/user/alpha`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/ghost`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/ghost`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect(errorCode(await read(core, `${CONTROL_BASE_PATH}/models/ghost`, { search: { cwd: PROJECT } }))).toBe('not-found')
    expect((await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/other/alpha`, { search: { cwd: PROJECT } })).status).toBe(400)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/bad%2Fname`, { search: { cwd: PROJECT } })).status).toBe(400)
  })

  it('removes the old /document route and rejects every other deleted document call', async () => {
    const core = createCore()
    const gone = await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/document`, { search: { cwd: PROJECT } })
    expect(gone.status).toBe(404)
    expect(errorCode(gone)).toBe('not-found')
  })

  it('rejects unknown/duplicate query keys and non-GET methods on resource routes', async () => {
    const core = createCore()
    for (const pathname of [`${CONTROL_BASE_PATH}/agents`, `${CONTROL_BASE_PATH}/models`, `${CONTROL_BASE_PATH}/aliases`]) {
      expect((await read(core, pathname, { search: { foo: '1' } })).status).toBe(400)
      expect((await read(core, pathname, { search: new URLSearchParams([['cwd', PROJECT], ['cwd', PROJECT]]) })).status).toBe(400)
      const post = await read(core, pathname, { method: 'POST' })
      expect(post.status).toBe(405)
      expect(post.headers?.allow).toBe('GET')
    }
    const detailPut = await read(core, `${CONTROL_BASE_PATH}/models/chat`, { method: 'PUT', search: { cwd: PROJECT } })
    expect(detailPut.status).toBe(405)
    expect(detailPut.headers?.allow).toBe('GET, PATCH, POST, DELETE')
    expect((await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/extra`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/chat/extra`, { search: { cwd: PROJECT } })).status).toBe(404)
  })

  it('soft-falls back malformed cwd on read resources without failing', async () => {
    const core = createCore()
    const result = await read(core, `${CONTROL_BASE_PATH}/models`, { search: { cwd: 'relative/path' } })
    expect(result.status).toBe(200)
    const body = result.body as { cwd: null; scope: { cwd: null; projectRoot: null }; models: { modelName: string }[] }
    expect(body.cwd).toBeNull()
    expect(body.scope).toEqual({ cwd: null, projectRoot: null })
    // The malformed cwd degrades to user-global: only the user layer's shared model remains.
    expect(body.models.map((model) => model.modelName)).toEqual(['shared'])
  })

  it('counts same-generation diagnostics on collection rows and detail like deriveRows, without findings detail', async () => {
    const countProject = '/count-proj'
    const countHome = '/count-home'
    const countAgents = join(countProject, '.dsh', 'agents')
    const countUserAgents = join(countHome, 'agents')
    const core = createInMemoryControlCore({
      projectRoot: countProject,
      dshHome: countHome,
      files: {
        [join(countProject, '.git')]: '',
        [join(countAgents, 'registry.yaml')]: [
          'models:',
          '  gpt5: { provider: openai, model: gpt-5 }',
          'aliases:',
          '  smart: [gpt5]',
        ].join('\n'),
        // Reserved declaration yields a registry-layer diagnostic; never counted.
        [join(countUserAgents, 'registry.yaml')]: 'aliases:\n  dsh-default: [gpt5]\n',
        // Scan hint (unexpected-id) + cross-layer error (unknown alias).
        [join(countAgents, 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\nid: legacy\nmodelOrder: [missing-alias]\n---\nAlpha body\n',
        // Flat document: agent-scan error attributed to alpha.
        [join(countAgents, 'alpha.agent.md')]: 'flat\n',
        // Scan hint (no-model-order).
        [join(countAgents, 'beta', 'beta.agent.md')]: '---\nname: Beta\n---\nBeta body\n',
        // Clean agent: counts must still carry zero entries.
        [join(countAgents, 'gamma', 'gamma.agent.md')]: '---\nname: Gamma\nmodelOrder: [smart]\n---\nGamma body\n',
        // Cross-layer hint (raw-model-escape).
        [join(countAgents, 'delta', 'delta.agent.md')]: [
          '---',
          'name: Delta',
          'model:',
          '  - { provider: deepseek, model: deepseek-chat }',
          '---',
          'Delta body',
          '',
        ].join('\n'),
      },
    })
    // Manual deriveRows-style fold over the full findings projection.
    const snapshot = await core.snapshot({ cwd: countProject })
    const expected = new Map<string, { errors: number; hints: number }>()
    for (const entry of snapshot.findings) {
      let name: string | undefined
      let bucket: 'errors' | 'hints' | undefined
      if (entry.origin === 'cross-layer' && entry.finding.agentName !== undefined) {
        name = entry.finding.agentName
        bucket = entry.finding.severity === 'error' ? 'errors' : 'hints'
      } else if (entry.origin === 'agent-scan' && entry.diagnostic.agentName !== undefined) {
        name = entry.diagnostic.agentName
        bucket = entry.diagnostic.code === 'unexpected-id' || entry.diagnostic.code === 'no-model-order' ? 'hints' : 'errors'
      }
      if (name === undefined || bucket === undefined) continue
      const counts = expected.get(name) ?? { errors: 0, hints: 0 }
      counts[bucket] += 1
      expected.set(name, counts)
    }
    expect(snapshot.findings.some((entry) => entry.origin === 'registry-layer')).toBe(true)
    expect(expected.get('alpha')).toEqual({ errors: 2, hints: 1 })
    expect(expected.get('beta')).toEqual({ errors: 0, hints: 1 })
    expect(expected.get('delta')).toEqual({ errors: 0, hints: 1 })

    const collection = await read(core, `${CONTROL_BASE_PATH}/agents`, { search: { cwd: countProject } })
    expect(collection.status).toBe(200)
    const rows = (collection.body as { agents: { agentName: string; diagnostics: { errors: number; hints: number }; findings?: unknown }[] }).agents
    for (const row of rows) {
      expect(row.diagnostics).toEqual(expected.get(row.agentName) ?? { errors: 0, hints: 0 })
      expect(row.findings).toBeUndefined()
    }
    const gamma = rows.find((row) => row.agentName === 'gamma')
    expect(gamma?.diagnostics).toEqual({ errors: 0, hints: 0 })

    // Detail mirrors the collection row count.
    const detail = await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha`, { search: { cwd: countProject } })
    expect(detail.status).toBe(200)
    expect((detail.body as { diagnostics: unknown }).diagnostics).toEqual(rows.find((row) => row.agentName === 'alpha')?.diagnostics)

    // Memory adapter and RPC expose the same values.
    const memory = await createMemoryControlClient(core, { cwd: countProject }).listAgents()
    expect(memory.agents.map((agent) => [agent.agentName, agent.diagnostics])).toEqual(
      rows.map((row) => [row.agentName, row.diagnostics]),
    )
    const endpoint = createHostEndpoint(createControlHandler({ core }))
    const remote = rpcRemoteOf(endpoint.service)['agent-atelier']!
    const rpcCollection = await remote.listAgents(countProject)
    expect(rpcCollection).toEqual({ ok: true, value: collection.body })
    const rpcDetail = await remote.agentDetail('project-dsh', 'user', 'alpha', countProject)
    expect(rpcDetail).toEqual({ ok: true, value: detail.body })

    // The full /findings projection is unchanged by the lightweight counts.
    const findings = await read(core, `${CONTROL_BASE_PATH}/findings`, { search: { cwd: countProject } })
    expect(findings.status).toBe(200)
    expect((findings.body as { findings: unknown[] }).findings.length).toBeGreaterThan(0)
  })
})

describe('derived chunk subresources', () => {
  it('removes the collection chunk array routes while keeping the single-slot subresource', async () => {
    const core = createCore()
    const agent = await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/chunks`, {
      search: { cwd: PROJECT },
      headers: { 'if-none-match': '*' },
    })
    expect(agent.status).toBe(404)
    expect(errorCode(agent)).toBe('not-found')

    const model = await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks`, {
      search: { cwd: PROJECT },
    })
    expect(model.status).toBe(404)
    expect(errorCode(model)).toBe('not-found')

    const noPrompt = await read(core, `${CONTROL_BASE_PATH}/models/no-prompt/chunks`, { search: { cwd: PROJECT } })
    expect(noPrompt.status).toBe(404)
    const emptyPrompt = await read(core, `${CONTROL_BASE_PATH}/models/empty/chunks`, { search: { cwd: PROJECT } })
    expect(emptyPrompt.status).toBe(404)

    expect((await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/chunks/0`, { method: 'POST', search: { cwd: PROJECT } })).status).toBe(405)
    expect((await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/chunks/0`, { method: 'POST', search: { cwd: PROJECT } })).headers?.allow).toBe('GET')
    expect((await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, { method: 'DELETE', search: { cwd: PROJECT } })).status).toBe(405)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, { method: 'DELETE', search: { cwd: PROJECT } })).headers?.allow).toBe('GET')

    expect((await read(core, `${CONTROL_BASE_PATH}/agents/user-dsh/user/alpha/chunks/0`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/ghost/chunks/0`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/other/alpha/chunks/0`, { search: { cwd: PROJECT } })).status).toBe(400)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/bad%2Fname/chunks/0`, { search: { cwd: PROJECT } })).status).toBe(400)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, { search: { cwd: PROJECT, foo: '1' } })).status).toBe(400)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, { search: new URLSearchParams([['cwd', PROJECT], ['cwd', PROJECT]]) })).status).toBe(400)
  })

  it('returns one empty 0-byte chunk for an empty agent body and soft-falls back cwd', async () => {
    const emptyDoc = join(USER_AGENTS, 'empty-body', 'empty-body.agent.md')
    const core = createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: {
        [join(PROJECT, '.git')]: '',
        [emptyDoc]: '---\nname: Empty\n---\n',
      },
    })
    const detail = await core.agentDetail('user-dsh', 'user', 'empty-body', { cwd: PROJECT })
    const chunks = await read(core, `${CONTROL_BASE_PATH}/agents/user-dsh/user/empty-body/chunks/0`, {
      search: { cwd: 'relative/path' },
    })
    expect(chunks.status).toBe(200)
    expect(chunks.text).toBe('')
    expect(chunks.headers?.etag).toBe(`"${detail.chunks[0]?.etag}"`)
  })

  it('serves agent and model chunks as text/plain with strong ETags and exact 304', async () => {
    const core = createCore()
    const agent = await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/chunks/0`, { search: { cwd: PROJECT } })
    expect(agent.status).toBe(200)
    expect(agent.headers?.['content-type']).toBe('text/plain; charset=utf-8')
    expect(agent.headers?.['cache-control']).toBe('no-store')
    expect(agent.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    const alphaSnapshot = await core.snapshot({ cwd: PROJECT })
    expect(agent.text).toBe(alphaSnapshot.agents.find((candidate) => candidate.agentName === 'alpha')?.body)
    expect(agent.body).toBeUndefined()
    const agentDetail = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(agent.headers?.etag).toBe(`"${agentDetail.chunks[0]?.etag}"`)

    const model = await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, { search: { cwd: PROJECT } })
    expect(model.status).toBe(200)
    expect(model.text).toBe('system prompt\nline two')
    expect(model.headers?.['content-type']).toBe('text/plain; charset=utf-8')
    const modelDetail = await core.modelDetail('chat', { cwd: PROJECT })
    expect(model.headers?.etag).toBe(`"${modelDetail.chunks[0]?.etag}"`)

    const cached = await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, {
      search: { cwd: PROJECT },
      headers: { 'if-none-match': model.headers?.etag as string },
    })
    expect(cached.status).toBe(304)
    expect(cached.text).toBeUndefined()
    expect(cached.body).toBeUndefined()
    expect(cached.headers?.etag).toBe(model.headers?.etag)
    expect(cached.headers?.['cache-control']).toBe('no-store')

    for (const condition of ['*', '"b3s:unknown"', `W/${model.headers?.etag as string}`, `${model.headers?.etag as string}, "b3s:other"`]) {
      const stale = await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/0`, { search: { cwd: PROJECT }, headers: { 'if-none-match': condition } })
      expect(stale.status).toBe(200)
      expect(stale.text).toBe('system prompt\nline two')
      expect(stale.headers?.etag).toBe(model.headers?.etag)
    }
  })

  it('404s missing slots/entries and derives chunks purely from current content without prior entry reads', async () => {
    const core = createCore()
    const missingSlot = await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha/chunks/1`, { search: { cwd: PROJECT } })
    expect(missingSlot.status).toBe(404)
    expect(errorCode(missingSlot)).toBe('not-found')
    expect((await read(core, `${CONTROL_BASE_PATH}/models/no-prompt/chunks/0`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/models/chat/chunks/not-a-slot`, { search: { cwd: PROJECT } })).status).toBe(404)
    expect((await read(core, `${CONTROL_BASE_PATH}/agents/user-dsh/user/alpha/chunks/0`, { search: { cwd: PROJECT } })).status).toBe(404)

    const before = new Map(core.files)
    const first = await read(core, `${CONTROL_BASE_PATH}/models/shared/chunks/0`, { search: { cwd: PROJECT } })
    expect(first.text).toBe('project prompt')
    expect(core.files).toEqual(before)

    const write = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: `${CONTROL_BASE_PATH}/registry`,
      search: new URLSearchParams(),
      headers: { 'content-type': 'application/json', 'x-dsh-agent-atelier': '1' },
      bodyText: JSON.stringify({ edit: { kind: 'setSysPrompt', modelName: 'shared', sysPrompt: 'next prompt' }, cwd: PROJECT }),
      scanId: 2,
    })
    expect(write.status).toBe(200)
    const oldToken = await read(core, `${CONTROL_BASE_PATH}/models/shared/chunks/0`, {
      search: { cwd: PROJECT },
      headers: { 'if-none-match': first.headers?.etag as string },
    })
    expect(oldToken.status).toBe(200)
    expect(oldToken.text).toBe('next prompt')
    expect(oldToken.headers?.etag).not.toBe(first.headers?.etag)
  })
})

describe('RPC read resources', () => {
  it('mirrors REST collection/detail/chunk payloads with etag data and not-found errors', async () => {
    const core = createCore()
    const endpoint = createHostEndpoint(createControlHandler({ core }))
    const remote = rpcRemoteOf(endpoint.service)['agent-atelier']!
    const restAgents = (await read(core, `${CONTROL_BASE_PATH}/agents`, { search: { cwd: PROJECT } })).body
    const rpcAgents = await remote.listAgents(PROJECT)
    expect(rpcAgents).toEqual({ ok: true, value: restAgents })
    const restModels = (await read(core, `${CONTROL_BASE_PATH}/models`, { search: { cwd: PROJECT } })).body
    expect(await remote.listModels(PROJECT)).toEqual({ ok: true, value: restModels })
    const restAliases = (await read(core, `${CONTROL_BASE_PATH}/aliases`, { search: { cwd: PROJECT } })).body
    expect(await remote.listAliases(PROJECT)).toEqual({ ok: true, value: restAliases })

    const restDetail = (await read(core, `${CONTROL_BASE_PATH}/models/chat`, { search: { cwd: PROJECT } })).body
    const restModel = await read(core, `${CONTROL_BASE_PATH}/models/chat`, { search: { cwd: PROJECT } })
    const restModelEtag = (restModel.headers?.etag as string).slice(1, -1)
    expect(restDetail).toEqual(restModel.body)
    expect(await remote.modelDetail('chat', PROJECT)).toEqual({ ok: true, value: { value: restDetail, etag: restModelEtag } })
    const restAgentDetail = (await read(core, `${CONTROL_BASE_PATH}/agents/project-dsh/user/alpha`, { search: { cwd: PROJECT } })).body
    expect(await remote.agentDetail('project-dsh', 'user', 'alpha', PROJECT)).toEqual({ ok: true, value: restAgentDetail })

    const chunk = await remote.modelChunk('chat', 0, PROJECT)
    expect(chunk).toEqual({ ok: true, value: { slot: 0, etag: expect.any(String), text: 'system prompt\nline two' } })
    expect(await remote.agentChunks('project-dsh', 'user', 'alpha', PROJECT)).toEqual({
      ok: true,
      value: [{ slot: 0, etag: expect.any(String), text: 'Alpha body' }],
    })
    expect(await remote.modelChunks('chat', PROJECT)).toEqual({
      ok: true,
      value: [{ slot: 0, etag: expect.any(String), text: 'system prompt\nline two' }],
    })
    expect(await remote.modelChunks('no-prompt', PROJECT)).toEqual({ ok: true, value: [] })
    const badChunk = await remote.modelChunk('chat', 9, PROJECT)
    expect(badChunk.ok).toBe(false)
    if (!badChunk.ok) expect(badChunk.error.code).toBe('agent-atelier/not-found')
    const badAgent = await remote.agentDetail('missing', 'user', 'alpha', PROJECT)
    expect(badAgent.ok).toBe(false)
    if (!badAgent.ok) expect(badAgent.error.code).toBe('agent-atelier/not-found')

    const restFindings = (await read(core, `${CONTROL_BASE_PATH}/findings`, { search: { cwd: PROJECT } })).body
    expect(await remote.findings(PROJECT)).toEqual({ ok: true, value: restFindings })
    const restLayers = (await read(core, `${CONTROL_BASE_PATH}/registry-layers`, { search: { cwd: PROJECT } })).body
    expect(await remote.registryLayers(PROJECT)).toEqual({ ok: true, value: restLayers })
    const restAssemblies = (await read(core, `${CONTROL_BASE_PATH}/assemblies`, { search: { cwd: PROJECT } })).body
    expect(await remote.assemblies(PROJECT)).toEqual({ ok: true, value: restAssemblies })

    const failure = await endpoint.service.modelDetail('ghost', PROJECT).catch((error: unknown) => error)
    expect(remoteErrorOf(failure)?.code).toBe('agent-atelier/not-found')
  })
})

describe('conditional manifest reads still compute the manifest on 304', () => {
  it('calls the handler even when If-None-Match matches and omits only the body', async () => {
    const core = createCore()
    const handler = createControlHandler({ core })
    const spy = vi.spyOn(core, 'readRegistryView')
    const query = { space: 'merged' as const, kind: 'model' as const, cwd: PROJECT }
    const first = await dispatchControlRequest({
      control: core, handler, method: 'GET', pathname: `${CONTROL_BASE_PATH}/registry-view`,
      search: new URLSearchParams(query), headers: {}, bodyText: null, scanId: 1,
    })
    expect(first.status).toBe(200)
    spy.mockClear()
    const cached = await dispatchControlRequest({
      control: core, handler, method: 'GET', pathname: `${CONTROL_BASE_PATH}/registry-view`,
      search: new URLSearchParams(query), headers: { 'if-none-match': first.headers?.etag as string }, bodyText: null, scanId: 2,
    })
    expect(cached.status).toBe(304)
    expect(cached.body).toBeUndefined()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('recomputes the model detail manifest on a matching If-None-Match and only omits the body', async () => {
    const core = createCore()
    const handler = createControlHandler({ core })
    const spy = vi.spyOn(core, 'modelDetail')
    const pathname = `${CONTROL_BASE_PATH}/models/chat`
    const first = await dispatchControlRequest({
      control: core, handler, method: 'GET', pathname,
      search: new URLSearchParams({ cwd: PROJECT }), headers: {}, bodyText: null, scanId: 1,
    })
    expect(first.status).toBe(200)
    expect(first.headers?.etag).toMatch(/^"b3s:/u)
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockClear()
    const cached = await dispatchControlRequest({
      control: core, handler, method: 'GET', pathname,
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: { 'if-none-match': first.headers?.etag as string }, bodyText: null, scanId: 2,
    })
    expect(cached.status).toBe(304)
    expect(cached.body).toBeUndefined()
    expect(cached.headers?.etag).toBe(first.headers?.etag)
    expect(cached.headers?.['cache-control']).toBe('no-store')
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
