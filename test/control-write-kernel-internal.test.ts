/**
 * Internal seam tests for the write kernel (#294 / #306): the only test file
 * allowed to deep-import `src/control/write-kernel/` private modules. Pure
 * document/registry planning, base manifests, digest target/read helpers and
 * commit/atomic helpers live here; public facade behavior lives in
 * `test/control-write-kernel.test.ts`.
 */
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { InvalidWriteRequestError } from '../src/control/client-contract/client-errors.ts'
import { createControlFixture } from './support/control-fixture.ts'
import { createMemoryFileSystem } from './support/memory.ts'
import { groupKeyProblem, MAX_GROUP_KEY_LENGTH } from '../src/control/write-kernel/group-key.ts'
import { modelLandingOf, isReadOnlyModelEntry } from '../src/control/write-kernel/model-entry.ts'
import {
  planResourceEdits,
  planResourceEditsInternal,
  validateResourceWriteRequest,
  writeBaseManifestOf,
  writeBaseOf,
  defaultWriteBaseDigest,
} from '../src/control/write-kernel/resource-writes.ts'
import { planRegistryResource, type RegistryWriteReadSet } from '../src/control/write-kernel/registry-edit.ts'
import { atomicWriteFile, commitPlan, planDocumentEdits, writePreparedFile } from '../src/control/write-kernel/writes.ts'
import {
  commitDigestTargets,
  computeWriteDigests,
  registryEditDigestTargets,
  WriteDigestError,
} from '../src/control/write-kernel/write-digests.ts'

import type { AgentRegistry, AliasRegistry, ModelDefinition } from '../src/contract/index.ts'
import type { RegistryEdit } from '../src/control/write-kernel/registry-edit-contract.ts'
import type { WritePlanEntry, WriteResult } from '../src/control/write-kernel/write-contract.ts'

const PROJECT = '/res-proj'
const DSH_HOME = '/res-home'
const DOC_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n  kimi:\n    provider: moonshot\n    model: kimi-2\n    modelGroup: fast\n    available: false\naliases:\n  smart: [gpt5]\n'

const fixture = createControlFixture({
  projectRoot: PROJECT,
  dshHome: DSH_HOME,
  docText: DOC_TEXT,
  registryText: REGISTRY_TEXT,
})
const { docPath: DOC, registryPath: REGISTRY } = fixture

const DESCRIPTION_EDIT = { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' } as const
const PROSE_EDIT = { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'New body\n' } as const

function registryReadSet(kind: 'model' | 'alias', name: string, options: {
  readonly layers?: RegistryWriteReadSet['layers'] | undefined
  readonly snapshotModels?: RegistryWriteReadSet['snapshotModels'] | undefined
} = {}): RegistryWriteReadSet {
  return {
    kind,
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

function modelOf(modelName: string, overrides: Partial<ModelDefinition> = {}): ModelDefinition {
  return { modelName, provider: 'vendor', model: 'm', available: true, source: 'project-dsh', path: REGISTRY, ...overrides }
}

describe('write kernel internal: pure document and registry plans', () => {
  it('plans agent edits purely, deterministically and with original edit indices', async () => {
    const core = fixture.createCore()
    const document = await core.compose('alpha', { cwd: PROJECT })
    const readSet = { kind: 'agent' as const, name: 'alpha', scope: { cwd: PROJECT, projectRoot: PROJECT }, document }
    const edits = [DESCRIPTION_EDIT, PROSE_EDIT]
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

  it('rolls back one rejected edit while later edits continue and keeps original indices', async () => {
    const core = fixture.createCore()
    const document = await core.compose('alpha', { cwd: PROJECT })
    const readSet = { kind: 'agent' as const, name: 'alpha', scope: { cwd: PROJECT, projectRoot: PROJECT }, document }
    const plan = planResourceEdits(readSet, [
      { kind: 'setFrontmatterField', agentName: 'alpha', field: 'spawn', value: 'sometimes' },
      DESCRIPTION_EDIT,
    ])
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

  it('plans model-entry and alias resources in virtual order and merges into one file entry', () => {
    const modelEdits: readonly RegistryEdit[] = [
      { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', sysPrompt: 'Hi', source: 'project-dsh' },
      { kind: 'setSysPrompt', modelName: 'fresh', sysPrompt: 'Hello' },
      { kind: 'setAvailable', modelName: 'fresh', available: false },
    ]
    const modelPlan = planResourceEdits(registryReadSet('model', 'fresh'), modelEdits)
    expect(modelPlan.rejections).toEqual([])
    expect(modelPlan.entries).toHaveLength(1)
    expect(modelPlan.entries[0]).toMatchObject({ resourceKind: 'model', resourceName: 'fresh', editIndices: [0, 1, 2], file: REGISTRY, baseText: REGISTRY_TEXT })
    expect(modelPlan.entries[0]?.content).toContain('  fresh:\n    provider: vendor\n    model: m\n    sysPrompt: Hello\n    available: false')

    const aliasEdits: readonly RegistryEdit[] = [
      { kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' },
      { kind: 'remapAlias', alias: 'fast', target: 'kimi' },
    ]
    const aliasPlan = planResourceEdits(registryReadSet('alias', 'fast'), aliasEdits)
    expect(aliasPlan.rejections).toEqual([])
    expect(aliasPlan.entries).toHaveLength(1)
    expect(aliasPlan.entries[0]?.editIndices).toEqual([0, 1])
    expect(aliasPlan.entries[0]?.content).toContain('  fast: [kimi]')
  })

  it('validates resource write requests and reports base/internal plan shapes', () => {
    const bad = [
      { resource: { kind: 'group', name: 'g' }, edits: [] },
      { resource: { kind: 'model', name: 'gpt5' }, edits: [{ kind: 'setBlockText', agentName: 'gpt5', blockId: 'prose', text: 'x' }] },
      { resource: { kind: 'alias', name: 'smart' }, edits: [{ kind: 'setAvailable', modelName: 'gpt5', available: false }] },
      { resource: { kind: 'model', name: 'gpt5' }, edits: [{ kind: 'setAvailable', modelName: 'other', available: false }] },
      { resource: { kind: 'alias', name: 'smart' }, edits: [{ kind: 'remapAlias', alias: 'other', target: 'gpt5' }] },
      { resource: { kind: 'agent', name: 'alpha' }, edits: [{ kind: 'setBlockText', agentName: 'beta', blockId: 'prose', text: 'x' }] },
    ] as unknown as Parameters<typeof validateResourceWriteRequest>[0][]
    for (const request of bad) expect(() => validateResourceWriteRequest(request)).toThrow(InvalidWriteRequestError)
    const tooMany = {
      resource: { kind: 'model', name: 'gpt5' },
      edits: Array.from({ length: 201 }, () => ({ kind: 'setAvailable', modelName: 'gpt5', available: false } as const)),
    } as Parameters<typeof validateResourceWriteRequest>[0]
    expect(() => validateResourceWriteRequest(tooMany)).toThrow('edits exceeds 200 entries')

    const manifest = writeBaseManifestOf(registryReadSet('model', 'gpt5'))
    expect(writeBaseOf(manifest)).toMatch(/^wbase:v1:b3s:/u)
    expect(writeBaseOf(manifest, (value) => `custom:${JSON.stringify(value).length}`)).toBe(`wbase:v1:custom:${JSON.stringify(manifest).length}`)
    expect(writeBaseOf(manifest, defaultWriteBaseDigest)).toBe(writeBaseOf(manifest))
    const internal = planResourceEditsInternal(registryReadSet('model', 'gpt5'), [{ kind: 'setAvailable', modelName: 'gpt5', available: false }], { baseDigest: () => 'x' })
    expect(internal.plan.base).toBe('wbase:v1:x')
    expect(internal.unchanged).toEqual([])
  })

  it('plans setModelGroup insertion, literal, clearing, zero-write and addModel group', () => {
    const set = planRegistryResource(registryReadSet('model', 'gpt5'), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }])
    expect(set.rejections).toEqual([])
    expect(set.entries[0]?.editIndices).toEqual([0])
    expect(set.entries[0]?.content).toContain('    modelGroup: team\n')
    expect(set.entries[0]?.content).toContain('  kimi:\n    provider: moonshot\n    model: kimi-2\n    modelGroup: fast\n    available: false\n')
    expect(planRegistryResource(registryReadSet('model', 'gpt5'), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'gpt5' }]).entries[0]?.content).toContain('    modelGroup: gpt5\n')
    const overwrite = planRegistryResource(registryReadSet('model', 'kimi'), [{ kind: 'setModelGroup', modelName: 'kimi', modelGroup: 'slow' }])
    expect(overwrite.entries[0]?.content).toContain('    modelGroup: slow\n')
    expect(overwrite.entries[0]?.content).not.toContain('modelGroup: fast')
    const cleared = planRegistryResource(registryReadSet('model', 'kimi'), [{ kind: 'setModelGroup', modelName: 'kimi', modelGroup: '' }])
    expect(cleared.entries[0]?.content).not.toContain('modelGroup')
    expect(cleared.entries[0]?.content).toContain('    available: false\n')
    const absent = planRegistryResource(registryReadSet('model', 'gpt5'), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: undefined }])
    expect(absent.entries).toEqual([])
    expect(absent.unchanged).toEqual([{ file: REGISTRY, editIndices: [0] }])

    const withGroup = planRegistryResource(registryReadSet('model', 'fresh', { layers: [layerOf('')] }), [
      { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', modelGroup: 'team', source: 'project-dsh' },
    ])
    expect(withGroup.entries[0]?.content).toBe('models:\n  fresh:\n    provider: vendor\n    model: m\n    modelGroup: team')
    const emptyGroup = planRegistryResource(registryReadSet('model', 'fresh', { layers: [layerOf('')] }), [
      { kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', modelGroup: '', source: 'project-dsh' },
    ])
    expect(emptyGroup.entries[0]?.content).not.toContain('modelGroup')
  })

  it('rejects invalid group keys and reuses model landing refusals', () => {
    expect(MAX_GROUP_KEY_LENGTH).toBe(4096)
    expect(groupKeyProblem('')).toBe('empty')
    expect(groupKeyProblem('x'.repeat(4097))).toBe('tooLong')
    expect(groupKeyProblem('bad\0key')).toBe('containsNul')
    expect(groupKeyProblem('ok')).toBeUndefined()
    for (const [group, reason] of [['x'.repeat(4097), 'tooLong'], ['bad\0key', 'containsNul']] as const) {
      const outcome = planRegistryResource(registryReadSet('model', 'gpt5'), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: group }])
      expect(outcome.entries).toEqual([])
      expect(outcome.rejections).toEqual([{
        code: 'invalid-group-key',
        message: 'invalid group key "' + group + '": ' + reason,
        editIndex: 0,
        messageKey: 'diagnostic.write.invalidGroupKey',
        params: { group, reason },
      }])
    }
    expect(planRegistryResource(registryReadSet('model', 'ghost'), [{ kind: 'setModelGroup', modelName: 'ghost', modelGroup: 'team' }], { allowUnknownResource: true }).rejections[0]?.code).toBe('not-found')
    expect(() => planRegistryResource(registryReadSet('model', 'ghost'), [{ kind: 'setModelGroup', modelName: 'ghost', modelGroup: 'team' }])).toThrow(InvalidWriteRequestError)
    const builtIn = planRegistryResource(registryReadSet('model', 'dsh-default', { snapshotModels: [modelOf('dsh-default', { source: 'built-in', path: undefined })] }), [{ kind: 'setModelGroup', modelName: 'dsh-default', modelGroup: 'team' }])
    expect(builtIn.rejections[0]).toMatchObject({ code: 'read-only', messageKey: 'diagnostic.write.readOnly.notUserEditable', params: { source: 'built-in' } })
    expect(modelLandingOf({ source: 'project-dsh', path: REGISTRY })).toEqual({ kind: 'writable', source: 'project-dsh', path: REGISTRY })
    expect(modelLandingOf({ source: 'built-in', path: REGISTRY })).toEqual({ kind: 'read-only', reason: 'built-in' })
    expect(modelLandingOf({ source: 'project-dsh', path: undefined })).toEqual({ kind: 'read-only', reason: 'missing-path' })
    expect(isReadOnlyModelEntry({ source: 'built-in', path: undefined })).toBe(true)
    expect(isReadOnlyModelEntry({ source: 'project-dsh', path: REGISTRY })).toBe(false)
    expect(planRegistryResource(registryReadSet('model', 'decl', { layers: [layerOf('')], snapshotModels: [modelOf('decl', { path: undefined })] }), [{ kind: 'setModelGroup', modelName: 'decl', modelGroup: 'team' }]).rejections[0]).toMatchObject({ code: 'read-only', params: { source: 'project-dsh' } })
    expect(planRegistryResource(registryReadSet('model', 'decl', { layers: [], snapshotModels: [modelOf('decl', { path: '/elsewhere/registry.yaml' })] }), [{ kind: 'setModelGroup', modelName: 'decl', modelGroup: 'team' }]).rejections[0]).toMatchObject({ code: 'invalid-edit', messageKey: 'diagnostic.write.invalidEdit.layerUnavailable' })
    expect(planRegistryResource(registryReadSet('model', 'gpt5', { layers: [layerOf('models: [broken\n')], snapshotModels: [modelOf('gpt5')] }), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }]).rejections[0]).toMatchObject({ code: 'invalid-content', file: REGISTRY })
    expect(planRegistryResource(registryReadSet('model', 'gpt5', { layers: [layerOf(undefined, { exists: false, readError: 'EACCES' })], snapshotModels: [modelOf('gpt5')] }), [{ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'team' }]).rejections[0]).toMatchObject({ code: 'io-error', message: 'EACCES', file: REGISTRY })
  })

  it('plans document edits purely and rejects invalid edits with original indices', async () => {
    const core = fixture.createCore()
    const document = await core.compose('alpha', { cwd: PROJECT })
    const plan = planDocumentEdits(document, [
      { kind: 'setFrontmatterField', agentName: 'ghost', field: 'description', value: 'x' },
      DESCRIPTION_EDIT,
    ])
    expect(plan.entries[0]).toMatchObject({ agentName: 'alpha', file: DOC })
    expect(plan.rejections).toEqual([expect.objectContaining({ code: 'unknown-agent', editIndex: 0, file: DOC })])
    expect(planDocumentEdits(document, [{ kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha body\n' }])).toEqual({ entries: [], rejections: [] })
  })
})

describe('write kernel internal: digest target and read helpers', () => {
  it('maps registry edit kinds to prompt digest targets', () => {
    expect(registryEditDigestTargets({ kind: 'setAvailable', modelName: 'gpt5', available: false })).toEqual([])
    expect(registryEditDigestTargets({ kind: 'setModelGroup', modelName: 'gpt5', modelGroup: 'g' })).toEqual([])
    expect(registryEditDigestTargets({ kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'x' })).toEqual([{ kind: 'model', name: 'gpt5' }])
    expect(registryEditDigestTargets({ kind: 'addModel', modelName: 'fresh', provider: 'v', model: 'm', source: 'project-dsh' })).toEqual([{ kind: 'model', name: 'fresh' }])
    expect(registryEditDigestTargets({ kind: 'remapAlias', alias: 'a', target: 'b' })).toEqual([])
  })

  it('maps commit digest targets by row index and throws on mismatches', () => {
    const entries: readonly Pick<WritePlanEntry, 'agentName' | 'file'>[] = [{ agentName: 'alpha', file: '/a' }, { agentName: 'beta', file: '/b' }]
    const results: readonly WriteResult[] = [{ ok: true, file: '/a' }, { ok: false, file: '/b', code: 'conflict', message: 'x' }]
    expect(commitDigestTargets(entries, results)).toEqual([{ kind: 'agent', name: 'alpha' }])
    expect(() => commitDigestTargets([{ file: '/a' }], [{ ok: true, file: '/a' }])).toThrow(WriteDigestError)
    expect(() => commitDigestTargets(entries, [{ ok: true, file: '/other' }])).toThrow(WriteDigestError)
  })

  it('computes sorted unique digests from the authoritative registries and throws on missing targets', async () => {
    const agentRegistry: AgentRegistry = {
      get: async (name) => name === 'alpha' ? { name: 'alpha', digests: { entryETag: 'e', chunks: [{ slot: 0, etag: 'c' }] } } as never : undefined,
      list: async () => [],
      diagnostics: async () => [],
      invalidate: () => {},
    }
    const aliasRegistry: AliasRegistry = {
      snapshot: async () => ({ models: [], aliases: [] }),
      layers: async () => [],
      getAlias: async () => undefined,
      getModel: async (name) => name === 'gpt5' ? { modelName: 'gpt5', sysPrompt: 'x', digests: { entryETag: 'm', chunks: [{ slot: 0, etag: 'mc' }] } } as never : undefined,
      diagnostics: async () => [],
      invalidate: () => {},
    }
    const digests = await computeWriteDigests({ agentRegistry, aliasRegistry, projectRoot: PROJECT }, [
      { kind: 'model', name: 'gpt5' }, { kind: 'agent', name: 'alpha' }, { kind: 'model', name: 'gpt5' },
    ])
    expect(digests.map((entry) => entry.resourceId)).toEqual(['agent:alpha', 'model:gpt5'])
    await expect(computeWriteDigests({ agentRegistry, aliasRegistry, projectRoot: PROJECT }, [{ kind: 'agent', name: 'missing' }])).rejects.toBeInstanceOf(WriteDigestError)
  })
})

describe('write kernel internal: commit and atomic file helpers', () => {
  it('commits plans atomically, reports conflicts as data rows and writes prepared files', async () => {
    const { files, fileSystem } = createMemoryFileSystem({ [DOC]: DOC_TEXT })
    const failed = await commitPlan({
      entries: [{ agentName: 'alpha', file: DOC, content: 'next', blockIds: ['prose'], baseText: 'stale', editIndices: [0] }],
      rejections: [],
    }, fileSystem)
    expect(failed.results).toEqual([expect.objectContaining({ ok: false, file: DOC, code: 'conflict' })])
    const ok = await commitPlan({
      entries: [{ agentName: 'alpha', file: DOC, content: 'next', blockIds: ['prose'], baseText: DOC_TEXT, editIndices: [0] }],
      rejections: [],
    }, fileSystem)
    expect(ok.results).toEqual([expect.objectContaining({ ok: true, file: DOC, editIndices: [0] })])
    expect(files.get(DOC)).toBe('next')
    expect((await writePreparedFile(join(PROJECT, '.dsh', 'agents', 'extra.txt'), 'x', fileSystem)).ok).toBe(true)
    expect(files.get(join(PROJECT, '.dsh', 'agents', 'extra.txt'))).toBe('x')
    expect((await atomicWriteFile(DOC, 'next', fileSystem)).ok).toBe(true)
  })
})
