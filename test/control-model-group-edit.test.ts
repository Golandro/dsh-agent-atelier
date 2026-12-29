import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  createControlHandler,
} from '../src/control/index.ts'
import { resourceWriteMethodOf } from '../src/control/client-contract/resource-write-port.ts'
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
  it('plans and applies setModelGroup through the resource kernel, REST, RPC and legacy /registry', async () => {
    const core = createCore()
    const edit: RegistryEdit = { kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }
    expect(resourceWriteMethodOf('model', [edit])).toBe('PATCH')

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
