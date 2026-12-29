import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createGenericPolicyManager, createPolicyManagement } from '../src/control/model-group/index.ts'
import { createPolicyManagers } from '../src/control/policy-management/index.ts'
import { GENERIC_MANAGER_ID, MANAGEMENT_API_VERSION, RESOURCE_KINDS } from '../src/contract/index.ts'
import { createMemoryFileSystem } from './support/memory.ts'
import type { ControlFileSystem } from '../src/catalog/ports.ts'
import type { AliasRegistryLayerSource, GroupSelectionRecord, GroupSelectionState } from '../src/contract/index.ts'

const PROJECT_ROOT = '/proj'
const DSH_HOME = '/home'
const PROJECT_DIR = join(PROJECT_ROOT, '.dsh', 'agents')
const USER_DIR = join(DSH_HOME, 'agents')
const PROJECT_REGISTRY = join(PROJECT_DIR, 'registry.yaml')
const USER_REGISTRY = join(USER_DIR, 'registry.yaml')
const PROJECT_STATE = join(PROJECT_DIR, 'model-groups.yaml')
const USER_STATE = join(USER_DIR, 'model-groups.yaml')
const PROJECT_CONTEXT = { projectRoot: PROJECT_ROOT, dshHome: DSH_HOME }
const USER_CONTEXT = { dshHome: DSH_HOME }

function groupFile(entries: Readonly<Record<string, GroupSelectionRecord>>): string {
  const lines = ['groups:']
  for (const [key, record] of Object.entries(entries)) {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(record)}`)
  }
  return `${lines.join('\n')}\n`
}

function setup(options: {
  readonly projectRoot?: string | undefined
  readonly readOnlyLayers?: readonly AliasRegistryLayerSource[] | undefined
  readonly files?: Readonly<Record<string, string>> | undefined
  readonly failReadPaths?: readonly string[] | undefined
} = {}) {
  const { files, fileSystem } = createMemoryFileSystem(options.files ?? {})
  const failPaths = new Set(options.failReadPaths ?? [])
  const port: ControlFileSystem = options.failReadPaths === undefined
    ? fileSystem
    : {
        ...fileSystem,
        async readTextFile(path) {
          if (failPaths.has(path)) throw new Error('injected read failure')
          return await fileSystem.readTextFile(path)
        },
      }
  const manager = createGenericPolicyManager({
    fileSystem: port,
    ...(options.readOnlyLayers === undefined ? {} : { readOnlyLayers: options.readOnlyLayers }),
  })
  const managers = createPolicyManagers(manager)
  const management = createPolicyManagement(managers)
  const context = options.projectRoot === undefined ? USER_CONTEXT : { projectRoot: options.projectRoot, dshHome: DSH_HOME }
  return { files, fileSystem: port, manager, managers, management, context }
}

describe('built-in generic policy manager', () => {
  it('declares the shared protocol, all registered non-host resources and default mode all', () => {
    const { manager } = setup()
    expect(manager.id).toBe(GENERIC_MANAGER_ID)
    expect(manager.apiVersion).toBe(MANAGEMENT_API_VERSION)
    expect(manager.defaultSelectionMode).toBe('all')
    expect(manager.capabilities).toEqual({ manageConfig: true, atomicApply: true, revision: false, unlink: true, stream: false })
    expect([...manager.resources].sort()).toEqual([...RESOURCE_KINDS].sort())
    expect(manager.scopes).toEqual(['project', 'user'])
  })

  it('maps its dynamic layers onto the existing project-dsh / user-dsh sources in order', () => {
    const { manager } = setup()
    const projectLayers = manager.listLayers(PROJECT_CONTEXT)
    expect(projectLayers.map((layer) => ({ name: layer.name, source: layer.source, path: layer.path, writable: layer.writable }))).toEqual([
      { name: 'project-dsh', source: 'project-dsh', path: PROJECT_STATE, writable: true },
      { name: 'user-dsh', source: 'user-dsh', path: USER_STATE, writable: true },
    ])
    expect(manager.listLayers(USER_CONTEXT).map((layer) => layer.name)).toEqual(['user-dsh'])
    const readOnly = setup({ readOnlyLayers: ['user-dsh'] }).manager
    expect(readOnly.listLayers(PROJECT_CONTEXT).map((layer) => [layer.name, layer.writable])).toEqual([
      ['project-dsh', true],
      ['user-dsh', false],
    ])
  })

  it('reads a missing record as missing and lets the route resolve the generic default all', async () => {
    const { manager, management } = setup()
    const read = await manager.readGroupSelection({ groupKey: 'team', context: PROJECT_CONTEXT })
    expect(read).toEqual({ outcome: 'ok', value: { kind: 'missing' } })
    const resolved = await management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      context: PROJECT_CONTEXT,
      effectiveMembers: ['alpha', 'beta'],
    })
    expect(resolved).toMatchObject({
      status: 'resolved',
      configured: false,
      mode: 'all',
      activeMembers: ['alpha', 'beta'],
      managerId: GENERIC_MANAGER_ID,
    })
  })

  it('persists and reads back arbitrary group keys in the layer config dir without touching registry.yaml', async () => {
    const registryText = 'models:\n  alpha:\n    provider: p\n    model: m\n'
    const { manager, files } = setup({
      files: {
        [PROJECT_REGISTRY]: registryText,
        [USER_REGISTRY]: registryText,
      },
    })
    const key = 'team:core "quoted" #hash [bracket] \\ slash\nnewline'
    const first = await manager.applyGroupSelection({
      groupKey: key,
      layer: 'project-dsh',
      selection: { mode: 'custom', active: ['alpha', 'beta'] },
      context: PROJECT_CONTEXT,
    })
    expect(first.outcome).toBe('ok')
    expect(first.value).toMatchObject({ groupKey: key, layer: 'project-dsh', path: PROJECT_STATE, changed: true })
    const written = files.get(PROJECT_STATE) ?? ''
    expect(written).toContain(JSON.stringify(key))
    expect(files.get(PROJECT_REGISTRY)).toBe(registryText)
    expect(files.get(USER_REGISTRY)).toBe(registryText)
    expect(files.has(USER_STATE)).toBe(false)

    const read = await manager.readGroupSelection({ groupKey: key, context: PROJECT_CONTEXT })
    expect(read.outcome).toBe('ok')
    expect(read.value).toMatchObject({
      kind: 'explicit',
      record: { mode: 'custom', active: ['alpha', 'beta'] },
      source: { managerId: GENERIC_MANAGER_ID, layer: 'project-dsh', source: 'project-dsh', path: PROJECT_STATE },
    })

    const again = await manager.applyGroupSelection({
      groupKey: key,
      layer: 'project-dsh',
      selection: { mode: 'custom', active: ['alpha', 'beta'] },
      context: PROJECT_CONTEXT,
    })
    expect(again).toMatchObject({ outcome: 'ok', value: { changed: false } })
    expect(files.get(PROJECT_STATE)).toBe(written)
    expect(files.get(PROJECT_REGISTRY)).toBe(registryText)
  })

  it('normalizes records on write: non-custom active is dropped and custom [] becomes none', async () => {
    const { manager, files } = setup()
    await manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      selection: { mode: 'all', active: ['ignored'] },
      context: PROJECT_CONTEXT,
    })
    expect(files.get(USER_STATE)).toContain('{"mode":"all"}')
    const read = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(read.value).toMatchObject({ kind: 'explicit', record: { mode: 'all', active: [] } })
    await manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      selection: { mode: 'custom', active: [] },
      context: PROJECT_CONTEXT,
    })
    const normalized = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(normalized.value).toMatchObject({ kind: 'explicit', record: { mode: 'none', active: [] } })
  })

  it('resolves layers in declared order with the first declaring layer winning whole', async () => {
    const { manager } = setup({
      files: {
        [PROJECT_STATE]: groupFile({ g: { mode: 'custom', active: ['p'] }, onlyProject: { mode: 'none', active: [] } }),
        [USER_STATE]: groupFile({ g: { mode: 'all', active: [] }, onlyUser: { mode: 'custom', active: ['u'] } }),
      },
    })
    const fromProject = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(fromProject.value).toMatchObject({
      kind: 'explicit',
      record: { mode: 'custom', active: ['p'] },
      source: { layer: 'project-dsh' },
    })
    const fromUser = await manager.readGroupSelection({ groupKey: 'onlyUser', context: PROJECT_CONTEXT })
    expect(fromUser.value).toMatchObject({
      kind: 'explicit',
      record: { mode: 'custom', active: ['u'] },
      source: { layer: 'user-dsh' },
    })
    const projectOnly = await manager.readGroupSelection({ groupKey: 'onlyProject', context: PROJECT_CONTEXT })
    expect(projectOnly.value).toMatchObject({ kind: 'explicit', record: { mode: 'none', active: [] }, source: { layer: 'project-dsh' } })
    const missing = await manager.readGroupSelection({ groupKey: 'nobody', context: PROJECT_CONTEXT })
    expect(missing.value).toEqual({ kind: 'missing' })
  })

  it('lists stored records in layer order with the first declaring layer winning and reports corrupt / unreadable layers', async () => {
    const { manager } = setup({
      files: {
        [PROJECT_STATE]: groupFile({ g: { mode: 'custom', active: ['p'] }, onlyProject: { mode: 'none', active: [] } }),
        [USER_STATE]: groupFile({ g: { mode: 'all', active: [] }, onlyUser: { mode: 'custom', active: ['u'] } }),
      },
    })
    const listed = await manager.listGroupSelections({ context: PROJECT_CONTEXT })
    expect(listed.outcome).toBe('ok')
    expect(listed.value).toEqual([
      { groupKey: 'g', layer: 'project-dsh', path: PROJECT_STATE, record: { mode: 'custom', active: ['p'] } },
      { groupKey: 'onlyProject', layer: 'project-dsh', path: PROJECT_STATE, record: { mode: 'none', active: [] } },
      { groupKey: 'onlyUser', layer: 'user-dsh', path: USER_STATE, record: { mode: 'custom', active: ['u'] } },
    ])

    const corrupt = setup({ files: { [USER_STATE]: 'groups:\n  "g": {"mode":"bogus"}\n' } })
    const corruptList = await corrupt.manager.listGroupSelections({ context: PROJECT_CONTEXT })
    expect(corruptList.outcome).toBe('corrupt')
    expect(corruptList.diagnostics).toContainEqual(expect.objectContaining({ code: 'corrupt-group-state', layer: 'user-dsh', path: USER_STATE }))

    const unreadable = setup({
      files: { [PROJECT_STATE]: groupFile({ p: { mode: 'all', active: [] } }), [USER_STATE]: groupFile({ u: { mode: 'none', active: [] } }) },
      failReadPaths: [USER_STATE],
    })
    const partial = await unreadable.manager.listGroupSelections({ context: PROJECT_CONTEXT })
    expect(partial.outcome).toBe('ok')
    expect(partial.value?.map((entry) => entry.groupKey)).toEqual(['p'])
    expect(partial.diagnostics).toContainEqual(expect.objectContaining({ code: 'unavailable-layer', layer: 'user-dsh' }))
  })

  it('treats duplicate group keys and malformed records as corrupt, refuses writes and preserves the file', async () => {
    const duplicateText = 'groups:\n  "g": {"mode":"all"}\n  "g": {"mode":"none"}\n'
    const duplicate = setup({ files: { [USER_STATE]: duplicateText } })
    const read = await duplicate.manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(read.outcome).toBe('ok')
    expect(read.value).toMatchObject({ kind: 'corrupt' })
    expect((read.value as Extract<GroupSelectionState, { kind: 'corrupt' }>).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'duplicate-group-key', layer: 'user-dsh', path: USER_STATE }),
    )
    const resolved = await duplicate.management.readGroupSelection({
      groupKey: 'g',
      scope: 'project',
      context: PROJECT_CONTEXT,
      effectiveMembers: ['alpha'],
    })
    expect(resolved).toMatchObject({ status: 'corrupt', configured: false, activeMembers: [] })
    expect(resolved.mode).toBeUndefined()
    expect(resolved.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['duplicate-group-key', 'corrupt-group-state'])
    const applied = await duplicate.manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      selection: { mode: 'all', active: [] },
      context: PROJECT_CONTEXT,
    })
    expect(applied.outcome).toBe('corrupt')
    expect(duplicate.files.get(USER_STATE)).toBe(duplicateText)
    const deleted = await duplicate.manager.deleteGroupSelection({ groupKey: 'g', layer: 'user-dsh', context: PROJECT_CONTEXT })
    expect(deleted.outcome).toBe('corrupt')
    expect(duplicate.files.get(USER_STATE)).toBe(duplicateText)
    const unlinked = await duplicate.manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'alpha',
      effectiveMembers: ['alpha'],
      context: PROJECT_CONTEXT,
    })
    expect(unlinked.outcome).toBe('corrupt')
    expect(duplicate.files.get(USER_STATE)).toBe(duplicateText)

    const malformedText = 'groups:\n  "g": {"mode":"bogus"}\n'
    const malformed = setup({ files: { [USER_STATE]: malformedText } })
    const malformedRead = await malformed.manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(malformedRead.value).toMatchObject({ kind: 'corrupt' })
    const malformedApply = await malformed.manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      selection: { mode: 'all', active: [] },
      context: PROJECT_CONTEXT,
    })
    expect(malformedApply.outcome).toBe('corrupt')
    expect(malformed.files.get(USER_STATE)).toBe(malformedText)
  })

  it('does not fall through a corrupt higher layer to a valid lower one or the default', async () => {
    const { manager } = setup({
      files: {
        [PROJECT_STATE]: 'groups:\n  "g": {"mode":"all"}\n  "g": {"mode":"none"}\n',
        [USER_STATE]: groupFile({ g: { mode: 'all', active: [] } }),
      },
    })
    const read = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(read.value).toMatchObject({ kind: 'corrupt' })
    const missingRead = await manager.readGroupSelection({ groupKey: 'other', context: PROJECT_CONTEXT })
    expect(missingRead.value).toMatchObject({ kind: 'corrupt' })
  })

  it('refuses writes on a read-only layer and leaves the file untouched', async () => {
    const original = groupFile({ g: { mode: 'none', active: [] } })
    const { manager, files } = setup({ readOnlyLayers: ['user-dsh'], files: { [USER_STATE]: original } })
    const applied = await manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      selection: { mode: 'all', active: [] },
      context: PROJECT_CONTEXT,
    })
    expect(applied.outcome).toBe('read-only')
    expect(applied.diagnostics).toContainEqual(expect.objectContaining({ code: 'read-only-layer', layer: 'user-dsh', path: USER_STATE }))
    const deleted = await manager.deleteGroupSelection({ groupKey: 'g', layer: 'user-dsh', context: PROJECT_CONTEXT })
    expect(deleted.outcome).toBe('read-only')
    const unlinked = await manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'alpha',
      effectiveMembers: ['alpha'],
      context: PROJECT_CONTEXT,
    })
    expect(unlinked.outcome).toBe('read-only')
    expect(files.get(USER_STATE)).toBe(original)
    const read = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(read.value).toMatchObject({ kind: 'explicit', record: { mode: 'none', active: [] } })
  })

  it('refuses writes on a layer the manager does not declare or that fails to read', async () => {
    const { manager, files } = setup()
    const unavailableLayer = await manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'project-dsh',
      selection: { mode: 'all', active: [] },
      context: USER_CONTEXT,
    })
    expect(unavailableLayer.outcome).toBe('unavailable')
    expect(unavailableLayer.diagnostics).toContainEqual(expect.objectContaining({ code: 'unavailable-layer', layer: 'project-dsh' }))

    const original = groupFile({ g: { mode: 'all', active: [] } })
    const failing = setup({ files: { [USER_STATE]: original }, failReadPaths: [USER_STATE] })
    const applied = await failing.manager.applyGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      selection: { mode: 'none', active: [] },
      context: PROJECT_CONTEXT,
    })
    expect(applied.outcome).toBe('unavailable')
    expect(applied.diagnostics).toContainEqual(expect.objectContaining({ code: 'unavailable-layer', layer: 'user-dsh' }))
    expect(failing.files.get(USER_STATE)).toBe(original)

    const missing = await setup().manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(missing.value).toMatchObject({ kind: 'missing' })
    expect(files.has(PROJECT_STATE)).toBe(false)
  })

  it('treats an unreadable layer as unavailable on read but never as corrupt or explicit', async () => {
    const { manager } = setup({ files: { [USER_STATE]: groupFile({ g: { mode: 'none', active: [] } }) }, failReadPaths: [USER_STATE] })
    const read = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(read.value).toMatchObject({ kind: 'missing' })
    expect((read.value as Extract<GroupSelectionState, { kind: 'missing' }>).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'unavailable-layer', layer: 'user-dsh', path: USER_STATE }),
    )
  })

  it('supports explicit orphan-record deletion and reports absent records as not-found', async () => {
    const { manager, files } = setup()
    const applied = await manager.applyGroupSelection({
      groupKey: 'orphan',
      layer: 'user-dsh',
      selection: { mode: 'none', active: [] },
      context: PROJECT_CONTEXT,
    })
    expect(applied.outcome).toBe('ok')
    const deleted = await manager.deleteGroupSelection({ groupKey: 'orphan', layer: 'user-dsh', context: PROJECT_CONTEXT })
    expect(deleted).toMatchObject({ outcome: 'ok', value: { groupKey: 'orphan', layer: 'user-dsh', path: USER_STATE, changed: true } })
    expect(files.get(USER_STATE)).not.toContain('orphan')
    expect((await manager.readGroupSelection({ groupKey: 'orphan', context: PROJECT_CONTEXT })).value).toEqual({ kind: 'missing' })
    const again = await manager.deleteGroupSelection({ groupKey: 'orphan', layer: 'user-dsh', context: PROJECT_CONTEXT })
    expect(again.outcome).toBe('not-found')
    const missingLayer = await manager.deleteGroupSelection({ groupKey: 'orphan', layer: 'project-dsh', context: USER_CONTEXT })
    expect(missingLayer.outcome).toBe('unavailable')
  })

  it('unlinks one explicit selection through the manager capability and leaves untouched files alone', async () => {
    const original = groupFile({ g: { mode: 'all', active: [] } })
    const { manager, files } = setup({ files: { [USER_STATE]: original } })
    const unlinked = await manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'a',
      effectiveMembers: ['a', 'b'],
      context: PROJECT_CONTEXT,
    })
    expect(unlinked).toMatchObject({ outcome: 'ok', value: { changed: true } })
    const read = await manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })
    expect(read.value).toMatchObject({ kind: 'explicit', record: { mode: 'custom', active: ['b'] } })

    const single = setup({ files: { [USER_STATE]: groupFile({ g: { mode: 'all', active: [] } }) } })
    const toNone = await single.manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'only',
      effectiveMembers: ['only'],
      context: PROJECT_CONTEXT,
    })
    expect(toNone).toMatchObject({ outcome: 'ok', value: { changed: true } })
    expect(single.files.get(USER_STATE)).toContain('{"mode":"none"}')

    const noneText = groupFile({ g: { mode: 'none', active: [] } })
    const none = setup({ files: { [USER_STATE]: noneText } })
    const unchanged = await none.manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'a',
      effectiveMembers: ['a'],
      context: PROJECT_CONTEXT,
    })
    expect(unchanged).toMatchObject({ outcome: 'ok', value: { changed: false } })
    expect(none.files.get(USER_STATE)).toBe(noneText)

    const staleText = groupFile({ g: { mode: 'custom', active: ['gone-1', 'gone-2'] } })
    const stale = setup({ files: { [USER_STATE]: staleText } })
    const removedStale = await stale.manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'gone-1',
      effectiveMembers: ['a'],
      context: PROJECT_CONTEXT,
    })
    expect(removedStale).toMatchObject({ outcome: 'ok', value: { changed: true } })
    expect((await stale.manager.readGroupSelection({ groupKey: 'g', context: PROJECT_CONTEXT })).value).toMatchObject({
      kind: 'explicit',
      record: { mode: 'custom', active: ['gone-2'] },
    })

    const beforeNotFound = files.get(USER_STATE)
    const missingDefault = setup()
    const fromMissing = await missingDefault.manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'only',
      effectiveMembers: ['only'],
      context: PROJECT_CONTEXT,
    })
    expect(fromMissing).toMatchObject({ outcome: 'ok', value: { changed: true } })
    expect(missingDefault.files.get(USER_STATE)).toContain('{"mode":"none"}')

    const notFound = await manager.unlinkGroupSelection({
      groupKey: 'g',
      layer: 'user-dsh',
      entry: 'never',
      effectiveMembers: ['a', 'b'],
      context: PROJECT_CONTEXT,
    })
    expect(notFound.outcome).toBe('not-found')
    expect(files.get(USER_STATE)).toBe(beforeNotFound)
  })
})
