/**
 * The built-in generic policy manager (#232 / #231 / #262).
 *
 * Implicit and always present on the registry service (`genericManager`), it
 * obeys the same capabilities / layer / result protocol as every external policy
 * manager and owns the first landing resource: model prompt group selection.
 * Its layers are dynamic declarations that v1 maps onto the existing catalog
 * layer sources `project-dsh` / `user-dsh` (never hardcoded in the selection
 * core); each layer's records are stored in `model-groups.yaml` next to that
 * layer's `registry.yaml` and are read / written through the injected
 * `ControlFileSystem` port with the shared atomic write helper. Writes never
 * touch model entry files.
 */
import { dirname, join } from 'node:path'

import { aliasRegistryLayers } from '../../catalog/index.ts'
import {
  GENERIC_MANAGER_ID,
  MANAGEMENT_API_VERSION,
  RESOURCE_KINDS,
} from '../../contract/index.ts'
import { normalizeSelectionRecord, resolveGroupSelection, unlinkSelectionEntry } from './group-selection.ts'
import {
  deleteGroupStateFile,
  parseGroupStateFile,
  upsertGroupStateFile,
  type GroupStateEntry,
} from './group-state-file.ts'
import { writePreparedFile } from '../write-kernel/index.ts'

import type { ControlFileSystem } from '../../catalog/index.ts'
import type {
  AliasRegistryLayerSource,
  GroupSelectionApplyInput,
  GroupSelectionDeleteInput,
  GroupSelectionListEntry,
  GroupSelectionListInput,
  GroupSelectionReadInput,
  GroupSelectionRecord,
  GroupSelectionState,
  GroupSelectionUnlinkInput,
  GroupSelectionWriteResult,
  ManagementDiagnostic,
  PolicyManager,
  PolicyManagerContext,
  PolicyManagerLayer,
  PolicyManagerResult,
} from '../../contract/index.ts'

/** File name the generic manager gives its group state in every declared layer. */
export const MODEL_GROUP_STATE_FILE_NAME = 'model-groups.yaml'

/** Dependencies injected into the built-in generic manager. */
export interface GenericPolicyManagerDependencies {
  readonly fileSystem: ControlFileSystem
  /** Declared layer sources marked read-only; writes to them are refused as data. */
  readonly readOnlyLayers?: readonly AliasRegistryLayerSource[] | undefined
}

type LayerFileRead =
  | {
      readonly kind: 'ok'
      readonly layer: PolicyManagerLayer
      readonly path: string
      readonly text: string | undefined
      readonly entries: readonly GroupStateEntry[]
    }
  | {
      readonly kind: 'corrupt'
      readonly layer: PolicyManagerLayer
      readonly path: string
      readonly diagnostics: readonly ManagementDiagnostic[]
    }
  | {
      readonly kind: 'unavailable'
      readonly layer: PolicyManagerLayer
      readonly path: string
      readonly diagnostics: readonly ManagementDiagnostic[]
    }

function layerDiagnostics(
  diagnostics: readonly ManagementDiagnostic[],
  layer: PolicyManagerLayer,
  path: string,
): readonly ManagementDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    managerId: GENERIC_MANAGER_ID,
    layer: layer.name,
    path,
  }))
}

function validRecord(record: GroupSelectionRecord): boolean {
  if (record.mode !== 'all' && record.mode !== 'none' && record.mode !== 'custom') return false
  if (!Array.isArray(record.active)) return false
  return record.active.every((name) => typeof name === 'string')
}

/** Create the built-in generic manager over the injected write port. */
export function createGenericPolicyManager(dependencies: GenericPolicyManagerDependencies): PolicyManager {
  const fileSystem = dependencies.fileSystem
  const readOnlyLayers = new Set(dependencies.readOnlyLayers ?? [])

  function listLayers(context: PolicyManagerContext): readonly PolicyManagerLayer[] {
    return aliasRegistryLayers(context.projectRoot, context.dshHome).map((layer) => ({
      name: layer.source,
      source: layer.source,
      path: join(dirname(layer.path), MODEL_GROUP_STATE_FILE_NAME),
      writable: !readOnlyLayers.has(layer.source),
    }))
  }

  function layerNamed(context: PolicyManagerContext, name: string): PolicyManagerLayer | undefined {
    return listLayers(context).find((layer) => layer.name === name)
  }

  async function readLayerFile(layer: PolicyManagerLayer): Promise<LayerFileRead> {
    const path = layer.path
    if (path === undefined) {
      return {
        kind: 'unavailable',
        layer,
        path: '',
        diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name }],
      }
    }
    let text: string | undefined
    try {
      text = await fileSystem.readTextFile(path)
    } catch {
      return {
        kind: 'unavailable',
        layer,
        path,
        diagnostics: layerDiagnostics([{ code: 'unavailable-layer' }], layer, path),
      }
    }
    if (text === undefined) return { kind: 'ok', layer, path, text: undefined, entries: [] }
    const parsed = parseGroupStateFile(text)
    if (!parsed.ok) {
      return { kind: 'corrupt', layer, path, diagnostics: layerDiagnostics(parsed.diagnostics, layer, path) }
    }
    return { kind: 'ok', layer, path, text, entries: parsed.document.entries }
  }

  async function readState(context: PolicyManagerContext, groupKey: string): Promise<GroupSelectionState> {
    const collected: ManagementDiagnostic[] = []
    for (const layer of listLayers(context)) {
      const read = await readLayerFile(layer)
      if (read.kind === 'unavailable') {
        collected.push(...read.diagnostics)
        continue
      }
      if (read.kind === 'corrupt') {
        return {
          kind: 'corrupt',
          source: { managerId: GENERIC_MANAGER_ID, layer: layer.name, ...(layer.source === undefined ? {} : { source: layer.source }), path: read.path },
          diagnostics: [...collected, ...read.diagnostics],
        }
      }
      const entry = read.entries.find((candidate) => candidate.key === groupKey)
      if (entry === undefined) continue
      return {
        kind: 'explicit',
        record: entry.record,
        source: { managerId: GENERIC_MANAGER_ID, layer: layer.name, ...(layer.source === undefined ? {} : { source: layer.source }), path: read.path },
        ...(collected.length === 0 ? {} : { diagnostics: collected }),
      }
    }
    return { kind: 'missing', ...(collected.length === 0 ? {} : { diagnostics: collected }) }
  }

  async function writeSelection(
    layer: PolicyManagerLayer,
    groupKey: string,
    selection: GroupSelectionRecord,
  ): Promise<PolicyManagerResult<GroupSelectionWriteResult>> {
    if (layer.path === undefined) {
      return { outcome: 'unavailable', diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name }] }
    }
    if (!layer.writable) {
      return {
        outcome: 'read-only',
        diagnostics: [{ code: 'read-only-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name, path: layer.path }],
      }
    }
    const read = await readLayerFile(layer)
    if (read.kind === 'unavailable') return { outcome: 'unavailable', diagnostics: read.diagnostics }
    if (read.kind === 'corrupt') return { outcome: 'corrupt', diagnostics: read.diagnostics }
    const edit = upsertGroupStateFile(read.text ?? '', groupKey, selection)
    if (!edit.ok) {
      return { outcome: 'corrupt', diagnostics: layerDiagnostics(edit.diagnostics, layer, read.path) }
    }
    const value: GroupSelectionWriteResult = { groupKey, layer: layer.name, path: read.path, changed: edit.changed }
    if (!edit.changed) return { outcome: 'ok', value }
    const written = await writePreparedFile(read.path, edit.text, fileSystem)
    if (!written.ok) {
      return {
        outcome: 'failure',
        diagnostics: [{ code: 'manager-failure', managerId: GENERIC_MANAGER_ID, layer: layer.name, path: read.path }],
      }
    }
    return { outcome: 'ok', value }
  }

  return {
    id: GENERIC_MANAGER_ID,
    apiVersion: MANAGEMENT_API_VERSION,
    capabilities: { manageConfig: true, atomicApply: true, revision: false, unlink: true, stream: false },
    resources: RESOURCE_KINDS,
    scopes: ['project', 'user'],
    defaultSelectionMode: 'all',
    listLayers,
    async readGroupSelection(input: GroupSelectionReadInput): Promise<PolicyManagerResult<GroupSelectionState>> {
      const state = await readState(input.context, input.groupKey)
      return { outcome: 'ok', value: state }
    },
    async listGroupSelections(input: GroupSelectionListInput): Promise<PolicyManagerResult<readonly GroupSelectionListEntry[]>> {
      const collected: ManagementDiagnostic[] = []
      const seen = new Set<string>()
      const entries: GroupSelectionListEntry[] = []
      for (const layer of listLayers(input.context)) {
        const read = await readLayerFile(layer)
        if (read.kind === 'unavailable') {
          collected.push(...read.diagnostics)
          continue
        }
        if (read.kind === 'corrupt') {
          return { outcome: 'corrupt', diagnostics: [...collected, ...read.diagnostics] }
        }
        for (const entry of read.entries) {
          if (seen.has(entry.key)) continue
          seen.add(entry.key)
          entries.push({ groupKey: entry.key, layer: layer.name, path: read.path, record: entry.record })
        }
      }
      return {
        outcome: 'ok',
        value: entries,
        ...(collected.length === 0 ? {} : { diagnostics: collected }),
      }
    },
    async applyGroupSelection(input: GroupSelectionApplyInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>> {
      if (!validRecord(input.selection)) return { outcome: 'invalid-input' }
      const layer = layerNamed(input.context, input.layer)
      if (layer === undefined) {
        return {
          outcome: 'unavailable',
          diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: input.layer }],
        }
      }
      return await writeSelection(layer, input.groupKey, normalizeSelectionRecord(input.selection))
    },
    async deleteGroupSelection(input: GroupSelectionDeleteInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>> {
      const layer = layerNamed(input.context, input.layer)
      if (layer === undefined) {
        return {
          outcome: 'unavailable',
          diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: input.layer }],
        }
      }
      if (layer.path === undefined) {
        return { outcome: 'unavailable', diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name }] }
      }
      if (!layer.writable) {
        return {
          outcome: 'read-only',
          diagnostics: [{ code: 'read-only-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name, path: layer.path }],
        }
      }
      const read = await readLayerFile(layer)
      if (read.kind === 'unavailable') return { outcome: 'unavailable', diagnostics: read.diagnostics }
      if (read.kind === 'corrupt') return { outcome: 'corrupt', diagnostics: read.diagnostics }
      const edit = deleteGroupStateFile(read.text ?? '', input.groupKey)
      if (!edit.ok) {
        return { outcome: 'corrupt', diagnostics: layerDiagnostics(edit.diagnostics, layer, read.path) }
      }
      if (!edit.changed) return { outcome: 'not-found' }
      const written = await writePreparedFile(read.path, edit.text, fileSystem)
      if (!written.ok) {
        return {
          outcome: 'failure',
          diagnostics: [{ code: 'manager-failure', managerId: GENERIC_MANAGER_ID, layer: layer.name, path: read.path }],
        }
      }
      return { outcome: 'ok', value: { groupKey: input.groupKey, layer: layer.name, path: read.path, changed: true } }
    },
    async unlinkGroupSelection(input: GroupSelectionUnlinkInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>> {
      const layer = layerNamed(input.context, input.layer)
      if (layer === undefined) {
        return {
          outcome: 'unavailable',
          diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: input.layer }],
        }
      }
      if (layer.path === undefined) {
        return { outcome: 'unavailable', diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name }] }
      }
      if (!layer.writable) {
        return {
          outcome: 'read-only',
          diagnostics: [{ code: 'read-only-layer', managerId: GENERIC_MANAGER_ID, layer: layer.name, path: layer.path }],
        }
      }
      const targetRead = await readLayerFile(layer)
      if (targetRead.kind === 'unavailable') return { outcome: 'unavailable', diagnostics: targetRead.diagnostics }
      if (targetRead.kind === 'corrupt') return { outcome: 'corrupt', diagnostics: targetRead.diagnostics }
      const state = await readState(input.context, input.groupKey)
      if (state.kind === 'corrupt') return { outcome: 'corrupt', diagnostics: state.diagnostics }
      const resolution = resolveGroupSelection({
        groupKey: input.groupKey,
        effectiveMembers: input.effectiveMembers,
        state,
        defaultMode: 'all',
        managerId: GENERIC_MANAGER_ID,
      })
      if (resolution.status !== 'resolved') {
        return { outcome: resolution.status === 'unlinked' ? 'unlinked' : resolution.status === 'host' ? 'host-owned' : 'failure', diagnostics: resolution.diagnostics }
      }
      const outcome = unlinkSelectionEntry(resolution, input.entry)
      if (outcome.kind === 'not-found') return { outcome: 'not-found' }
      if (outcome.kind === 'unchanged') {
        return { outcome: 'ok', value: { groupKey: input.groupKey, layer: layer.name, path: layer.path, changed: false } }
      }
      return await writeSelection(layer, input.groupKey, outcome.selection)
    },
  }
}
