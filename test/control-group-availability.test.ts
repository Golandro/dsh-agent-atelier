import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  createControlCore,
  createControlHandler,
  foldWriteReport,
  InvalidWriteRequestError,
} from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import {
  groupAvailabilityMembersOf,
  normalizeGroupAvailabilityRequest,
  planGroupAvailability,
} from '../src/control/model-group/index.ts'
import { createControlFixture } from './support/control-fixture.ts'
import { createMemoryFileSystem } from './support/memory.ts'

import type {
  AgentRegistry,
  AliasRegistry,
  AliasRegistryLayerSnapshot,
  AliasRegistrySnapshot,
  ModelDefinition,
} from '../src/contract/index.ts'
import type { ControlCore, GroupAvailabilityRequest } from '../src/control/index.ts'

const PROJECT = '/avail-proj'
const HOME = '/avail-home'

const REGISTRY_TEXT = [
  'models:',
  '  alpha:',
  '    provider: p',
  '    model: m1',
  '    modelGroup: g',
  '  beta:',
  '    provider: p',
  '    model: m2',
  '    modelGroup: g',
  '    available: false',
  '  gamma:',
  '    provider: p',
  '    model: m3',
  '    modelGroup: g',
  '  solo:',
  '    provider: p',
  '    model: m4',
].join('\n') + '\n'

const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, registryText: REGISTRY_TEXT })
const REGISTRY = fixture.registryPath

const MARKER = { [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE, 'content-type': 'application/json' }

async function dispatch(
  core: ControlCore,
  method: string,
  pathname: string,
  body: unknown,
  headers: Record<string, string> = MARKER,
) {
  return await dispatchControlRequest({
    control: core,
    method,
    pathname,
    search: new URLSearchParams(),
    headers,
    bodyText: body === undefined ? null : JSON.stringify(body),
    scanId: 1,
  })
}

function emptyAgents(): AgentRegistry {
  return {
    get: async () => undefined,
    list: async () => [],
    diagnostics: async () => [],
    invalidate: () => {},
  }
}

function stubAliasRegistry(
  snapshot: () => Promise<AliasRegistrySnapshot>,
  layers: () => Promise<readonly AliasRegistryLayerSnapshot[]>,
): AliasRegistry {
  return {
    snapshot,
    layers,
    getAlias: async () => undefined,
    getModel: async () => undefined,
    diagnostics: async () => [],
    invalidate: () => {},
  }
}

function model(overrides: Partial<ModelDefinition> & Pick<ModelDefinition, 'modelName'>): ModelDefinition {
  return {
    provider: 'p',
    model: overrides.modelName,
    available: true,
    modelGroup: 'g',
    source: 'project-dsh',
    path: REGISTRY,
    ...overrides,
  }
}

function layerOf(declarations: readonly { readonly modelName: string; readonly available: boolean; readonly modelGroup?: string }[]): AliasRegistryLayerSnapshot[] {
  return [{
    source: 'project-dsh',
    path: REGISTRY,
    fileExists: true,
    models: declarations.map((entry) => ({
      modelName: entry.modelName,
      provider: 'p',
      model: entry.modelName,
      available: entry.available,
      ...(entry.modelGroup === undefined ? {} : { modelGroup: entry.modelGroup }),
    })),
    aliases: [],
  }]
}

describe('group availability write face: core expansion', () => {
  it('opens only the declared-false triggers and returns the top-level report shape', async () => {
    const core = fixture.createCore()
    const open = await core.applyGroupAvailability({ cwd: PROJECT, group: 'g', action: 'open' })
    expect(open.kind).toBe('report')
    if (open.kind !== 'report') return
    expect(open.report.group).toBe('g')
    expect(open.report.action).toBe('open')
    expect(open.report.skipped).toEqual([])
    expect(open.report.digests).toEqual([])
    expect(open.report.unchanged).toBeUndefined()
    expect(open.report.results).toHaveLength(1)
    expect(open.report.results[0]).toMatchObject({ ok: true, file: REGISTRY })
    expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT.replace('available: false', 'available: true'))

    const spy = vi.spyOn(core.fileSystem, 'writeNewFile')
    const again = await core.applyGroupAvailability({ group: 'g', action: 'open' })
    expect(again.kind).toBe('report')
    if (again.kind !== 'report') return
    expect(again.report).toMatchObject({ group: 'g', action: 'open', results: [], skipped: [], digests: [], unchanged: true })
    expect(spy).not.toHaveBeenCalled()
  })

  it('closes every writable declared-true member and converges to unchanged', async () => {
    const core = fixture.createCore()
    const closed = await core.applyGroupAvailability({ group: 'g', action: 'close' })
    expect(closed.kind).toBe('report')
    if (closed.kind !== 'report') return
    expect(closed.report).toMatchObject({ group: 'g', action: 'close', skipped: [], digests: [] })
    expect(closed.report.unchanged).toBeUndefined()
    expect(closed.report.results).toHaveLength(1)
    const text = core.files.get(REGISTRY) ?? ''
    expect(text).toContain('  alpha:\n    provider: p\n    model: m1\n    modelGroup: g\n    available: false')
    expect(text).toContain('  gamma:\n    provider: p\n    model: m3\n    modelGroup: g\n    available: false')
    expect(text).toContain('  beta:\n    provider: p\n    model: m2\n    modelGroup: g\n    available: false')

    const again = await core.applyGroupAvailability({ group: 'g', action: 'close' })
    expect(again.kind).toBe('report')
    if (again.kind !== 'report') return
    expect(again.report).toMatchObject({ results: [], skipped: [], digests: [], unchanged: true })
    expect(core.files.get(REGISTRY)).toBe(text)

    const reopened = await core.applyGroupAvailability({ group: 'g', action: 'open' })
    expect(reopened.kind).toBe('report')
    if (reopened.kind !== 'report') return
    expect(reopened.report.results).toHaveLength(1)
    expect(core.files.get(REGISTRY)).not.toContain('available: false')
  })

  it('rejects a missing group, an invalid key and a malformed envelope as data or invalid-request', async () => {
    const core = fixture.createCore()
    const missing = await core.applyGroupAvailability({ group: 'ghost', action: 'open' })
    expect(missing.kind).toBe('plan-rejected')
    if (missing.kind === 'plan-rejected') {
      expect(missing.rejections).toEqual([
        expect.objectContaining({ code: 'not-found', messageKey: 'diagnostic.write.notFound.entryMissing', groupKey: 'ghost', action: 'open' }),
      ])
    }
    const invalidKey = await core.applyGroupAvailability({ group: '', action: 'open' })
    expect(invalidKey.kind).toBe('plan-rejected')
    if (invalidKey.kind === 'plan-rejected') {
      expect(invalidKey.rejections[0]).toMatchObject({ code: 'invalid-group-key', messageKey: 'diagnostic.write.invalidGroupKey', groupKey: '', action: 'open' })
      expect(invalidKey.rejections[0]?.params).toMatchObject({ group: '', reason: 'empty' })
    }
    const nulKey = await core.applyGroupAvailability({ group: 'g\u0000x', action: 'close' })
    expect(nulKey.kind === 'plan-rejected' && nulKey.rejections[0]?.code).toBe('invalid-group-key')
    await expect(core.applyGroupAvailability({ group: 'g', action: 'open', layer: 'project-dsh' } as unknown as GroupAvailabilityRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(core.applyGroupAvailability({ group: 'g', action: 'toggle' } as unknown as GroupAvailabilityRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(core.applyGroupAvailability({ group: 1, action: 'open' } as unknown as GroupAvailabilityRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(core.applyGroupAvailability({ group: 'g', action: 'open', cwd: 1 } as unknown as GroupAvailabilityRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
  })

  it('rejects a read-only open trigger with member/file/reason data and zero writes', async () => {
    const { files, fileSystem } = createMemoryFileSystem({ [REGISTRY]: REGISTRY_TEXT })
    const core = createControlCore({
      agentRegistry: emptyAgents(),
      aliasRegistry: stubAliasRegistry(
        async () => ({ models: [model({ modelName: 'alpha', available: false, source: 'built-in', path: undefined })], aliases: [] }),
        async () => layerOf([{ modelName: 'alpha', available: false }]),
      ),
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => HOME,
    })
    const result = await core.applyGroupAvailability({ group: 'g', action: 'open' })
    expect(result.kind).toBe('plan-rejected')
    if (result.kind !== 'plan-rejected') return
    expect(result.rejections).toEqual([
      expect.objectContaining({
        code: 'read-only',
        messageKey: 'diagnostic.write.readOnly.notUserEditable',
        member: 'alpha',
        reason: 'built-in',
        file: REGISTRY,
        groupKey: 'g',
        action: 'open',
      }),
    ])
    expect(result.rejections[0]?.params).toMatchObject({ group: 'g', action: 'open', member: 'alpha', reason: 'built-in' })
    expect(files.get(REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('closes writable members while skipping read-only ones in the top-level skipped list', async () => {
    const text = [
      'models:',
      '  alpha:',
      '    provider: p',
      '    model: m1',
      '    modelGroup: g',
      '    available: true',
      '  beta:',
      '    provider: p',
      '    model: m2',
      '    modelGroup: g',
      '    available: true',
    ].join('\n') + '\n'
    const { files, fileSystem } = createMemoryFileSystem({ [REGISTRY]: text })
    const core = createControlCore({
      agentRegistry: emptyAgents(),
      aliasRegistry: stubAliasRegistry(
        async () => ({
          models: [
            model({ modelName: 'alpha', source: 'built-in', path: undefined }),
            model({ modelName: 'beta', source: 'project-dsh', path: REGISTRY }),
          ],
          aliases: [],
        }),
        async () => layerOf([
          { modelName: 'alpha', available: true },
          { modelName: 'beta', available: true },
        ]),
      ),
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => HOME,
    })
    const result = await core.applyGroupAvailability({ group: 'g', action: 'close' })
    expect(result.kind).toBe('report')
    if (result.kind !== 'report') return
    expect(result.report.skipped).toEqual([{ name: 'alpha', reason: 'built-in' }])
    expect(result.report.results).toHaveLength(1)
    const after = files.get(REGISTRY) ?? ''
    expect(after).toContain('  alpha:\n    provider: p\n    model: m1\n    modelGroup: g\n    available: true')
    expect(after).toContain('  beta:\n    provider: p\n    model: m2\n    modelGroup: g\n    available: false')
  })

  it('an unavailable group with no writable close target is an idempotent success carrying skipped', async () => {
    const { files, fileSystem } = createMemoryFileSystem({ [REGISTRY]: REGISTRY_TEXT })
    const core = createControlCore({
      agentRegistry: emptyAgents(),
      aliasRegistry: stubAliasRegistry(
        async () => ({
          models: [
            model({ modelName: 'alpha', available: false, source: 'built-in', path: undefined }),
          ],
          aliases: [],
        }),
        async () => layerOf([{ modelName: 'alpha', available: true }]),
      ),
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => HOME,
    })
    const result = await core.applyGroupAvailability({ group: 'g', action: 'close' })
    expect(result.kind).toBe('report')
    if (result.kind !== 'report') return
    expect(result.report).toMatchObject({
      group: 'g',
      action: 'close',
      results: [],
      digests: [],
      skipped: [{ name: 'alpha', reason: 'built-in' }],
      unchanged: true,
    })
    expect(files.get(REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('a still-available group with only read-only members rejects close as read-only', async () => {
    const { files, fileSystem } = createMemoryFileSystem({ [REGISTRY]: REGISTRY_TEXT })
    const core = createControlCore({
      agentRegistry: emptyAgents(),
      aliasRegistry: stubAliasRegistry(
        async () => ({
          models: [
            model({ modelName: 'alpha', source: 'built-in', path: undefined }),
          ],
          aliases: [],
        }),
        async () => layerOf([{ modelName: 'alpha', available: true }]),
      ),
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => HOME,
    })
    const result = await core.applyGroupAvailability({ group: 'g', action: 'close' })
    expect(result.kind).toBe('plan-rejected')
    if (result.kind !== 'plan-rejected') return
    expect(result.rejections).toEqual([
      expect.objectContaining({ code: 'read-only', member: 'alpha', reason: 'built-in', action: 'close' }),
    ])
    expect(files.get(REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('conservatively invalidates both registries on zero-write successes and rejections', async () => {
    const text = 'models:\n  alpha:\n    provider: p\n    model: m1\n    modelGroup: g\n    available: true\n'
    const { fileSystem } = createMemoryFileSystem({ [REGISTRY]: text })
    let agentInvalidations = 0
    let aliasInvalidations = 0
    const agentRegistry: AgentRegistry = { ...emptyAgents(), invalidate: () => { agentInvalidations += 1 } }
    const aliasRegistry: AliasRegistry = {
      ...stubAliasRegistry(
        async () => ({ models: [model({ modelName: 'alpha' })], aliases: [] }),
        async () => layerOf([{ modelName: 'alpha', available: true }]),
      ),
      invalidate: () => { aliasInvalidations += 1 },
    }
    const core = createControlCore({
      agentRegistry,
      aliasRegistry,
      fileSystem,
      resolveProjectRoot: () => PROJECT,
      resolveDshHome: () => HOME,
    })
    const unchanged = await core.applyGroupAvailability({ group: 'g', action: 'open' })
    expect(unchanged.kind === 'report' && unchanged.report.unchanged).toBe(true)
    expect([agentInvalidations, aliasInvalidations]).toEqual([1, 1])
    const rejected = await core.applyGroupAvailability({ group: 'ghost', action: 'close' })
    expect(rejected.kind).toBe('plan-rejected')
    expect([agentInvalidations, aliasInvalidations]).toEqual([2, 2])
  })

  it('continues across files on a write-stage failure and folds the full report', async () => {
    const projectRegistry = fixture.registryPath
    const userRegistry = join(HOME, 'agents', 'registry.yaml')
    const twoLayer = createControlFixture({
      projectRoot: PROJECT,
      dshHome: HOME,
      registryText: REGISTRY_TEXT,
      extraFiles: { [userRegistry]: 'models:\n  delta:\n    provider: p\n    model: m5\n    modelGroup: g\n' },
    })
    const core = twoLayer.createCore()
    const originalRename = core.fileSystem.renameFile.bind(core.fileSystem)
    vi.spyOn(core.fileSystem, 'renameFile').mockImplementation(async (from, to) => {
      if (to === projectRegistry) throw new Error('disk full')
      await originalRename(from, to)
    })
    const result = await core.applyGroupAvailability({ group: 'g', action: 'close' })
    expect(result.kind).toBe('report')
    if (result.kind !== 'report') return
    expect(result.report.results).toHaveLength(2)
    expect(result.report.results.some((row) => !row.ok && row.file === projectRegistry)).toBe(true)
    expect(result.report.results.some((row) => row.ok && row.file === userRegistry)).toBe(true)
    expect(result.report.unchanged).toBeUndefined()
    expect(foldWriteReport(result.report)).toMatchObject({ status: 500, code: 'internal' })
    expect(core.files.get(userRegistry)).toContain('    available: false')
    expect(core.files.get(projectRegistry)).toBe(REGISTRY_TEXT)
  })
})

describe('group availability write face: REST and RPC', () => {
  it('serves PATCH /model-groups/availability with envelope fences and error statuses', async () => {
    const core = fixture.createCore()
    const missingMarker = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/availability', { group: 'g', action: 'open' }, { 'content-type': 'application/json' })
    expect(missingMarker.status).toBe(403)
    const wrongMethod = await dispatch(core, 'GET', '/agent-atelier/model-groups/availability', undefined, {})
    expect(wrongMethod.status).toBe(405)

    const ok = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/availability', { cwd: PROJECT, group: 'g', action: 'open' })
    expect(ok.status).toBe(200)
    const body = ok.body as { cwd: string; report: { group: string; action: string; skipped: unknown[]; digests: unknown[]; results: unknown[] } }
    expect(body.cwd).toBe(PROJECT)
    expect(body.report).toMatchObject({ group: 'g', action: 'open', skipped: [], digests: [] })
    expect(body.report.results).toHaveLength(1)

    const rejected = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/availability', { cwd: PROJECT, group: 'ghost', action: 'close' })
    expect(rejected.status).toBe(400)
    const rejectedBody = rejected.body as { error: { code: string }; rejections: { code: string }[] }
    expect(rejectedBody.error.code).toBe('edit-rejected')
    expect(rejectedBody.rejections[0]?.code).toBe('not-found')

    const unknownField = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/availability', { cwd: PROJECT, group: 'g', action: 'open', base: 'x' })
    expect(unknownField.status).toBe(400)
    expect((unknownField.body as { error: { code: string } }).error.code).toBe('invalid-request')
    const badAction = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/availability', { cwd: PROJECT, group: 'g', action: 'toggle' })
    expect(badAction.status).toBe(400)
    expect((badAction.body as { error: { code: string } }).error.code).toBe('invalid-request')
  })

  it('serves the unary RPC applyGroupAvailability with report and RemoteError mapping', async () => {
    const core = fixture.createCore()
    const service = createHostEndpoint(createControlHandler({ core })).service
    const answer = await service.applyGroupAvailability({ group: 'g', action: 'open' }, PROJECT)
    expect(answer.cwd).toBe(PROJECT)
    expect(answer.report.group).toBe('g')
    expect(answer.report.action).toBe('open')
    expect(answer.report.skipped).toEqual([])
    expect(answer.report.digests).toEqual([])
    const endpoint = createHostEndpoint(createControlHandler({ core }))
    const descriptor = endpoint.contribution.invocations.find((entry) => entry.method === 'applyGroupAvailability')
    const encode = (descriptor?.result as { encode?: (value: unknown) => unknown } | undefined)?.encode
    expect(typeof encode).toBe('function')
    expect(() => encode?.({ cwd: PROJECT, report: { group: 'g', action: 'open', results: [], digests: [], skipped: [] } })).not.toThrow()
    expect(() => encode?.({ cwd: PROJECT, report: { group: 'g', action: 'open', results: [], digests: [{}], skipped: [] } })).toThrow()
    expect(() => encode?.({ cwd: PROJECT, report: { group: 'g', action: 'open', results: [], digests: [], skipped: [{ name: 'a', reason: 'weird' }] } })).toThrow()
    expect(() => encode?.({ cwd: PROJECT, report: { group: 'g', action: 'toggle', results: [], digests: [], skipped: [] } })).toThrow()
    await expect(service.applyGroupAvailability({ group: 'ghost', action: 'open' }, PROJECT)).rejects.toMatchObject({ code: 'agent-atelier/edit-rejected' })
    await expect(service.applyGroupAvailability({ group: 'g', action: 'open', layer: 'project-dsh' } as unknown as GroupAvailabilityRequest, PROJECT)).rejects.toMatchObject({ code: 'agent-atelier/invalid-request' })
    try {
      await service.applyGroupAvailability({ group: 'ghost', action: 'open' }, PROJECT)
    } catch (error) {
      const failure = error as { code: string; details?: { rejections?: { code: string }[] } }
      expect(failure.details?.rejections?.[0]?.code).toBe('not-found')
    }
  })
})

describe('model-group public write entry: availability expansion (#309)', () => {
  it('expands effective members and plans setAvailable edits through the subpackage entry', () => {
    const models = [
      model({ modelName: 'alpha' }),
      model({ modelName: 'beta', available: false }),
      model({ modelName: 'solo', modelGroup: 'solo' }),
    ]
    const layers = layerOf([
      { modelName: 'alpha', available: true, modelGroup: 'g' },
      { modelName: 'beta', available: false, modelGroup: 'g' },
      { modelName: 'solo', available: true },
    ])
    const members = groupAvailabilityMembersOf('g', models, layers)
    expect(members.map((member) => member.name)).toEqual(['alpha', 'beta'])
    expect(members.find((member) => member.name === 'beta')).toMatchObject({
      declaredAvailable: false,
      available: false,
      writable: true,
      declaredSource: 'project-dsh',
      declaredPath: REGISTRY,
    })
    expect(planGroupAvailability({ group: 'g', action: 'open', members })).toMatchObject({
      edits: [{ kind: 'setAvailable', modelName: 'beta', available: true }],
      skipped: [],
      unchanged: false,
      rejections: [],
    })
  })

  it('rejects invalid availability envelopes through the public entry without relation imports', () => {
    expect(() => normalizeGroupAvailabilityRequest({ group: 'g', action: 'open', layer: 'project-dsh' })).toThrow(InvalidWriteRequestError)
  })
})
