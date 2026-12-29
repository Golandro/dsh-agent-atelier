/**
 * Public facade contract tests for the write kernel (#294 / #306).
 *
 * Only imports the kernel public entry, contract types and the public error
 * module; all fixtures are local in-memory doubles. Internal planning/base/
 * digest/commit helpers are covered in control-write-kernel-internal.test.ts.
 */
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { InvalidWriteRequestError } from '../src/control/client-contract/client-errors.ts'
import {
  createWriteKernel,
  planDocumentEdits,
  writeBaseOf,
  writePreparedFile,
  type ResourceWriteRepresentation,
  type ResourceWriteRequest,
  type WriteKernelDependencies,
  type WritePlan,
} from '../src/control/write-kernel/index.ts'

import type {
  AgentDefinition,
  AgentRegistry,
  AliasDefinition,
  AliasRegistry,
  ModelDefinition,
} from '../src/contract/index.ts'

const PROJECT = '/kernel-proj'
const DSH_HOME = '/kernel-home'
const AGENTS_DIR = join(PROJECT, '.dsh', 'agents')
const DOC = join(AGENTS_DIR, 'alpha', 'alpha.agent.md')
const REGISTRY = join(AGENTS_DIR, 'registry.yaml')
const DOC_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const REGISTRY_TEXT = [
  'models:',
  '  alpha:',
  '    provider: openai',
  '    model: m1',
  '    modelGroup: g',
  '    available: false',
  '  beta:',
  '    provider: openai',
  '    model: m2',
  '    modelGroup: g',
  '    available: false',
].join('\n') + '\n'

type KernelFileSystem = WriteKernelDependencies['fileSystem']

interface FakeFs {
  readonly fileSystem: KernelFileSystem
  readonly files: Map<string, string>
  writes: number
  renames: number
  failNextRename: boolean
}

function createFakeFs(initial: Readonly<Record<string, string>>): FakeFs {
  const files = new Map(Object.entries(initial).map(([path, text]) => [resolve(path), text]))
  let tempCounter = 0
  const state: FakeFs = {
    files,
    writes: 0,
    renames: 0,
    failNextRename: false,
    fileSystem: {} as KernelFileSystem,
  }
  const fs: KernelFileSystem = {
    async readTextFile(path) { return files.get(resolve(path)) },
    async ensureDirectory() {},
    async writeNewFile(directory, text) {
      state.writes += 1
      const temp = join(resolve(directory), `.tmp-${(tempCounter += 1)}`)
      files.set(temp, text)
      return temp
    },
    async renameFile(from, to) {
      state.renames += 1
      if (state.failNextRename) {
        state.failNextRename = false
        throw new Error('rename refused')
      }
      const source = resolve(from)
      const text = files.get(source)
      if (text === undefined) throw new Error(`missing temp ${source}`)
      files.set(resolve(to), text)
      files.delete(source)
    },
    async removeFile(path) { files.delete(resolve(path)) },
  }
  ;(state as { fileSystem: KernelFileSystem }).fileSystem = fs
  return state
}

function agentDefinition(path: string): AgentDefinition {
  return {
    agentName: 'alpha',
    name: 'Alpha',
    description: 'first',
    body: 'Alpha body\n',
    digests: { entryETag: 'agent-etag', chunks: [{ slot: 0, etag: 'agent-chunk' }] },
    source: 'project-dsh',
    origin: 'user',
    providerId: 'project-dsh',
    extra: {},
    path,
  }
}

function modelDefinition(name: string, overrides: Partial<ModelDefinition> = {}): ModelDefinition {
  return { modelName: name, provider: 'openai', model: name, available: false, modelGroup: 'g', source: 'project-dsh', path: REGISTRY, ...overrides }
}

function createKernelFixture(options: { readonly docText?: string; readonly registryText?: string; readonly projectionFailure?: boolean } = {}) {
  const fs = createFakeFs({
    [join(PROJECT, '.git')]: '',
    [DOC]: options.docText ?? DOC_TEXT,
    [REGISTRY]: options.registryText ?? REGISTRY_TEXT,
  })
  const invalidations = { agents: [] as (string | undefined)[], aliases: [] as (string | undefined)[] }
  let agentGetCalls = 0
  let postInvalidationAgentGets = 0
  let modelGetCalls = 0
  let authorityReads = 0
  let postInvalidationAuthorityReads = 0
  const agentRegistry: AgentRegistry = {
    get: async (name) => {
      agentGetCalls += 1
      if (invalidations.agents.length > 0) postInvalidationAgentGets += 1
      return name === 'alpha' ? agentDefinition(DOC) : undefined
    },
    list: async () => [agentDefinition(DOC)],
    diagnostics: async () => [],
    invalidate: (scopeKey) => { invalidations.agents.push(scopeKey) },
  }
  const aliasRegistry: AliasRegistry = {
    snapshot: async () => ({ models: [modelDefinition('alpha'), modelDefinition('beta')], aliases: [] as AliasDefinition[] }),
    layers: async () => [],
    getAlias: async () => undefined,
    getModel: async (name) => {
      modelGetCalls += 1
      return name === 'gpt5' || name === 'alpha'
        ? { modelName: name, provider: 'openai', model: name, available: true, sysPrompt: 'Talk.', digests: { entryETag: 'model-etag', chunks: [{ slot: 0, etag: 'model-chunk' }] }, source: 'project-dsh', path: REGISTRY }
        : undefined
    },
    diagnostics: async () => [],
    invalidate: (scopeKey) => { invalidations.aliases.push(scopeKey) },
  }
  const kernel = createWriteKernel({
    agentRegistry,
    aliasRegistry,
    fileSystem: fs.fileSystem,
    resolveScope: async (callOptions) => {
      const cwd = callOptions?.cwd === null ? null : (callOptions?.cwd ?? PROJECT)
      return { cwd: cwd ?? null, projectRoot: cwd === null ? null : resolve(cwd) }
    },
    resolveDshHome: () => DSH_HOME,
    readResourceAuthority: async (target) => {
      authorityReads += 1
      if (invalidations.agents.length > 0 || invalidations.aliases.length > 0) postInvalidationAuthorityReads += 1
      if (target.kind === 'agent') {
        return { kind: 'agent', agent: agentDefinition(DOC), counts: { errors: 0, hints: 0 } }
      }
      if (target.kind === 'model') {
        const model = modelDefinition(target.name, {
          available: true,
          sysPrompt: 'Talk.',
          digests: { entryETag: 'model-etag', chunks: [{ slot: 0, etag: 'model-chunk' }] },
        })
        return { kind: 'model', model }
      }
      return {
        kind: 'alias',
        alias: { alias: target.name, targets: ['alpha'], source: 'project-dsh', path: REGISTRY },
      }
    },
    projectResourceRepresentation: (authority): ResourceWriteRepresentation => {
      if (options.projectionFailure === true) throw new Error('projection exploded')
      if (authority.kind === 'agent') {
        return {
          agentName: authority.agent.agentName,
          entryETag: authority.agent.digests.entryETag,
          chunks: authority.agent.digests.chunks,
          diagnostics: authority.counts,
        } as unknown as ResourceWriteRepresentation
      }
      if (authority.kind === 'model') {
        return {
          modelName: authority.model.modelName,
          entryETag: authority.model.digests?.entryETag ?? null,
          chunks: authority.model.digests?.chunks ?? [],
        } as unknown as ResourceWriteRepresentation
      }
      return authority.alias
    },
  })
  return {
    fs,
    kernel,
    invalidations,
    get agentGetCalls() { return agentGetCalls },
    get postInvalidationAgentGets() { return postInvalidationAgentGets },
    get modelGetCalls() { return modelGetCalls },
    get authorityReads() { return authorityReads },
    get postInvalidationAuthorityReads() { return postInvalidationAuthorityReads },
    clearInvalidations() { invalidations.agents.length = 0; invalidations.aliases.length = 0 },
  }
}
const DESCRIPTION_EDIT = { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' } as const
const BODY_EDIT = { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'New body\n' } as const

describe('write kernel public facade: resource plans and apply', () => {
  it('rejects invalid resource envelopes with the public write error', async () => {
    const { kernel } = createKernelFixture()
    const tooMany: ResourceWriteRequest = {
      resource: { kind: 'model', name: 'alpha' },
      edits: Array.from({ length: 201 }, () => ({ kind: 'setAvailable', modelName: 'alpha', available: true } as const)),
    }
    await expect(kernel.planResource(tooMany, { cwd: PROJECT })).rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(kernel.planResource({ resource: { kind: 'group', name: 'g' }, edits: [] } as never, { cwd: PROJECT }))
      .rejects.toBeInstanceOf(InvalidWriteRequestError)
  })

  it('round-trips a resource plan/apply with base, editIndices and one authoritative post-write digest read', async () => {
    const fixture = createKernelFixture()
    const request: ResourceWriteRequest = { resource: { kind: 'agent', name: 'alpha' }, edits: [DESCRIPTION_EDIT] }
    const plan = await fixture.kernel.planResource(request, { cwd: PROJECT })
    expect(plan.base).toMatch(/^wbase:v1:/u)
    expect(plan.rejections).toEqual([])
    const applied = await fixture.kernel.applyResource({ ...request, base: plan.base }, { cwd: PROJECT })
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.results).toEqual([{ ok: true, file: DOC, editIndices: [0] }])
    expect(applied.report.digests.map((digest) => digest.resourceId)).toEqual(['agent:alpha'])
    expect(applied.resource).toMatchObject({
      agentName: 'alpha',
      entryETag: 'agent-etag',
      chunks: [{ slot: 0, etag: 'agent-chunk' }],
      diagnostics: { errors: 0, hints: 0 },
    })
    expect(applied.report.digests[0]?.entryETag).toBe('agent-etag')
    expect(fixture.agentGetCalls).toBe(2)
    expect(fixture.postInvalidationAgentGets).toBe(0)
    expect(fixture.authorityReads).toBe(1)
    expect(fixture.postInvalidationAuthorityReads).toBe(1)
    expect(fixture.invalidations.agents).toEqual([PROJECT])
    expect(fixture.invalidations.aliases).toEqual([PROJECT])
    expect(fixture.fs.files.get(DOC)).toContain('description: second')
  })

  it('returns stale-plan with zero writes and replans when base is absent', async () => {
    const fixture = createKernelFixture()
    const request: ResourceWriteRequest = { resource: { kind: 'agent', name: 'alpha' }, edits: [DESCRIPTION_EDIT] }
    const plan = await fixture.kernel.planResource(request, { cwd: PROJECT })
    const external = '---\nname: Alpha\ndescription: external\n---\nAlpha body\n'
    fixture.fs.files.set(resolve(DOC), external)
    expect(await fixture.kernel.applyResource({ ...request, base: plan.base }, { cwd: PROJECT })).toEqual({ kind: 'stale-plan' })
    expect(fixture.fs.writes).toBe(0)
    expect(fixture.fs.files.get(resolve(DOC))).toBe(external)
    const replanned = await fixture.kernel.applyResource(request, { cwd: PROJECT })
    expect(replanned.kind).toBe('report')
    expect(fixture.fs.files.get(resolve(DOC))).toContain('description: second')
  })

  it('preserves original editIndex in plan rejections and applies none of the batch', async () => {
    const fixture = createKernelFixture()
    const request: ResourceWriteRequest = {
      resource: { kind: 'agent', name: 'alpha' },
      edits: [
        { kind: 'setFrontmatterField', agentName: 'alpha', field: 'spawn', value: 'sometimes' },
        DESCRIPTION_EDIT,
      ],
    }
    const plan = await fixture.kernel.planResource(request, { cwd: PROJECT })
    expect(plan.rejections).toEqual([expect.objectContaining({ code: 'invalid-field', editIndex: 0, file: DOC })])
    expect(plan.entries[0]?.editIndices).toEqual([1])
    const applied = await fixture.kernel.applyResource(request, { cwd: PROJECT })
    expect(applied.kind).toBe('plan-rejected')
    if (applied.kind === 'plan-rejected') expect(applied.rejections[0]?.editIndex).toBe(0)
    expect(fixture.fs.writes).toBe(0)
  })

  it('merges multiple edits into one atomic file write and reports net-zero unchanged without writing', async () => {
    const fixture = createKernelFixture()
    const merged = await fixture.kernel.applyResource({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [DESCRIPTION_EDIT, BODY_EDIT],
    }, { cwd: PROJECT })
    expect(merged.kind).toBe('report')
    if (merged.kind === 'report') {
      expect(merged.report.results).toEqual([{ ok: true, file: DOC, editIndices: [0, 1] }])
    }
    expect(fixture.fs.writes).toBe(1)
    expect(fixture.fs.renames).toBe(1)
    expect(fixture.fs.files.get(resolve(DOC))).toContain('New body')

    const unchangedFixture = createKernelFixture()
    const unchanged = await unchangedFixture.kernel.applyResource({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha body\n' }],
    }, { cwd: PROJECT })
    expect(unchanged.kind).toBe('report')
    if (unchanged.kind === 'report') {
      expect(unchanged.report.results).toEqual([{ ok: true, file: DOC, unchanged: true, editIndices: [0] }])
      expect(unchanged.report.digests.map((digest) => digest.resourceId)).toEqual(['agent:alpha'])
    }
    expect(unchangedFixture.fs.writes).toBe(0)
    expect(unchangedFixture.fs.renames).toBe(0)
  })

  it('returns write-stage failures as data rows with no digest read', async () => {
    const fixture = createKernelFixture()
    fixture.fs.failNextRename = true
    const applied = await fixture.kernel.applyResource({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [DESCRIPTION_EDIT],
    }, { cwd: PROJECT })
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.results).toEqual([expect.objectContaining({ ok: false, file: DOC, code: 'io-error' })])
    expect(applied.report.digests).toEqual([])
    expect(fixture.invalidations.agents).toEqual([])
  })

  it('rejects a representation projection failure without a partial report or resource', async () => {
    const fixture = createKernelFixture({ projectionFailure: true })
    const error = await fixture.kernel.applyResource({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [DESCRIPTION_EDIT],
    }, { cwd: PROJECT }).then(() => undefined, (caught: unknown) => caught as Error)
    expect(error?.message).toContain('post-write resource projection failed: projection exploded')
    expect(fixture.authorityReads).toBe(1)
    expect(fixture.fs.files.get(resolve(DOC))).toContain('description: second')
  })

  it('reads model representations for non-prompt edits and skips the read for DELETE', async () => {
    const fixture = createKernelFixture()
    const grouped = await fixture.kernel.applyResource({
      resource: { kind: 'model', name: 'alpha' },
      edits: [{ kind: 'setModelGroup', modelName: 'alpha', modelGroup: 'team' }],
    }, { cwd: PROJECT })
    expect(grouped.kind).toBe('report')
    if (grouped.kind === 'report') {
      expect(grouped.report.digests).toEqual([])
      expect(grouped.resource).toMatchObject({ modelName: 'alpha' })
    }
    expect(fixture.authorityReads).toBe(1)

    const deletedFixture = createKernelFixture()
    const deleted = await deletedFixture.kernel.applyResource({
      resource: { kind: 'model', name: 'alpha' },
      edits: [{ kind: 'deleteModel', modelName: 'alpha' }],
    }, { cwd: PROJECT })
    expect(deleted.kind).toBe('report')
    if (deleted.kind === 'report') {
      expect(deleted.report.digests).toEqual([])
      expect(deleted.resource).toBeUndefined()
    }
    expect(deletedFixture.authorityReads).toBe(0)
  })
})

describe('write kernel public facade: generic operations and coordination', () => {
  it('commits a prepared document plan through the generic operation with digests', async () => {
    const fixture = createKernelFixture()
    const plan: WritePlan = {
      entries: [{ agentName: 'alpha', file: DOC, content: '---\nname: Alpha\ndescription: generic\n---\nAlpha body\n', blockIds: ['prose'], baseText: DOC_TEXT }],
      rejections: [],
    }
    const report = await fixture.kernel.commitPrepared(plan, { cwd: PROJECT })
    expect(report.results).toEqual([{ ok: true, file: DOC }])
    expect(report.digests.map((digest) => digest.resourceId)).toEqual(['agent:alpha'])
    expect(fixture.fs.files.get(resolve(DOC))).toContain('description: generic')
  })

  it('applies one registry resource edit as a full unprojected report', async () => {
    const fixture = createKernelFixture()
    const report = await fixture.kernel.applyRegistryResourceEdit({
      kind: 'setModelGroup', modelName: 'alpha', modelGroup: 'team',
    }, { cwd: PROJECT })
    expect(report.results).toEqual([{ ok: true, file: REGISTRY, editIndices: [0] }])
    expect(report.digests).toEqual([])
    expect(fixture.fs.files.get(resolve(REGISTRY))).toContain('modelGroup: team')

    const rejected = await fixture.kernel.applyRegistryResourceEdit({
      kind: 'setSysPrompt', modelName: 'ghost', sysPrompt: 'x',
    }, { cwd: PROJECT })
    expect(rejected.results).toEqual([expect.objectContaining({ ok: false, code: 'not-found', editIndices: [0] })])
    expect(rejected.digests).toEqual([])
  })

  it('plans registry members without a base and commits planned files generically', async () => {
    const fixture = createKernelFixture()
    const outcome = await fixture.kernel.planRegistryMembers({
      kind: 'model',
      name: 'g',
      edits: [
        { kind: 'setAvailable', modelName: 'alpha', available: true },
        { kind: 'setAvailable', modelName: 'beta', available: true },
      ],
    }, { cwd: PROJECT })
    expect(outcome.plan.base).toBeUndefined()
    expect(outcome.plan.rejections).toEqual([])
    expect(outcome.plan.entries).toHaveLength(1)
    expect(outcome.plan.entries[0]).toMatchObject({ file: REGISTRY, editIndices: [0, 1] })
    expect(outcome.unchanged).toEqual([])
    const rows = await fixture.kernel.commitPlannedFiles(outcome.plan, outcome.unchanged)
    expect(rows).toEqual([{ ok: true, file: REGISTRY, editIndices: [0, 1] }])
    const content = fixture.fs.files.get(resolve(REGISTRY)) ?? ''
    expect(content).toContain('  alpha:\n    provider: openai\n    model: m1\n    modelGroup: g\n    available: true')
    expect(content).toContain('  beta:\n    provider: openai\n    model: m2\n    modelGroup: g\n    available: true')
  })

  it('serializes runExclusive actions on the single per-kernel lock', async () => {
    const { kernel } = createKernelFixture()
    const events: string[] = []
    let releaseFirst: () => void = () => {}
    const gate = new Promise<void>((resolveGate) => { releaseFirst = resolveGate })
    const first = kernel.runExclusive(async () => {
      events.push('first-start')
      await gate
      events.push('first-end')
      return 1
    })
    const second = kernel.runExclusive(async () => {
      events.push('second-start')
      return 2
    })
    await Promise.resolve()
    expect(events).toEqual(['first-start'])
    releaseFirst()
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2])
    expect(events).toEqual(['first-start', 'first-end', 'second-start'])
  })

  it('builds deterministic write bases and exposes the public scope invalidation primitives', async () => {
    const fixture = createKernelFixture()
    expect(writeBaseOf({ a: 1 })).toMatch(/^wbase:v1:b3s:/u)
    expect(writeBaseOf({ a: 1 })).toBe(writeBaseOf({ a: 1 }))
    expect(writeBaseOf({ a: 1 }, () => 'custom')).toBe('wbase:v1:custom')

    const scope = { cwd: PROJECT, projectRoot: PROJECT }
    fixture.kernel.invalidateScope(scope)
    expect(fixture.invalidations.agents).toEqual([PROJECT])
    expect(fixture.invalidations.aliases).toEqual([PROJECT])
    fixture.clearInvalidations()
    fixture.kernel.invalidateWriteScope(scope, [DOC])
    expect(fixture.invalidations.agents).toEqual([PROJECT])
    fixture.clearInvalidations()
    fixture.kernel.invalidateWriteScope(scope, [join(DSH_HOME, 'agents', 'x.agent.md')])
    expect(fixture.invalidations.agents).toEqual([undefined])
    fixture.clearInvalidations()
    fixture.kernel.invalidateWriteScope(scope, ['/elsewhere/file.md'])
    expect(fixture.invalidations.agents).toEqual([undefined])
    fixture.clearInvalidations()
    fixture.kernel.invalidateAll()
    expect(fixture.invalidations.agents).toEqual([undefined])
  })

  it('writes one prepared file through the public generic file helper', async () => {
    const fixture = createKernelFixture()
    const target = join(AGENTS_DIR, 'prepared.txt')
    const result = await writePreparedFile(target, 'hello', fixture.fs.fileSystem)
    expect(result).toEqual({ ok: true, file: target })
    expect(fixture.fs.files.get(resolve(target))).toBe('hello')
  })
})

describe('write kernel public facade: document plan helper remains usable', () => {
  it('exposes the pure document planner for parent legacy plan projection', () => {
    const doc = {
      agentName: 'alpha',
      path: DOC,
      source: 'project-dsh' as const,
      origin: 'user' as const,
      providerId: 'project-dsh',
      frontmatterText: 'name: Alpha\ndescription: first\n',
      bodyText: 'Alpha body\n',
      baseText: DOC_TEXT,
      framing: { kind: 'fenced' as const, opening: '---\n', closing: '---\n' },
      blocks: [
        { id: 'frontmatter' as const, kind: 'frontmatter' as const, file: DOC, text: 'name: Alpha\ndescription: first\n' },
        { id: 'prose' as const, kind: 'prose' as const, file: DOC, text: 'Alpha body\n' },
      ],
    }
    const plan = planDocumentEdits(doc, [DESCRIPTION_EDIT])
    expect(plan.entries).toHaveLength(1)
    expect(plan.entries[0]?.file).toBe(DOC)
  })
})
