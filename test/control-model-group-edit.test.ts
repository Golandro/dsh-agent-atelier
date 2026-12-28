import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  createControlHandler,
  InvalidWriteRequestError,
} from '../src/control/index.ts'
import { planRegistryResource, type RegistryWriteReadSet } from '../src/control/registry-edit.ts'
import { resourceWriteMethodOf } from '../src/control/client-contract/resource-write-port.ts'
import { validateResourceWriteRequest } from '../src/control/resource-writes.ts'
import { registryEditDigestTargets } from '../src/control/write-digests.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { readRegistryEdit } from '../src/dsh/host/wire.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { RegistryEdit, ResourceWriteRequest, WriteReport } from '../src/control/index.ts'

type DispatchResult = Awaited<ReturnType<typeof dispatchControlRequest>>

const PROJECT = '/mg-proj'
const DSH_HOME = '/mg-home'
const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n  kimi:\n    provider: moonshot\n    model: kimi-2\n    modelGroup: fast\n    available: false\n'
const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: DSH_HOME, registryText: REGISTRY_TEXT })
const { registryPath: REGISTRY, createCore } = fixture
const JSON_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json',
  [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE,
}

function readSetOf(name: string, options: {
  readonly layers?: RegistryWriteReadSet['layers'] | undefined
  readonly snapshotModels?: RegistryWriteReadSet['snapshotModels'] | undefined
} = {}): RegistryWriteReadSet {
  return {
    kind: 'model',
    name,
    scope: { cwd: PROJECT, projectRoot: PROJECT },
    layers: options.layers ?? [{ source: 'project-dsh', path: REGISTRY, exists: true, text: REGISTRY_TEXT, readError: undefined }],
    snapshotModels: options.snapshotModels ?? [],
    snapshotAliases: [],
  }
}

function layerOf(text: string | undefined, overrides: Partial<RegistryWriteReadSet['layers'][number]> = {}): RegistryWriteReadSet['layers'][number] {
  return { source: 'project-dsh', path: REGISTRY, exists: true, text, readError: undefined, ...overrides }
}

function modelOf(modelName: string, overrides: Partial<RegistryWriteReadSet['snapshotModels'][number]> = {}): RegistryWriteReadSet['snapshotModels'][number] {
  return { modelName, provider: 'vendor', model: 'm', available: true, source: 'project-dsh', path: REGISTRY, ...overrides }
}

interface CallOptions {
  readonly method?: string | undefined
  readonly body: unknown
}

async function call(core: ReturnType<typeof createCore>, pathname: string, options: CallOptions): Promise<DispatchResult> {
  return await dispatchControlRequest({
    control: core,
    method: options.method ?? 'POST',
    pathname,
    search: new URLSearchParams({ cwd: PROJECT }),
    headers: JSON_HEADERS,
    bodyText: JSON.stringify(options.body),
    scanId: 1,
  })
}

function errorCode(result: DispatchResult): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

function reportOf(result: DispatchResult): WriteReport | undefined {
  return (result.body as { report?: WriteReport }).report
}

describe('registry modelGroup edits (#267)', () => {
  it('plans setModelGroup insertion, literal value, clearing and zero-write in the pure planner', () => {
    const set = planRegistryResource(readSetOf('gpt5'), [
      { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' },
    ])
    expect(set.rejections).toEqual([])
    expect(set.entries).toHaveLength(1)
    expect(set.entries[0]?.editIndices).toEqual([0])
    expect(set.entries[0]?.content).toContain('    modelGroup: team\n')
    expect(set.entries[0]?.content).toContain('  kimi:\n    provider: moonshot\n    model: kimi-2\n    modelGroup: fast\n    available: false\n')

    const literal = planRegistryResource(readSetOf('gpt5'), [
      { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'gpt5' },
    ])
    expect(literal.rejections).toEqual([])
    expect(literal.entries[0]?.content).toContain('    modelGroup: gpt5\n')

    const overwrite = planRegistryResource(readSetOf('kimi'), [
      { kind: 'setModelGroup', modelName: 'kimi', modelGroup: 'slow' },
    ])
    expect(overwrite.entries[0]?.content).toContain('    modelGroup: slow\n')
    expect(overwrite.entries[0]?.content).not.toContain('modelGroup: fast')

    const cleared = planRegistryResource(readSetOf('kimi'), [
      { kind: 'setModelGroup', modelName: 'kimi', modelGroup: '' },
    ])
    expect(cleared.rejections).toEqual([])
    expect(cleared.entries[0]?.content).not.toContain('modelGroup')
    expect(cleared.entries[0]?.content).toContain('    available: false\n')

    const absent = planRegistryResource(readSetOf('gpt5'), [
      { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: undefined },
    ])
    expect(absent.entries).toEqual([])
    expect(absent.rejections).toEqual([])
    expect(absent.unchanged).toEqual([{ file: REGISTRY, editIndices: [0] }])
  })

  it('addModel writes a non-empty modelGroup and omits an empty one', () => {
    const withGroup = planRegistryResource(readSetOf('fresh', { layers: [layerOf('')] }), [
      { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', modelGroup: 'team', source: 'project-dsh' },
    ])
    expect(withGroup.rejections).toEqual([])
    expect(withGroup.entries[0]?.content).toBe('models:\n  fresh:\n    provider: vendor\n    model: m\n    modelGroup: team')
    const emptyGroup = planRegistryResource(readSetOf('fresh', { layers: [layerOf('')] }), [
      { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', modelGroup: '', source: 'project-dsh' },
    ])
    expect(emptyGroup.entries[0]?.content).not.toContain('modelGroup')
  })

  it('rejects over-long and NUL group keys as keyed invalid-group-key rejections', () => {
    for (const [group, reason] of [['x'.repeat(4097), 'tooLong'], ['bad\0key', 'containsNul']] as const) {
      const outcome = planRegistryResource(readSetOf('gpt5'), [
        { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: group },
      ])
      expect(outcome.entries).toEqual([])
      expect(outcome.rejections).toEqual([{
        code: 'invalid-group-key',
        message: 'invalid group key "' + group + '": ' + reason,
        editIndex: 0,
        messageKey: 'diagnostic.write.invalidGroupKey',
        params: { group, reason },
      }])
      const added = planRegistryResource(readSetOf('fresh'), [
        { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', modelGroup: group, source: 'project-dsh' },
      ])
      expect(added.entries).toEqual([])
      expect(added.rejections[0]).toMatchObject({
        code: 'invalid-group-key',
        editIndex: 0,
        messageKey: 'diagnostic.write.invalidGroupKey',
        params: { group, reason },
      })
    }
  })

  it('reuses existing model landing refusals and legacy not-found', () => {
    const legacyUnknown = planRegistryResource(readSetOf('ghost'), [
      { kind: 'setModelGroup', modelName: 'ghost', modelGroup: 'team' },
    ], { allowUnknownResource: true })
    expect(legacyUnknown.rejections).toEqual([{
      code: 'not-found',
      message: 'registry has no entry named "ghost"',
      editIndex: 0,
      messageKey: 'diagnostic.write.notFound.entryMissing',
      params: { name: 'ghost' },
    }])

    expect(() => planRegistryResource(readSetOf('ghost'), [
      { kind: 'setModelGroup', modelName: 'ghost', modelGroup: 'team' },
    ])).toThrow(InvalidWriteRequestError)

    const builtIn = planRegistryResource(readSetOf('dsh-default', {
      snapshotModels: [modelOf('dsh-default', { source: 'built-in', path: undefined })],
    }), [{ kind: 'setModelGroup', modelName: 'dsh-default', modelGroup: 'team' }])
    expect(builtIn.rejections).toEqual([expect.objectContaining({
      code: 'read-only',
      messageKey: 'diagnostic.write.readOnly.notUserEditable',
      params: { source: 'built-in' },
    })])

    const missingPath = planRegistryResource(readSetOf('decl', {
      layers: [layerOf('')],
      snapshotModels: [modelOf('decl', { path: undefined })],
    }), [{ kind: 'setModelGroup', modelName: 'decl', modelGroup: 'team' }])
    expect(missingPath.rejections[0]).toMatchObject({ code: 'read-only', params: { source: 'project-dsh' } })

    const unavailable = planRegistryResource(readSetOf('decl', {
      layers: [],
      snapshotModels: [modelOf('decl', { path: '/elsewhere/registry.yaml' })],
    }), [{ kind: 'setModelGroup', modelName: 'decl', modelGroup: 'team' }])
    expect(unavailable.rejections[0]).toMatchObject({
      code: 'invalid-edit',
      messageKey: 'diagnostic.write.invalidEdit.layerUnavailable',
      params: { source: 'project-dsh' },
    })

    const invalid = planRegistryResource(readSetOf('gpt5', {
      layers: [layerOf('models: [broken\n')],
      snapshotModels: [modelOf('gpt5')],
    }), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }])
    expect(invalid.rejections[0]).toMatchObject({ code: 'invalid-content', file: REGISTRY })

    const io = planRegistryResource(readSetOf('gpt5', {
      layers: [layerOf(undefined, { exists: false, readError: 'EACCES' })],
      snapshotModels: [modelOf('gpt5')],
    }), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }])
    expect(io.rejections[0]).toMatchObject({ code: 'io-error', message: 'EACCES', file: REGISTRY })
  })

  it('plans and applies setModelGroup through the resource kernel, REST, RPC and legacy /registry', async () => {
    const core = createCore()
    const edit: RegistryEdit = { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }
    expect(resourceWriteMethodOf('model', [edit])).toBe('PATCH')
    expect(() => validateResourceWriteRequest({ resource: { kind: 'model', name: 'gpt5' }, edits: [edit] })).not.toThrow()
    expect(registryEditDigestTargets(edit)).toEqual([])

    const request: ResourceWriteRequest = { resource: { kind: 'model', name: 'gpt5' }, edits: [edit] }
    const plan = await core.planResource(request, { cwd: PROJECT })
    expect(plan.rejections).toEqual([])
    expect(plan.entries[0]?.content).toContain('modelGroup: team')
    const applied = await core.applyResourcePlan(request, { cwd: PROJECT })
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') throw new Error('unreachable')
    expect(applied.report.results).toEqual([{ ok: true, file: REGISTRY, editIndices: [0] }])
    expect(applied.report.digests).toEqual([])
    expect(core.files.get(REGISTRY)).toContain('modelGroup: team')
    expect([...core.files.keys()].filter((path) => path.includes('model-groups'))).toEqual([])

    const noop = await createCore().applyResourcePlan({
      resource: { kind: 'model', name: 'gpt5' },
      edits: [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: '' }],
    }, { cwd: PROJECT })
    expect(noop.kind).toBe('report')
    if (noop.kind === 'report') {
      expect(noop.report.results).toEqual([{ ok: true, file: REGISTRY, unchanged: true, editIndices: [0] }])
      expect(noop.report.digests).toEqual([])
    }

    const added = await createCore().applyResourcePlan({
      resource: { kind: 'model', name: 'withprompt' },
      edits: [{ kind: 'addModel', modelName: 'withprompt', provider: 'vendor', model: 'm', modelGroup: 'team', sysPrompt: 'Hello', source: 'project-dsh' }],
    }, { cwd: PROJECT })
    expect(added.kind).toBe('report')
    if (added.kind === 'report') {
      expect(added.report.results).toEqual([{ ok: true, file: REGISTRY, editIndices: [0] }])
      expect(added.report.digests.map((digest) => digest.resourceId)).toEqual(['model:withprompt'])
    }

    const restCore = createCore()
    const patched = await call(restCore, '/agent-atelier/models/gpt5', {
      method: 'PATCH',
      body: { edits: [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }] },
    })
    expect(patched.status).toBe(200)
    expect(patched.body).toMatchObject({ modelName: 'gpt5', modelGroup: 'team' })
    expect(restCore.files.get(REGISTRY)).toContain('modelGroup: team')

    const created = await call(restCore, '/agent-atelier/models/fresh', {
      method: 'POST',
      body: { edits: [{ kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', modelGroup: 'team', source: 'project-dsh' }] },
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ modelName: 'fresh', modelGroup: 'team' })

    const malformed = await call(restCore, '/agent-atelier/models/gpt5', {
      method: 'PATCH',
      body: { edits: [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 7 }] },
    })
    expect(malformed.status).toBe(400)
    expect(errorCode(malformed)).toBe('invalid-request')

    const invalid = await call(restCore, '/agent-atelier/models/gpt5', {
      method: 'PATCH',
      body: { edits: [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'bad\0key' }] },
    })
    expect(invalid.status).toBe(400)
    expect(errorCode(invalid)).toBe('edit-rejected')
    const invalidBody = invalid.body as { rejections?: unknown[]; report?: unknown }
    expect(invalidBody.report).toBeUndefined()
    expect(invalidBody.rejections).toEqual([expect.objectContaining({
      code: 'invalid-group-key',
      messageKey: 'diagnostic.write.invalidGroupKey',
      params: { group: 'bad\0key', reason: 'containsNul' },
      editIndex: 0,
    })])

    const rpcCore = createCore()
    const service = createHostEndpoint(createControlHandler({ core: rpcCore })).service
    const planned = await service.planModelWrite('gpt5', [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }], PROJECT)
    expect(planned.plan.rejections).toEqual([])
    expect(planned.cwd).toBe(PROJECT)
    const rpcApplied = await service.applyModelWrite('gpt5', [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }], undefined, PROJECT)
    expect(rpcApplied.report.results).toEqual([{ ok: true, file: REGISTRY, editIndices: [0] }])
    expect(rpcApplied.report.digests).toEqual([])
    const rpcCreated = await service.applyModelWrite('rpc-fresh', [{
      kind: 'addModel',
      modelName: 'rpc-fresh',
      provider: 'vendor',
      model: 'm',
      modelGroup: 'team',
      source: 'project-dsh',
    }], undefined, PROJECT)
    expect(rpcCreated.report.digests.map((digest) => digest.resourceId)).toEqual(['model:rpc-fresh'])
    expect(rpcCore.files.get(REGISTRY)).toContain('modelGroup: team')
    await expect(service.applyModelWrite('gpt5', [{
      kind: 'setModelGroup',
      modelName: 'gpt5',
      modelGroup: 'x'.repeat(4097),
    }], undefined, PROJECT)).rejects.toMatchObject({
      code: 'agent-atelier/edit-rejected',
      details: {
        cwd: PROJECT,
        rejections: [expect.objectContaining({
          code: 'invalid-group-key',
          messageKey: 'diagnostic.write.invalidGroupKey',
          params: { group: 'x'.repeat(4097), reason: 'tooLong' },
        })],
      },
    })

    const legacyCore = createCore()
    const legacy = await call(legacyCore, '/agent-atelier/registry', {
      body: { edit: { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }, cwd: PROJECT },
    })
    expect(legacy.status).toBe(200)
    expect(reportOf(legacy)?.digests).toEqual([])
    expect(reportOf(legacy)?.results).toEqual([{ ok: true, file: REGISTRY }])
    expect(legacyCore.files.get(REGISTRY)).toContain('modelGroup: team')

    const legacyAdd = await call(legacyCore, '/agent-atelier/registry', {
      body: { edit: { kind: 'addModel', modelName: 'legacy-added', provider: 'vendor', model: 'm', modelGroup: 'team', source: 'project-dsh' }, cwd: PROJECT },
    })
    expect(legacyAdd.status).toBe(200)
    expect(legacyCore.files.get(REGISTRY)).toContain('  legacy-added:\n    provider: vendor\n    model: m\n    modelGroup: team\n')

    const legacyInvalid = await call(legacyCore, '/agent-atelier/registry', {
      body: { edit: { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'x'.repeat(4097) }, cwd: PROJECT },
    })
    expect(legacyInvalid.status).toBe(500)
    expect(errorCode(legacyInvalid)).toBe('internal')
    expect(reportOf(legacyInvalid)?.results).toEqual([expect.objectContaining({
      ok: false,
      code: 'invalid-group-key',
      messageKey: 'diagnostic.write.invalidGroupKey',
      params: { group: 'x'.repeat(4097), reason: 'tooLong' },
    })])

    const legacyUnknown = await call(legacyCore, '/agent-atelier/registry', {
      body: { edit: { kind: 'setModelGroup', modelName: 'ghost', modelGroup: 'team' }, cwd: PROJECT },
    })
    expect(legacyUnknown.status).toBe(404)
    expect(errorCode(legacyUnknown)).toBe('not-found')
    expect(reportOf(legacyUnknown)?.results[0]).toMatchObject({ ok: false, code: 'not-found' })
  })

  it('validates optional modelGroup shape and the registry edit union in the wire reader', () => {
    const set = readRegistryEdit({ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' })
    expect(set).toEqual({ ok: true, value: { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' } })
    const absent = readRegistryEdit({ kind: 'setModelGroup', modelName: 'gpt5' })
    expect(absent.ok).toBe(true)
    if (absent.ok && absent.value.kind === 'setModelGroup') expect(absent.value.modelGroup).toBeUndefined()
    const empty = readRegistryEdit({ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: '' })
    expect(empty.ok).toBe(true)
    if (empty.ok && empty.value.kind === 'setModelGroup') expect(empty.value.modelGroup).toBe('')
    expect(readRegistryEdit({ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 7 })).toMatchObject({ ok: false })
    expect(readRegistryEdit({ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: null })).toMatchObject({ ok: false })
    const added = readRegistryEdit({
      kind: 'addModel',
      modelName: 'fresh',
      provider: 'vendor',
      model: 'm',
      modelGroup: 'team',
      source: 'project-dsh',
    })
    expect(added.ok).toBe(true)
    if (added.ok) expect(added.value).toMatchObject({ kind: 'addModel', modelName: 'fresh', modelGroup: 'team', source: 'project-dsh' })
    expect(readRegistryEdit({
      kind: 'addModel',
      modelName: 'fresh',
      provider: 'vendor',
      model: 'm',
      modelGroup: 7,
      source: 'project-dsh',
    })).toMatchObject({ ok: false })
  })
})
