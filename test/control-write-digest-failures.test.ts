import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  ControlClientError,
  createControlHandler,
  createControlCore,
  createMemoryControlClient,
} from '../src/control/index.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { createMemoryFileSystem } from './support/memory.ts'

import type {
  AgentDefinition,
  AgentDiagnostic,
  AgentRegistry,
  AliasRegistry,
  AliasRegistrySnapshot,
  ModelDefinition,
  PromptDigests,
} from '../src/contract/index.ts'

const PROJECT = '/failure-proj'
const DSH_HOME = '/failure-home'
const AGENTS_DIR = join(PROJECT, '.dsh', 'agents')
const REGISTRY = join(AGENTS_DIR, 'registry.yaml')
const ALPHA_DOC = join(AGENTS_DIR, 'alpha', 'alpha.agent.md')
const BETA_DOC = join(AGENTS_DIR, 'beta', 'beta.agent.md')
const ALPHA_TEXT = '---\nname: Alpha\n---\nAlpha body\n'
const BETA_TEXT = '---\nname: Beta\n---\nBeta body\n'
const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n'
const JSON_HEADERS = { 'content-type': 'application/json', [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE }

interface AgentHooks {
  readonly get: (name: string) => Promise<AgentDefinition | undefined>
  readonly list?: () => Promise<readonly AgentDefinition[]>
  readonly diagnostics?: () => Promise<readonly AgentDiagnostic[]>
  readonly invalidate?: () => void
}

function agentRegistryOf(hooks: AgentHooks): AgentRegistry {
  return {
    get: (name) => hooks.get(name),
    list: hooks.list ?? (async () => []),
    diagnostics: hooks.diagnostics ?? (async (): Promise<readonly AgentDiagnostic[]> => []),
    invalidate: hooks.invalidate ?? (() => {}),
  }
}

interface AliasHooks {
  readonly getModel: (name: string) => Promise<ModelDefinition | undefined>
  readonly snapshot?: () => Promise<AliasRegistrySnapshot>
  readonly invalidate?: () => void
}

function aliasRegistryOf(hooks: AliasHooks): AliasRegistry {
  return {
    snapshot: hooks.snapshot ?? (async () => ({ models: [], aliases: [] })),
    layers: async () => [],
    getAlias: async () => undefined,
    getModel: (name) => hooks.getModel(name),
    diagnostics: async () => [],
    invalidate: hooks.invalidate ?? (() => {}),
  }
}

function noAliasRegistry(): AliasRegistry {
  return aliasRegistryOf({ getModel: async () => undefined })
}

function agentDefinition(agentName: string, body: string, digests: PromptDigests): AgentDefinition {
  return {
    agentName,
    name: agentName,
    description: '',
    body,
    digests,
    source: 'project-dsh',
    origin: 'user',
    providerId: 'test',
    extra: {},
    path: join(AGENTS_DIR, agentName, `${agentName}.agent.md`),
  }
}

function digestsOf(tag: string, chunks: readonly { readonly slot: number; readonly etag: string }[] = [{ slot: 0, etag: `b3s:${tag}-chunk` }]): PromptDigests {
  return { entryETag: `b3s:${tag}-entry`, chunks }
}

function modelDefinition(overrides: Partial<ModelDefinition> = {}): ModelDefinition {
  return {
    modelName: 'gpt5',
    provider: 'openai',
    model: 'gpt-5',
    available: true,
    source: 'project-dsh',
    path: REGISTRY,
    ...overrides,
  }
}

const ALPHA_EDIT = { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'New body\n' } as const

function registryFailureHarness(mode: 'throw' | 'missing' | 'undigested') {
  const { files, fileSystem } = createMemoryFileSystem({ [REGISTRY]: REGISTRY_TEXT })
  let invalidations = 0
  const aliasRegistry = aliasRegistryOf({
    async getModel() {
      if (invalidations === 0) return modelDefinition()
      if (mode === 'throw') throw new Error('digest read blew up')
      if (mode === 'missing') return undefined
      return modelDefinition({ sysPrompt: 'Hello' })
    },
    invalidate: () => { invalidations += 1 },
  })
  const core = createControlCore({
    agentRegistry: agentRegistryOf({ get: async () => undefined }),
    aliasRegistry,
    fileSystem,
    resolveProjectRoot: () => PROJECT,
    resolveDshHome: () => DSH_HOME,
  })
  return { core, files, invalidations: () => invalidations }
}

function failureHarness(mode: 'throw' | 'missing' | 'malformed') {
  const { files, fileSystem } = createMemoryFileSystem({ [ALPHA_DOC]: ALPHA_TEXT })
  const digests = digestsOf('old')
  const definition = agentDefinition('alpha', 'Alpha body', digests)
  let invalidations = 0
  const agentRegistry = agentRegistryOf({
    async get(name) {
      if (name !== 'alpha') return undefined
      if (invalidations === 0) return definition
      if (mode === 'throw') throw new Error('blake3 backend unavailable')
      if (mode === 'missing') return undefined
      return { ...definition, digests: { entryETag: '', chunks: [] } }
    },
    invalidate: () => { invalidations += 1 },
  })
  let aliasInvalidations = 0
  const aliasRegistry = aliasRegistryOf({
    getModel: async () => undefined,
    invalidate: () => { aliasInvalidations += 1 },
  })
  const core = createControlCore({
    agentRegistry,
    aliasRegistry,
    fileSystem,
    resolveProjectRoot: () => PROJECT,
    resolveDshHome: () => DSH_HOME,
  })
  return { core, files, agentRegistry, aliasRegistry, counts: () => ({ invalidations, aliasInvalidations }) }
}

describe('post-write digest failures are explicit internal errors', () => {
  it.each([
    ['throw', /post-write prompt digest read failed for agent:alpha: blake3 backend unavailable/],
    ['missing', /post-write prompt digest target is missing: agent:alpha/],
    ['malformed', /post-write prompt digest is missing an entry ETag for agent:alpha/],
  ] as const)('commit rejects on %s instead of returning partial digests', async (mode, message) => {
    const h = failureHarness(mode)
    const doc = await h.core.compose('alpha', { cwd: PROJECT })
    const plan = h.core.plan(doc, [ALPHA_EDIT])
    await expect(h.core.commit(plan, { cwd: PROJECT })).rejects.toThrow(message)
    expect(h.files.get(ALPHA_DOC)).toContain('New body')
    expect(h.counts()).toEqual({ invalidations: 1, aliasInvalidations: 1 })
  })

  it('maps a commit digest failure to explicit 500 internal, never a partial report', async () => {
    const wireHarness = failureHarness('throw')
    const wire = await dispatchControlRequest({
      control: wireHarness.core,
      method: 'POST',
      pathname: '/agent-atelier/commit',
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ edits: [ALPHA_EDIT], cwd: PROJECT }),
      scanId: 1,
    })
    expect(wire.status).toBe(500)
    expect(wire.headers).toBeUndefined()
    const body = wire.body as { error: { code: string; message: string }; report?: unknown }
    expect(Object.keys(body)).toEqual(['error'])
    expect(body.error.code).toBe('internal')
    expect(body.error.message).toContain('post-write prompt digest read failed for agent:alpha')
    expect(body.report).toBeUndefined()

    const rpcHarness = failureHarness('throw')
    const endpoint = createHostEndpoint(createControlHandler({ core: rpcHarness.core }))
    const rpcError = await endpoint.service.commit([ALPHA_EDIT], PROJECT, undefined).then(() => undefined, (error: unknown) => error)
    expect(rpcError).toMatchObject({ code: 'agent-atelier/internal', details: { cwd: PROJECT } })
    expect((rpcError as { details?: { report?: unknown } }).details?.report).toBeUndefined()

    const memoryHarness = failureHarness('throw')
    const memory = createMemoryControlClient(memoryHarness.core, { cwd: PROJECT })
    const memoryError = await memory.commit([ALPHA_EDIT]).then(() => undefined, (error: unknown) => error)
    expect(memoryError).toBeInstanceOf(ControlClientError)
    expect(memoryError).toMatchObject({ status: 500, code: 'internal' })
    expect((memoryError as ControlClientError).message).toContain('post-write prompt digest read failed for agent:alpha')
    expect((memoryError as ControlClientError).report).toBeUndefined()
  })

  it.each([
    ['throw', /post-write prompt digest read failed for model:gpt5: digest read blew up/],
    ['missing', /post-write prompt digest target is missing: model:gpt5/],
    ['undigested', /post-write prompt digest is missing for model:gpt5/],
  ] as const)('registry edit rejects on %s after a successful write', async (mode, message) => {
    const h = registryFailureHarness(mode)
    await expect(h.core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Hello' }, { cwd: PROJECT })).rejects.toThrow(message)
    expect(h.files.get(REGISTRY)).toContain('sysPrompt:')
    expect(h.invalidations()).toBe(1)
  })

  it('maps a registry digest failure to explicit 500 internal / agent-atelier/internal without a partial report', async () => {
    const wireHarness = registryFailureHarness('throw')
    const wire = await dispatchControlRequest({
      control: wireHarness.core,
      method: 'POST',
      pathname: '/agent-atelier/registry',
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({
        edit: { kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Hello' },
        cwd: PROJECT,
      }),
      scanId: 1,
    })
    expect(wire.status).toBe(500)
    expect(wire.headers).toBeUndefined()
    const wireBody = wire.body as { error: { code: string; message: string }; report?: unknown }
    expect(Object.keys(wireBody)).toEqual(['error'])
    expect(wireBody.error.code).toBe('internal')
    expect(wireBody.error.message).toContain('post-write prompt digest read failed for model:gpt5')
    expect(wireBody.report).toBeUndefined()

    const rpcHarness = registryFailureHarness('throw')
    const endpoint = createHostEndpoint(createControlHandler({ core: rpcHarness.core }))
    const rpcError = await endpoint.service.applyRegistryEdit(
      { kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Hello' },
      PROJECT,
      undefined,
    ).then(() => undefined, (error: unknown) => error)
    expect(rpcError).toMatchObject({ code: 'agent-atelier/internal', details: { cwd: PROJECT } })
    expect((rpcError as { details?: { report?: unknown } }).details?.report).toBeUndefined()
  })
})

describe('post-write recompute reads once per successful target in the new generation', () => {
  it('invalidates before reading only successful targets, dedupes, sorts chunks and never reuses the old generation', async () => {
    const { files, fileSystem } = createMemoryFileSystem({ [ALPHA_DOC]: ALPHA_TEXT, [BETA_DOC]: BETA_TEXT })
    let generation = 0
    let invalidations = 0
    const events: string[] = []
    const getCalls: Record<string, number> = {}
    const byName: Record<string, AgentDefinition> = {
      alpha: agentDefinition('alpha', 'Alpha body', digestsOf('gen0-alpha')),
      beta: agentDefinition('beta', 'Beta body', digestsOf('gen0-beta')),
    }
    const agentRegistry = agentRegistryOf({
      async get(name) {
        getCalls[name] = (getCalls[name] ?? 0) + 1
        events.push(`get:${name}:${generation}`)
        const definition = byName[name]
        if (definition === undefined) return undefined
        if (generation === 0) return definition
        const chunks = name === 'alpha'
          ? [{ slot: 2, etag: `b3s:gen${generation}-alpha-2` }, { slot: 0, etag: `b3s:gen${generation}-alpha-0` }]
          : [{ slot: 0, etag: `b3s:gen${generation}-beta-0` }]
        return { ...definition, digests: { entryETag: `b3s:gen${generation}-${name}-entry`, chunks } }
      },
      invalidate: () => {
        invalidations += 1
        generation += 1
        events.push('invalidate')
      },
    })
    let aliasInvalidations = 0
    const aliasRegistry = aliasRegistryOf({
      getModel: async () => undefined,
      invalidate: () => { aliasInvalidations += 1 },
    })
    const core = createControlCore({
      agentRegistry,
      aliasRegistry,
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => DSH_HOME,
    })
    const alphaDoc = await core.compose('alpha', { cwd: PROJECT })
    const betaDoc = await core.compose('beta', { cwd: PROJECT })
    const plan = {
      entries: [
        ...core.plan(alphaDoc, [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' }]).entries,
        ...core.plan(betaDoc, [{ kind: 'setBlockText', agentName: 'beta', blockId: 'prose', text: 'Beta changed\n' }]).entries,
      ],
      rejections: [],
    }
    files.set(BETA_DOC, 'changed on disk\n')
    events.length = 0
    getCalls.alpha = 0
    getCalls.beta = 0
    invalidations = 0
    aliasInvalidations = 0

    const report = await core.commit(plan, { cwd: PROJECT })
    expect(report.results.map((result) => result.ok)).toEqual([true, false])
    expect(events).toEqual(['invalidate', 'get:alpha:1'])
    expect(getCalls).toEqual({ alpha: 1, beta: 0 })
    expect(invalidations).toBe(1)
    expect(aliasInvalidations).toBe(1)
    expect(report.digests).toEqual([{
      resourceId: 'agent:alpha',
      entryETag: 'b3s:gen1-alpha-entry',
      chunks: [
        { slot: 0, etag: 'b3s:gen1-alpha-0' },
        { slot: 2, etag: 'b3s:gen1-alpha-2' },
      ],
    }])
  })

  it('collapses duplicate successful targets to one read and one entry; all-failed writes read nothing', async () => {
    const { files, fileSystem } = createMemoryFileSystem({ [ALPHA_DOC]: ALPHA_TEXT })
    let generation = 0
    let invalidations = 0
    let getCalls = 0
    const events: string[] = []
    const definition = agentDefinition('alpha', 'Alpha body', digestsOf('gen0'))
    const agentRegistry = agentRegistryOf({
      async get(name) {
        if (name !== 'alpha') return undefined
        getCalls += 1
        events.push(`get:${generation}`)
        if (generation === 0) return definition
        return { ...definition, digests: digestsOf(`gen${generation}`) }
      },
      invalidate: () => { invalidations += 1; generation += 1; events.push('invalidate') },
    })
    const core = createControlCore({
      agentRegistry,
      aliasRegistry: noAliasRegistry(),
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => DSH_HOME,
    })
    const doc = await core.compose('alpha', { cwd: PROJECT })
    const planned = core.plan(doc, [ALPHA_EDIT])
    const entry = planned.entries[0]
    if (entry === undefined) throw new Error('expected a plan entry')
    events.length = 0
    getCalls = 0
    invalidations = 0
    const duplicatePlan = { entries: [entry, entry], rejections: [] }
    const report = await core.commit(duplicatePlan, { cwd: PROJECT })
    expect(report.results.map((result) => result.ok)).toEqual([true, true])
    expect(events).toEqual(['invalidate', 'get:1'])
    expect(getCalls).toBe(1)
    expect(invalidations).toBe(1)
    expect(report.digests).toEqual([{ resourceId: 'agent:alpha', entryETag: 'b3s:gen1-entry', chunks: [{ slot: 0, etag: 'b3s:gen1-chunk' }] }])

    events.length = 0
    getCalls = 0
    invalidations = 0
    files.set(ALPHA_DOC, 'changed on disk\n')
    const failedPlan = { entries: [entry], rejections: [] }
    const failed = await core.commit(failedPlan, { cwd: PROJECT })
    expect(failed.results[0]?.ok).toBe(false)
    expect(failed.digests).toEqual([])
    expect(events).toEqual([])
    expect(getCalls).toBe(0)
    expect(invalidations).toBe(0)
  })

  it('registry edits read the model once before and once after invalidate only when a prompt is affected', async () => {
    const { fileSystem } = createMemoryFileSystem({ [REGISTRY]: REGISTRY_TEXT })
    let generation = 0
    let invalidations = 0
    const events: string[] = []
    const getCalls: Record<string, number> = {}
    let hasPrompt = false
    const aliasRegistry = aliasRegistryOf({
      async getModel(name) {
        getCalls[name] = (getCalls[name] ?? 0) + 1
        events.push(`get:${name}:${generation}`)
        if (name !== 'gpt5') return undefined
        if (generation === 0) return modelDefinition()
        return modelDefinition({ sysPrompt: hasPrompt ? 'Hello' : undefined, digests: hasPrompt ? digestsOf(`gen${generation}`) : undefined })
      },
      invalidate: () => { invalidations += 1; generation += 1; events.push('invalidate') },
    })
    const core = createControlCore({
      agentRegistry: agentRegistryOf({ get: async () => undefined }),
      aliasRegistry,
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => DSH_HOME,
    })

    hasPrompt = true
    const promptReport = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Hello' }, { cwd: PROJECT })
    expect(promptReport.digests).toEqual([{
      resourceId: 'model:gpt5',
      entryETag: 'b3s:gen1-entry',
      chunks: [{ slot: 0, etag: 'b3s:gen1-chunk' }],
    }])
    expect(events).toEqual(['invalidate', 'get:gpt5:1'])
    expect(getCalls.gpt5).toBe(1)
    expect(invalidations).toBe(1)

    events.length = 0
    invalidations = 0
    getCalls.gpt5 = 0
    hasPrompt = false
    const availableReport = await core.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false }, { cwd: PROJECT })
    expect(availableReport.digests).toEqual([])
    expect(events).toEqual(['invalidate'])
    expect(getCalls.gpt5).toBe(0)
    expect(invalidations).toBe(1)

    events.length = 0
    invalidations = 0
    getCalls.ghost = 0
    const missingReport = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'ghost', sysPrompt: 'x' }, { cwd: PROJECT })
    expect(missingReport.results[0]?.ok).toBe(false)
    expect(missingReport.digests).toEqual([])
    expect(events).toEqual([])
    expect(getCalls.ghost).toBe(0)
    expect(invalidations).toBe(0)
  })
})

function resourceFailureHarness(mode: 'read-throw' | 'missing' | 'malformed') {
  const { files, fileSystem } = createMemoryFileSystem({ [ALPHA_DOC]: ALPHA_TEXT })
  let invalidations = 0
  const agentRegistry = agentRegistryOf({
    async get(name) {
      return name === 'alpha' ? agentDefinition('alpha', 'Alpha body', digestsOf('old')) : undefined
    },
    async list() {
      if (invalidations === 0) return [agentDefinition('alpha', 'Alpha body', digestsOf('old'))]
      if (mode === 'read-throw') throw new Error('authority read blew up')
      if (mode === 'missing') return []
      return [{ ...agentDefinition('alpha', 'New body', digestsOf('new')), digests: { entryETag: '', chunks: [] } }]
    },
    async diagnostics() { return [] },
    invalidate: () => { invalidations += 1 },
  })
  const aliasRegistry = aliasRegistryOf({
    getModel: async () => undefined,
    snapshot: async () => ({ models: [], aliases: [] }),
    invalidate: () => {},
  })
  const core = createControlCore({
    agentRegistry,
    aliasRegistry,
    fileSystem,
    resolveProjectRoot: () => PROJECT,
    resolveDshHome: () => DSH_HOME,
  })
  return { core, files, invalidations: () => invalidations }
}

describe('post-write resource read and projection failures', () => {
  it.each([
    ['read-throw', /authority read blew up/u],
    ['missing', /target is missing|unknown agent resource/u],
    ['malformed', /post-write prompt digest is missing an entry ETag for agent:alpha/u],
  ] as const)('surfaces %s as explicit internal with no partial report or resource', async (mode, message) => {
    const harness = resourceFailureHarness(mode)
    await expect(harness.core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [ALPHA_EDIT],
    }, { cwd: PROJECT })).rejects.toThrow(message)
    expect(harness.files.get(ALPHA_DOC)).toContain('New body')
    expect(harness.invalidations()).toBe(1)

    const wire = await dispatchControlRequest({
      control: resourceFailureHarness(mode).core,
      method: 'PATCH',
      pathname: '/agent-atelier/agents/test/user/alpha',
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: JSON_HEADERS,
      bodyText: JSON.stringify({ edits: [ALPHA_EDIT] }),
      scanId: 1,
    })
    expect(wire.status).toBe(500)
    expect(wire.headers).toBeUndefined()
    const body = wire.body as { error?: { code?: string; message?: string }; report?: unknown; resource?: unknown }
    expect(Object.keys(body)).toEqual(['error'])
    expect(body.error).toMatchObject({ code: 'internal' })
    expect(body.error?.message).toMatch(mode === 'missing' ? /post-write resource read failed for agent:alpha/u : message)
    expect(body.report).toBeUndefined()
    expect(body.resource).toBeUndefined()

    const rpc = createHostEndpoint(createControlHandler({ core: resourceFailureHarness(mode).core })).service
    const rpcError = await rpc.applyAgentWrite('test', 'user', 'alpha', [ALPHA_EDIT], undefined, PROJECT)
      .then(() => undefined, (error: unknown) => error) as { code?: string; details?: { cwd?: string; report?: unknown; resource?: unknown } }
    expect(rpcError).toMatchObject({ code: 'agent-atelier/internal', details: { cwd: PROJECT } })
    expect(rpcError.details?.report).toBeUndefined()
    expect(rpcError.details?.resource).toBeUndefined()

    const memory = createMemoryControlClient(resourceFailureHarness(mode).core, { cwd: PROJECT })
    const memoryError = await memory.applyAgentWrite(
      { providerId: 'test', origin: 'user', agentName: 'alpha' },
      [ALPHA_EDIT],
    ).then(() => undefined, (error: unknown) => error) as ControlClientError
    expect(memoryError).toBeInstanceOf(ControlClientError)
    expect(memoryError).toMatchObject({ status: 500, code: 'internal' })
    expect(memoryError.report).toBeUndefined()
    expect(memoryError.rejections).toBeUndefined()
  })

  it('applies the same failure rule to net-zero unchanged writes without touching the file', async () => {
    const harness = resourceFailureHarness('read-throw')
    const unchanged = { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha body\n' } as const
    await expect(harness.core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [unchanged],
    }, { cwd: PROJECT })).rejects.toThrow(/authority read blew up/u)
    expect(harness.files.get(ALPHA_DOC)).toBe(ALPHA_TEXT)
    expect(harness.invalidations()).toBe(1)
  })
})
