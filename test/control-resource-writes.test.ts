import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  ControlClientError,
  foldWriteReport,
  InvalidWriteRequestError,
  MAX_EDITS,
  planDirtyEdits,
} from '../src/control/index.ts'
import { reportOrThrow } from '../src/control/client-contract/client-errors.ts'
import { planResourceEdits, validateResourceWriteRequest } from '../src/control/resource-writes.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type {
  DocumentEdit,
  RegistryEdit,
  ResourceWriteEdit,
  ResourceWriteRequest,
  WriteReport,
  WriteResult,
} from '../src/control/index.ts'
import type { ResourceWriteReadSet } from '../src/control/resource-writes.ts'

const PROJECT = '/res-proj'
const DSH_HOME = '/res-home'
const DOC_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const BETA_TEXT = '---\nname: Beta\ndescription: first\n---\nBeta body\n'
const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n  kimi:\n    provider: moonshot\n    model: kimi-2\n    available: false\naliases:\n  smart: [gpt5]\n'

const fixture = createControlFixture({
  projectRoot: PROJECT,
  dshHome: DSH_HOME,
  docText: DOC_TEXT,
  registryText: REGISTRY_TEXT,
  extraFiles: { [join(PROJECT, '.dsh', 'agents', 'beta', 'beta.agent.md')]: BETA_TEXT },
})
const { docPath: DOC, registryPath: REGISTRY, createCore } = fixture

const DESCRIPTION_EDIT: DocumentEdit = { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' }
const PROSE_EDIT: DocumentEdit = { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'New body\n' }
const SMART_REMAP: RegistryEdit = { kind: 'remapAlias', alias: 'smart', target: 'ghost' }

describe('resource write kernel: pure plan and readers', () => {
  it('plans agent edits purely, deterministically and with original edit indices', async () => {
    const core = createCore()
    const document = await core.compose('alpha', { cwd: PROJECT })
    const readSet: ResourceWriteReadSet = {
      kind: 'agent',
      name: 'alpha',
      scope: { cwd: PROJECT, projectRoot: PROJECT },
      document,
    }
    const edits: readonly ResourceWriteEdit[] = [DESCRIPTION_EDIT, PROSE_EDIT]
    const first = planResourceEdits(readSet, edits)
    const second = planResourceEdits(readSet, edits)
    expect(first).toEqual(second)
    expect(first.base).toMatch(/^wbase:v1:b3s:[A-Za-z0-9_-]{43}$/u)
    expect(first.base).not.toBe((await core.readState({ cwd: PROJECT })).token)
    expect(first.rejections).toEqual([])
    expect(first.entries).toHaveLength(1)
    expect(first.entries[0]).toMatchObject({
      agentName: 'alpha',
      resourceKind: 'agent',
      file: DOC,
      editIndices: [0, 1],
      baseText: DOC_TEXT,
    })
    expect(first.entries[0]?.content).toContain('description: second')
    expect(first.entries[0]?.content).toContain('New body')
  })

  it('rolls back one rejected edit while later edits continue, and keeps original input indices', async () => {
    const core = createCore()
    const document = await core.compose('alpha', { cwd: PROJECT })
    const readSet: ResourceWriteReadSet = { kind: 'agent', name: 'alpha', scope: { cwd: PROJECT, projectRoot: PROJECT }, document }
    const edits: readonly ResourceWriteEdit[] = [
      { kind: 'setFrontmatterField', agentName: 'alpha', field: 'spawn', value: 'sometimes' },
      DESCRIPTION_EDIT,
    ]
    const plan = planResourceEdits(readSet, edits)
    expect(plan.rejections).toEqual([
      {
        code: 'invalid-field',
        message: expect.any(String),
        messageKey: 'diagnostic.write.invalidField.spawnMustBeSpawnOrFork',
        params: { value: 'sometimes' },
        editIndex: 0,
        file: DOC,
      },
    ])
    expect(plan.entries[0]?.editIndices).toEqual([1])
    expect(plan.entries[0]?.content).not.toContain('spawn')
  })

  it('plans model-entry and alias resources in virtual order and merges them into one file entry', () => {
    const registrySet = (kind: 'model' | 'alias', name: string): ResourceWriteReadSet => ({
      kind,
      name,
      scope: { cwd: PROJECT, projectRoot: PROJECT },
      layers: [{ source: 'project-dsh', path: REGISTRY, exists: true, text: REGISTRY_TEXT, readError: undefined }],
      snapshotModels: [],
      snapshotAliases: [],
    })
    const modelEdits: readonly RegistryEdit[] = [
      { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', sysPrompt: 'Hi', source: 'project-dsh' },
      { kind: 'setSysPrompt', modelName: 'fresh', sysPrompt: 'Hello' },
      { kind: 'setAvailable', modelName: 'fresh', available: false },
    ]
    const modelPlan = planResourceEdits(registrySet('model', 'fresh'), modelEdits)
    expect(modelPlan.rejections).toEqual([])
    expect(modelPlan.entries).toHaveLength(1)
    expect(modelPlan.entries[0]).toMatchObject({ resourceKind: 'model', resourceName: 'fresh', editIndices: [0, 1, 2], file: REGISTRY, baseText: REGISTRY_TEXT })
    expect(modelPlan.entries[0]?.content).toContain('  fresh:\n    provider: vendor\n    model: m\n    sysPrompt: Hello\n    available: false')

    const aliasEdits: readonly RegistryEdit[] = [
      { kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' },
      { kind: 'remapAlias', alias: 'fast', target: 'kimi' },
    ]
    const aliasPlan = planResourceEdits(registrySet('alias', 'fast'), aliasEdits)
    expect(aliasPlan.rejections).toEqual([])
    expect(aliasPlan.entries).toHaveLength(1)
    expect(aliasPlan.entries[0]?.editIndices).toEqual([0, 1])
    expect(aliasPlan.entries[0]?.content).toContain('  fast: [kimi]')
  })

  it('rejects disallowed kinds, identity mismatches, over-cap batches and unknown resources as envelope invalid-request', async () => {
    const core = createCore()
    const bad = [
      { resource: { kind: 'group', name: 'g' }, edits: [] },
      { resource: { kind: 'model', name: 'gpt5' }, edits: [{ kind: 'setBlockText', agentName: 'gpt5', blockId: 'prose', text: 'x' }] },
      { resource: { kind: 'alias', name: 'smart' }, edits: [{ kind: 'setAvailable', modelName: 'gpt5', available: false }] },
      { resource: { kind: 'model', name: 'gpt5' }, edits: [{ kind: 'setAvailable', modelName: 'other', available: false }] },
      { resource: { kind: 'alias', name: 'smart' }, edits: [{ kind: 'remapAlias', alias: 'other', target: 'gpt5' }] },
      { resource: { kind: 'agent', name: 'alpha' }, edits: [{ kind: 'setBlockText', agentName: 'beta', blockId: 'prose', text: 'x' }] },
    ] as unknown as ResourceWriteRequest[]
    for (const request of bad) {
      expect(() => validateResourceWriteRequest(request)).toThrow(InvalidWriteRequestError)
    }
    const tooMany: ResourceWriteRequest = {
      resource: { kind: 'model', name: 'gpt5' },
      edits: Array.from({ length: MAX_EDITS + 1 }, () => ({ kind: 'setAvailable', modelName: 'gpt5', available: false } as const)),
    }
    expect(() => validateResourceWriteRequest(tooMany)).toThrow(`edits exceeds ${MAX_EDITS} entries`)

    await expect(core.planResource({ resource: { kind: 'agent', name: 'ghost' }, edits: [] }, { cwd: PROJECT }))
      .rejects.toMatchObject({ name: 'InvalidWriteRequestError', code: 'invalid-request' })
    await expect(core.planResource({ resource: { kind: 'model', name: 'ghost' }, edits: [{ kind: 'setAvailable', modelName: 'ghost', available: false }] }, { cwd: PROJECT }))
      .rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(core.planResource(tooMany, { cwd: PROJECT })).rejects.toBeInstanceOf(InvalidWriteRequestError)
  })

  it('supports an injected base digest through the core and a distinct prefix/format', async () => {
    const core = fixture.createCore({ writeBaseDigest: (manifest) => `custom:${JSON.stringify(manifest).length}` })
    const request: ResourceWriteRequest = { resource: { kind: 'agent', name: 'alpha' }, edits: [DESCRIPTION_EDIT] }
    const first = await core.planResource(request, { cwd: PROJECT })
    const second = await core.planResource(request, { cwd: PROJECT })
    expect(first.base).toBe(second.base)
    expect(first.base).toMatch(/^wbase:v1:custom:/u)
    expect((first.base ?? '').startsWith((await core.readState({ cwd: PROJECT })).token)).toBe(false)
  })
})

describe('resource write kernel: apply, base and unchanged', () => {
  it('applies an agent resource plan with editIndices and post-write digests', async () => {
    const core = createCore()
    const request: ResourceWriteRequest = { resource: { kind: 'agent', name: 'alpha' }, edits: [DESCRIPTION_EDIT] }
    const plan = await core.planResource(request, { cwd: PROJECT })
    const applied = await core.applyResourcePlan({ ...request, base: plan.base }, { cwd: PROJECT })
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.results).toEqual([{ ok: true, file: DOC, editIndices: [0] }])
    expect(applied.report.digests.map((digest) => digest.resourceId)).toEqual(['agent:alpha'])
    expect(core.files.get(DOC)).toContain('description: second')
  })

  it('returns stale-plan with zero writes on a changed read set, and replans when base is omitted', async () => {
    const core = createCore()
    const request: ResourceWriteRequest = { resource: { kind: 'agent', name: 'alpha' }, edits: [DESCRIPTION_EDIT] }
    const plan = await core.planResource(request, { cwd: PROJECT })
    const external = '---\nname: Alpha\ndescription: external\n---\nAlpha body\n'
    core.files.set(DOC, external)
    const stale = await core.applyResourcePlan({ ...request, base: plan.base }, { cwd: PROJECT })
    expect(stale).toEqual({ kind: 'stale-plan' })
    expect(core.files.get(DOC)).toBe(external)

    const replanned = await core.applyResourcePlan(request, { cwd: PROJECT })
    expect(replanned.kind).toBe('report')
    expect(core.files.get(DOC)).toContain('description: second')
  })

  it('checks base before plan rejections', async () => {
    const core = createCore()
    const request: ResourceWriteRequest = {
      resource: { kind: 'alias', name: 'fast' },
      edits: [{ kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' }],
    }
    const plan = await core.planResource(request, { cwd: PROJECT })
    core.files.set(REGISTRY, REGISTRY_TEXT + '  fast: [gpt5]\n')
    const stale = await core.applyResourcePlan({ ...request, base: plan.base }, { cwd: PROJECT })
    expect(stale).toEqual({ kind: 'stale-plan' })
    const rejected = await core.applyResourcePlan(request, { cwd: PROJECT })
    expect(rejected.kind).toBe('plan-rejected')
    if (rejected.kind !== 'plan-rejected') return
    expect(rejected.rejections[0]).toMatchObject({ code: 'invalid-edit', messageKey: 'diagnostic.write.invalidEdit.aliasAlreadyExists' })
  })

  it('merges model add + updates into one atomic write and emits the model digest', async () => {
    const core = createCore()
    const request: ResourceWriteRequest = {
      resource: { kind: 'model', name: 'fresh' },
      edits: [
        { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', sysPrompt: 'Hi', source: 'project-dsh' },
        { kind: 'setSysPrompt', modelName: 'fresh', sysPrompt: 'Hello' },
        { kind: 'setAvailable', modelName: 'fresh', available: false },
      ],
    }
    const applied = await core.applyResourcePlan(request, { cwd: PROJECT })
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.results).toEqual([{ ok: true, file: REGISTRY, editIndices: [0, 1, 2] }])
    expect(applied.report.digests.map((digest) => digest.resourceId)).toEqual(['model:fresh'])
    expect(applied.report.digests[0]?.entryETag).toMatch(/^b3s:/u)
    expect(core.files.get(REGISTRY)).toContain('sysPrompt: Hello')
  })

  it('rejects a later edit in the virtual state and applies none of the batch', async () => {
    const core = createCore()
    const request: ResourceWriteRequest = {
      resource: { kind: 'model', name: 'gpt5' },
      edits: [
        { kind: 'deleteModel', modelName: 'gpt5' },
        { kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'x' },
      ],
    }
    const plan = await core.planResource(request, { cwd: PROJECT })
    expect(plan.entries[0]?.editIndices).toEqual([0])
    expect(plan.rejections).toEqual([
      expect.objectContaining({ code: 'not-found', editIndex: 1, messageKey: 'diagnostic.write.notFound.entryMissing' }),
    ])
    const before = core.files.get(REGISTRY)
    const applied = await core.applyResourcePlan(request, { cwd: PROJECT })
    expect(applied.kind).toBe('plan-rejected')
    expect(core.files.get(REGISTRY)).toBe(before)
  })

  it('applies alias add + remap batches and validates remap targets', async () => {
    const core = createCore()
    const batch: ResourceWriteRequest = {
      resource: { kind: 'alias', name: 'fast' },
      edits: [
        { kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' },
        { kind: 'remapAlias', alias: 'fast', target: 'kimi' },
      ],
    }
    const ok = await core.applyResourcePlan(batch, { cwd: PROJECT })
    expect(ok.kind).toBe('report')
    expect(core.files.get(REGISTRY)).toContain('  fast: [kimi]')

    const before = core.files.get(REGISTRY)
    const bad: ResourceWriteRequest = { resource: { kind: 'alias', name: 'smart' }, edits: [SMART_REMAP] }
    const plan = await core.planResource(bad, { cwd: PROJECT })
    expect(plan.rejections).toEqual([
      expect.objectContaining({
        code: 'invalid-edit',
        editIndex: 0,
        messageKey: 'diagnostic.write.invalidEdit.aliasTargetUnknown',
        params: { target: 'ghost' },
      }),
    ])
    expect(plan.rejections[0]?.file).toBeUndefined()
    const refused = await core.applyResourcePlan(bad, { cwd: PROJECT })
    expect(refused.kind).toBe('plan-rejected')
    expect(core.files.get(REGISTRY)).toBe(before)
  })

  it('refuses read-only built-in resources from the resource adapter', async () => {
    const core = fixture.createCore({ readDefaultPair: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) })
    const modelPlan = await core.planResource({
      resource: { kind: 'model', name: 'dsh-default' },
      edits: [{ kind: 'setSysPrompt', modelName: 'dsh-default', sysPrompt: 'x' }],
    }, { cwd: PROJECT })
    expect(modelPlan.rejections).toEqual([
      expect.objectContaining({ code: 'read-only', messageKey: 'diagnostic.write.readOnly.notUserEditable' }),
    ])
    const aliasPlan = await core.planResource({
      resource: { kind: 'alias', name: 'dsh-default' },
      edits: [{ kind: 'remapAlias', alias: 'dsh-default', target: 'gpt5' }],
    }, { cwd: PROJECT })
    expect(aliasPlan.rejections[0]).toMatchObject({ code: 'read-only' })
  })

  it('reports net-zero agent and registry writes as unchanged without rewriting disk', async () => {
    const core = createCore()
    const writeNew = vi.spyOn(core.fileSystem, 'writeNewFile')
    const rename = vi.spyOn(core.fileSystem, 'renameFile')
    const agentRequest: ResourceWriteRequest = {
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha body\n' }],
    }
    const plan = await core.planResource(agentRequest, { cwd: PROJECT })
    expect(plan.entries).toEqual([])
    expect(plan.rejections).toEqual([])
    const applied = await core.applyResourcePlan(agentRequest, { cwd: PROJECT })
    expect(applied.kind).toBe('report')
    if (applied.kind === 'report') {
      expect(applied.report.results).toEqual([{ ok: true, file: DOC, unchanged: true, editIndices: [0] }])
    }

    const legacy = await core.applyRegistryEdit({ kind: 'setAvailable', modelName: 'kimi', available: false }, { cwd: PROJECT })
    expect(legacy.results).toEqual([{ ok: true, file: REGISTRY }])
    expect(legacy.results[0]).not.toHaveProperty('unchanged')
    expect(legacy.results[0]).not.toHaveProperty('editIndices')
    expect(writeNew).not.toHaveBeenCalled()
    expect(rename).not.toHaveBeenCalled()
  })

  it('validates remapAlias unknown targets on the legacy adapter too', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit(SMART_REMAP, { cwd: PROJECT })
    expect(report.results[0]).toMatchObject({
      ok: false,
      code: 'invalid-edit',
      messageKey: 'diagnostic.write.invalidEdit.aliasTargetUnknown',
      params: { target: 'ghost' },
    })
    expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('creates a missing registry layer for addModel without a base read error', async () => {
    const core = createCore()
    core.files.delete(REGISTRY)
    const report = await core.applyRegistryEdit({
      kind: 'addModel',
      modelName: 'fresh',
      provider: 'vendor',
      model: 'm',
      source: 'project-dsh',
    }, { cwd: PROJECT })
    expect(report.results).toEqual([{ ok: true, file: REGISTRY }])
    expect(core.files.get(REGISTRY)).toContain('fresh:')
  })
})

describe('resource write kernel: single write critical section', () => {
  it('serializes concurrent resource applies so the second read waits for the first write', async () => {
    const core = createCore()
    const original = core.fileSystem.readTextFile.bind(core.fileSystem)
    let reads = 0
    let releaseFirst: () => void = () => {}
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
    let firstStarted: () => void = () => {}
    const firstReadStarted = new Promise<void>((resolve) => { firstStarted = resolve })
    vi.spyOn(core.fileSystem, 'readTextFile').mockImplementation(async (path) => {
      reads += 1
      if (reads === 1) {
        firstStarted()
        await gate
      }
      return await original(path)
    })
    const first = core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'one' }],
    }, { cwd: PROJECT })
    await firstReadStarted
    const second = core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'two' }],
    }, { cwd: PROJECT })
    await Promise.resolve()
    expect(reads).toBe(1)
    releaseFirst()
    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(firstResult.kind).toBe('report')
    expect(secondResult.kind).toBe('report')
    expect(core.files.get(DOC)).toContain('description: two')
  })

  it('serializes the legacy registry adapter behind an in-flight resource apply', async () => {
    const core = createCore()
    const original = core.fileSystem.readTextFile.bind(core.fileSystem)
    let reads = 0
    let releaseFirst: () => void = () => {}
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
    let firstStarted: () => void = () => {}
    const firstReadStarted = new Promise<void>((resolve) => { firstStarted = resolve })
    vi.spyOn(core.fileSystem, 'readTextFile').mockImplementation(async (path) => {
      reads += 1
      if (reads === 1) {
        firstStarted()
        await gate
      }
      return await original(path)
    })
    const first = core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [DESCRIPTION_EDIT],
    }, { cwd: PROJECT })
    await firstReadStarted
    const legacy = core.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false }, { cwd: PROJECT })
    await Promise.resolve()
    expect(reads).toBe(1)
    releaseFirst()
    const [firstResult, legacyReport] = await Promise.all([first, legacy])
    expect(firstResult.kind).toBe('report')
    expect(legacyReport.results).toEqual([{ ok: true, file: REGISTRY }])
  })
})

describe('planDirtyEdits legacy grouping fixes (#226)', () => {
  it('reports original input indices across groups and rejects every unknown-agent edit', async () => {
    const core = createCore()
    const dirty: readonly DocumentEdit[] = [
      DESCRIPTION_EDIT,
      { kind: 'setFrontmatterField', agentName: 'ghost', field: 'description', value: 'x' },
      { kind: 'setFrontmatterField', agentName: 'alpha', field: 'spawn', value: 'sometimes' },
      { kind: 'setFrontmatterField', agentName: 'ghost', field: 'description', value: 'y' },
      { kind: 'setFrontmatterField', agentName: 'beta', field: 'description', value: 'beta second' },
    ]
    const plan = await planDirtyEdits(core, dirty, { cwd: PROJECT })
    expect(plan.rejections.map((rejection) => [rejection.code, rejection.editIndex])).toEqual([
      ['unknown-agent', 1],
      ['invalid-field', 2],
      ['unknown-agent', 3],
    ])
    for (const rejection of plan.rejections) expect(rejection.file).toBeUndefined()
    expect(plan.entries.map((entry) => entry.agentName)).toEqual(['alpha', 'beta'])
    expect(plan.entries.every((entry) => !('editIndices' in entry))).toBe(true)
  })
})

describe('write report state folding (#227/#228)', () => {
  const failure = (code: string, message: string): WriteResult => ({ ok: false, file: '/f', code, message } as WriteResult)
  const reportOf = (results: readonly WriteResult[]): WriteReport => ({ results, digests: [] })

  it('folds by global severity and picks the message from the deciding severity layer', () => {
    const conflictReport = reportOf([
      failure('invalid-content', 'bad content'),
      failure('not-found', 'gone'),
      failure('read-only', 'read only'),
      failure('conflict', 'changed on disk'),
    ])
    expect(foldWriteReport(conflictReport)).toMatchObject({
      status: 409,
      code: 'conflict',
      message: 'changed on disk',
    })

    const readOnlyReport = reportOf([failure('io-error', 'io'), failure('not-found', 'gone'), failure('read-only', 'read only')])
    expect(foldWriteReport(readOnlyReport)).toMatchObject({ status: 409, code: 'read-only', message: 'read only' })

    const notFoundReport = reportOf([failure('io-error', 'io'), failure('not-found', 'gone')])
    expect(foldWriteReport(notFoundReport)).toMatchObject({ status: 404, code: 'not-found', message: 'gone' })

    const internalReport = reportOf([failure('invalid-content', 'bad content'), failure('io-error', 'io'), failure('invalid-edit', 'bad edit')])
    expect(foldWriteReport(internalReport)).toMatchObject({ status: 500, code: 'internal', message: 'bad content' })

    const successReport = reportOf([{ ok: true, file: '/f' }])
    expect(foldWriteReport(successReport)).toEqual({ status: 200, code: undefined, message: undefined, failure: undefined })
  })

  it('reportOrThrow uses the deciding layer message and carries the report', () => {
    const report = reportOf([failure('io-error', 'io failed'), failure('conflict', 'changed on disk')])
    let caught: unknown
    try {
      reportOrThrow(report)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ControlClientError)
    expect(caught).toMatchObject({ status: 409, code: 'conflict', message: 'changed on disk', report })
  })
})
