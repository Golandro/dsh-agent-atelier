/**
 * Group-selection write-face planning helpers (#233 / #234 / #265).
 *
 * Pure normalization and target calculation over one resolved group selection.
 * The server derives effective members E from the merged effective snapshot via
 * the single catalog rule `modelGroupOf`; clients never enumerate members. The
 * opaque plan base is constructed independently (same `wbase:v1:` discipline as
 * the resource write kernel), never from read-face tokens / entry ETags / chunk
 * ETags / scanId, and no plan token is stored.
 */
import { modelGroupOf } from '../../catalog/index.ts'
import {
  compareCodepoint,
  normalizeSelectionRecord,
  resolveGroupSelection,
  unlinkSelectionEntry,
} from './read.ts'
import { InvalidWriteRequestError } from '../client-contract/client-errors.ts'
import { writeBaseOf, type WriteBaseDigest } from '../write-kernel/index.ts'

import type {
  GroupSelectionRecord,
  GroupSelectionResolution,
  ManagementDiagnostic,
  ModelDefinition,
  PolicyManager,
  PolicyManagerOutcome,
} from '../../contract/index.ts'
import type {
  GroupSelectionOperation,
  GroupSelectionOperationKind,
} from './group-operation.ts'
import type {
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from './group-write-contract.ts'
import type { WriteRejection, WriteRejectionCode, WriteResult } from '../write-kernel/index.ts'

/** Maximum accepted unlink target entry length. */
export const MAX_GROUP_ENTRY_LENGTH = 4096

/** Envelope-normalized group-selection request. */
export interface NormalizedGroupSelectionRequest {
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string | undefined
  readonly base?: string | undefined
  readonly mode?: 'stream' | undefined
}

const OPERATIONS: ReadonlySet<string> = new Set([
  'selectAll',
  'clear',
  'invert',
  'unlink',
  'deleteGroupState',
] satisfies readonly GroupSelectionOperationKind[])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate the request envelope strictly enough for both wire faces: shape and
 * types are envelope errors (`InvalidWriteRequestError`, 400 `invalid-request`);
 * semantic key/layer/state problems stay data rejections.
 */
export function normalizeGroupSelectionRequest(request: unknown): NormalizedGroupSelectionRequest {
  if (!isRecord(request)) throw new InvalidWriteRequestError('group selection request must be an object')
  for (const key of Object.keys(request)) {
    if (!['cwd', 'group', 'layer', 'operation', 'entry', 'base', 'mode'].includes(key)) {
      throw new InvalidWriteRequestError(`unexpected group selection field "${key}" (single-group scope only)`)
    }
  }
  const rawGroup = request['group']
  const rawLayer = request['layer']
  if (typeof rawGroup !== 'string') throw new InvalidWriteRequestError('group selection "group" must be a string')
  if (typeof rawLayer !== 'string') throw new InvalidWriteRequestError('group selection "layer" must be a string')
  const rawCwd = request['cwd']
  if (rawCwd !== undefined && rawCwd !== null && typeof rawCwd !== 'string') {
    throw new InvalidWriteRequestError('group selection "cwd" must be a string or null')
  }
  const rawOperation: unknown = request['operation']
  let operation: GroupSelectionOperationKind
  let operationEntry: string | undefined
  if (typeof rawOperation === 'string') {
    if (!OPERATIONS.has(rawOperation)) throw new InvalidWriteRequestError(`unknown group selection operation: ${rawOperation}`)
    operation = rawOperation as GroupSelectionOperationKind
  } else if (isRecord(rawOperation)) {
    for (const key of Object.keys(rawOperation)) {
      if (key !== 'kind' && key !== 'entry') {
        throw new InvalidWriteRequestError(`unexpected operation field "${key}" (single-group operation only)`)
      }
    }
    const kind = rawOperation['kind']
    if (typeof kind !== 'string' || !OPERATIONS.has(kind)) {
      throw new InvalidWriteRequestError(`unknown group selection operation: ${String(kind)}`)
    }
    operation = kind as GroupSelectionOperationKind
    const innerEntry = rawOperation['entry']
    if (innerEntry !== undefined) {
      if (typeof innerEntry !== 'string') throw new InvalidWriteRequestError('group selection entry must be a string')
      operationEntry = innerEntry
    }
  } else {
    throw new InvalidWriteRequestError('group selection "operation" must be a string or operation object')
  }
  const rawTopEntry: unknown = request['entry']
  if (rawTopEntry !== undefined && typeof rawTopEntry !== 'string') {
    throw new InvalidWriteRequestError('group selection entry must be a string')
  }
  if (operation !== 'unlink' && (operationEntry !== undefined || rawTopEntry !== undefined)) {
    throw new InvalidWriteRequestError('group selection "entry" is only valid for the unlink operation')
  }
  if (operationEntry !== undefined && rawTopEntry !== undefined && operationEntry !== rawTopEntry) {
    throw new InvalidWriteRequestError('group selection operation.entry and entry disagree')
  }
  const rawEntry: string | undefined = operation === 'unlink'
    ? (operationEntry ?? (rawTopEntry as string | undefined))
    : undefined
  const rawBase = request['base']
  if (rawBase !== undefined && typeof rawBase !== 'string') {
    throw new InvalidWriteRequestError('group selection "base" must be a string')
  }
  const rawMode = request['mode']
  if (rawMode !== undefined && rawMode !== 'stream') {
    throw new InvalidWriteRequestError('group selection "mode" must be "stream"')
  }
  return {
    group: rawGroup,
    layer: rawLayer,
    operation,
    ...(rawEntry === undefined ? {} : { entry: rawEntry }),
    ...(rawBase === undefined ? {} : { base: rawBase }),
    ...(rawMode === undefined ? {} : { mode: rawMode }),
  }
}

/** Normalize the operation field without touching a request envelope (shared by plan helpers). */
export function operationKindOf(operation: GroupSelectionOperation): GroupSelectionOperationKind {
  return typeof operation === 'string' ? operation : operation.kind
}

/** Why an unlink target entry is invalid, when it is. */
export function groupEntryProblem(entry: string | undefined): 'missing' | 'empty' | 'tooLong' | 'containsNul' | undefined {
  if (entry === undefined) return 'missing'
  if (entry.length === 0) return 'empty'
  if (entry.length > MAX_GROUP_ENTRY_LENGTH) return 'tooLong'
  if (entry.includes('\0')) return 'containsNul'
  return undefined
}


/** Effective members E of one group from the merged effective snapshot, sorted stably. */
export function effectiveGroupMembersOf(models: readonly ModelDefinition[], group: string): readonly string[] {
  const seen = new Set<string>()
  const members: string[] = []
  for (const model of models) {
    if (modelGroupOf(model) !== group) continue
    if (seen.has(model.modelName)) continue
    seen.add(model.modelName)
    members.push(model.modelName)
  }
  return members.sort(compareCodepoint)
}

/** Canonical current selection record of a resolved status (missing uses the declared default). */
export function currentSelectionOf(resolution: GroupSelectionResolution): GroupSelectionRecord {
  if (resolution.configured) {
    return normalizeSelectionRecord({ mode: resolution.mode ?? 'all', active: resolution.active })
  }
  return { mode: resolution.mode ?? 'all', active: [] }
}

/** Structural equality after canonical normalization. */
export function sameSelection(left: GroupSelectionRecord, right: GroupSelectionRecord): boolean {
  const a = normalizeSelectionRecord(left)
  const b = normalizeSelectionRecord(right)
  if (a.mode !== b.mode) return false
  if (a.active.length !== b.active.length) return false
  return a.active.every((name, index) => name === b.active[index])
}

/**
 * Invert one resolved selection (#231): all -> none, none -> all, custom -> the
 * valid-member complement (KEEPING stale explicit names untouched: other writes
 * never auto-clean stale names). Empty result normalizes to none; a custom list
 * still covering every valid member stays custom (new entries do not apply).
 */
export function invertSelectionOf(resolution: GroupSelectionResolution): GroupSelectionRecord {
  const mode = resolution.mode ?? 'all'
  if (mode === 'all') return { mode: 'none', active: [] }
  if (mode === 'none') return { mode: 'all', active: [] }
  const active = resolution.active
  const memberSet = new Set(resolution.effectiveMembers)
  const activeSet = new Set(active)
  const complement = resolution.effectiveMembers.filter((name) => !activeSet.has(name))
  const stale = active.filter((name) => !memberSet.has(name))
  const next: string[] = []
  const seen = new Set<string>()
  for (const name of [...complement, ...stale]) {
    if (seen.has(name)) continue
    seen.add(name)
    next.push(name)
  }
  if (next.length === 0) return { mode: 'none', active: [] }
  return normalizeSelectionRecord({ mode: 'custom', active: next })
}

/** Input of one pure group-selection target calculation. */
export interface GroupSelectionTargetInput {
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string | undefined
  readonly resolution: GroupSelectionResolution
}

/** Pure target calculation outcome; rejections are data, never throws. */
export interface GroupSelectionTargetResult {
  readonly selection?: GroupSelectionRecord | undefined
  readonly deleteRecord: boolean
  readonly unchanged: boolean
  readonly rejections: readonly WriteRejection[]
}

/** Build one group-selection rejection with the closed write diagnostic key set. */
export function groupSelectionRejection(
  code: WriteRejectionCode,
  messageKey: WriteRejection['messageKey'],
  message: string,
  input: {
    readonly group: string
    readonly layer: string
    readonly operation: GroupSelectionOperationKind
    readonly params?: Readonly<Record<string, string | number>> | undefined
    readonly outcome?: PolicyManagerOutcome | undefined
    readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
  },
): WriteRejection {
  return {
    code,
    message,
    messageKey,
    editIndex: 0,
    ...(input.params === undefined ? {} : { params: input.params }),
    groupKey: input.group,
    layer: input.layer,
    operation: input.operation,
    ...(input.outcome === undefined ? {} : { outcome: input.outcome }),
    ...(input.diagnostics === undefined ? {} : { diagnostics: input.diagnostics }),
  }
}

/**
 * Compute one operation's canonical target selection / delete flag, rejections
 * and unchanged flag from a resolved selection. Setup rejections (invalid key,
 * ownership/layer/manager problems) are added by the caller and short-circuit
 * this calculation.
 */
export function planGroupSelectionTarget(input: GroupSelectionTargetInput): GroupSelectionTargetResult {
  const { group, layer, operation, resolution } = input
  const base = { group, layer, operation }
  const reject = (
    code: WriteRejectionCode,
    messageKey: WriteRejection['messageKey'],
    message: string,
    params?: Readonly<Record<string, string | number>>,
  ): GroupSelectionTargetResult => {
    const rejection: WriteRejection = {
      code,
      message,
      messageKey,
      editIndex: 0,
      ...(params === undefined ? {} : { params }),
      groupKey: base.group,
      layer: base.layer,
      operation: base.operation,
    }
    return { deleteRecord: false, unchanged: false, rejections: [rejection] }
  }

  if (operation === 'unlink') {
    const problem = groupEntryProblem(input.entry)
    if (problem !== undefined) {
      return reject(
        'invalid-group-entry',
        'diagnostic.write.invalidGroupEntry',
        `unlink target entry is invalid: ${problem}`,
        { reason: problem },
      )
    }
  }

  const effectiveMembers = resolution.effectiveMembers
  const configured = resolution.configured
  const orphan = resolution.orphan
  const empty = effectiveMembers.length === 0
  if (operation === 'deleteGroupState') {
    if (!configured) {
      return reject(
        'not-found',
        'diagnostic.write.notFound.groupStateMissing',
        `group "${group}" has no explicit selection record`,
        { group },
      )
    }
    return { deleteRecord: true, unchanged: false, rejections: [] }
  }
  if (orphan) {
    return reject(
      'orphan-group-record',
      'diagnostic.write.orphanGroupRecord',
      `group "${group}" has an orphan selection record and only accepts explicit deletion`,
      { group },
    )
  }
  if (empty && !configured) {
    return reject(
      'unknown-group',
      'diagnostic.write.unknownGroup',
      `model group "${group}" has no effective members`,
      { group },
    )
  }
  const current = currentSelectionOf(resolution)
  switch (operation) {
    case 'selectAll': {
      const selection: GroupSelectionRecord = { mode: 'all', active: [] }
      return { selection, deleteRecord: false, unchanged: sameSelection(current, selection), rejections: [] }
    }
    case 'clear': {
      const selection: GroupSelectionRecord = { mode: 'none', active: [] }
      return { selection, deleteRecord: false, unchanged: sameSelection(current, selection), rejections: [] }
    }
    case 'invert': {
      const selection = invertSelectionOf(resolution)
      return { selection, deleteRecord: false, unchanged: sameSelection(current, selection), rejections: [] }
    }
    case 'unlink': {
      const outcome = unlinkSelectionEntry(resolution, input.entry ?? '')
      if (outcome.kind === 'not-found') {
        return reject(
          'not-found',
          'diagnostic.write.notFound.entryMissing',
          `entry "${input.entry ?? ''}" is not selected in group "${group}"`,
          { name: input.entry ?? '' },
        )
      }
      if (outcome.kind === 'unchanged') {
        return { selection: outcome.selection, deleteRecord: false, unchanged: true, rejections: [] }
      }
      return {
        selection: outcome.selection,
        deleteRecord: false,
        unchanged: sameSelection(current, outcome.selection),
        rejections: [],
      }
    }
  }
}

/** Canonical manifest covered by a group-selection plan base (read set only; no operation/base input). */
export interface GroupSelectionBaseManifestInput {
  readonly cwd: string | null
  readonly projectRoot: string | null
  readonly resourceScope: 'project' | 'user'
  readonly group: string
  readonly targetLayer: string
  readonly layers: readonly GroupSelectionLayerFacts[]
  readonly effectiveMembers: readonly string[]
  readonly resolution?: GroupSelectionResolution | undefined
  readonly ownershipState?: 'linked' | 'unlinked' | 'host' | 'unavailable' | undefined
  readonly manager?: PolicyManager | undefined
  readonly ownershipDiagnostics?: readonly ManagementDiagnostic[] | undefined
  readonly setupDiagnostics?: readonly ManagementDiagnostic[] | undefined
}

/** Stable machine facts of one declared manager layer included in the base. */
export interface GroupSelectionLayerFacts {
  readonly name: string
  readonly source?: string | undefined
  readonly path?: string | undefined
  readonly writable: boolean
}

function canonicalResolution(resolution: GroupSelectionResolution): unknown {
  return {
    status: resolution.status,
    configured: resolution.configured,
    mode: resolution.mode ?? null,
    active: [...resolution.active],
    effectiveMembers: [...resolution.effectiveMembers],
    activeMembers: [...resolution.activeMembers],
    staleActive: [...resolution.staleActive],
    orphan: resolution.orphan,
    allIn: resolution.allIn,
    managerId: resolution.managerId ?? null,
    source: resolution.source === undefined
      ? null
      : {
          managerId: resolution.source.managerId,
          layer: resolution.source.layer ?? null,
          source: resolution.source.source ?? null,
          path: resolution.source.path ?? null,
        },
    unlinkedCause: resolution.unlinkedCause ?? null,
    diagnostics: resolution.diagnostics.map(canonicalDiagnostic),
  }
}

function canonicalDiagnostic(diagnostic: ManagementDiagnostic): unknown {
  return {
    code: diagnostic.code,
    resource: diagnostic.resource === undefined
      ? null
      : { kind: diagnostic.resource.kind, key: diagnostic.resource.key, scope: diagnostic.resource.scope },
    groupKey: diagnostic.groupKey ?? null,
    entry: diagnostic.entry ?? null,
    entries: diagnostic.entries === undefined ? null : [...diagnostic.entries],
    managerId: diagnostic.managerId ?? null,
    layer: diagnostic.layer ?? null,
    path: diagnostic.path ?? null,
    operation: diagnostic.operation ?? null,
    unlinkedCause: diagnostic.unlinkedCause ?? null,
    conflictOwner: diagnostic.conflictOwner ?? null,
  }
}

/** Build the opaque independent base for one group-selection read set. */
export function groupSelectionBaseOf(
  input: GroupSelectionBaseManifestInput,
  digest: WriteBaseDigest | undefined,
): string {
  const manifest = {
    baseVersion: 1,
    kind: 'group-selection',
    scope: { cwd: input.cwd, projectRoot: input.projectRoot },
    resource: { kind: 'model-prompt-group-selection', key: input.group, scope: input.resourceScope },
    targetLayer: input.targetLayer,
    layers: input.layers.map((layer) => ({
      name: layer.name,
      source: layer.source ?? null,
      path: layer.path ?? null,
      writable: layer.writable,
    })),
    effectiveMembers: [...input.effectiveMembers],
    resolution: input.resolution === undefined ? null : canonicalResolution(input.resolution),
    ownershipState: input.ownershipState ?? null,
    manager: input.manager === undefined
      ? null
      : {
          id: input.manager.id,
          apiVersion: input.manager.apiVersion,
          capabilities: {
            manageConfig: input.manager.capabilities?.manageConfig === true,
            atomicApply: input.manager.capabilities?.atomicApply === true,
            revision: input.manager.capabilities?.revision === true,
            unlink: input.manager.capabilities?.unlink === true,
            stream: input.manager.capabilities?.stream === true,
          },
          defaultSelectionMode: input.manager.defaultSelectionMode === 'none' ? 'none' : 'all',
          resources: [...input.manager.resources].sort(compareCodepoint),
          scopes: [...input.manager.scopes].sort(compareCodepoint),
        },
    ownershipDiagnostics: (input.ownershipDiagnostics ?? []).map(canonicalDiagnostic),
    setupDiagnostics: (input.setupDiagnostics ?? []).map(canonicalDiagnostic),
  }
  return writeBaseOf(manifest, digest)
}

/** Resolve selection facts for a read set using the shared pure core (used when building base + plan). */
export function resolveSelectionFromState(
  groupKey: string,
  effectiveMembers: readonly string[],
  state: Parameters<typeof resolveGroupSelection>[0]['state'],
  defaultMode: 'all' | 'none',
  managerId: string | undefined,
  allIn: boolean,
): GroupSelectionResolution {
  return resolveGroupSelection({
    groupKey,
    effectiveMembers,
    state,
    defaultMode,
    ...(managerId === undefined ? {} : { managerId }),
    allIn,
  })
}

/** Type guard that the runtime request satisfies the exported domain shape. */
export function asGroupSelectionRequest(request: GroupSelectionRequest): GroupSelectionRequest {
  return request
}

/** Inputs of one group-selection write report assembled from a manager answer. */
export interface GroupSelectionReportInput {
  readonly localManager: boolean
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly outcome: PolicyManagerOutcome
  readonly managerId?: string | undefined
  readonly changed: boolean
  readonly writeState: GroupSelectionWriteReport['writeState']
  readonly path?: string | undefined
  readonly diagnostics: readonly ManagementDiagnostic[]
  readonly selection?: GroupSelectionResolution | undefined
  readonly effectiveMembers?: readonly string[] | undefined
  readonly message?: string | undefined
  readonly unchanged?: boolean | undefined
}

/** Build one group-selection report from a manager result (local rows only when a real path exists). */
export function groupSelectionReportOf(input: GroupSelectionReportInput): GroupSelectionWriteReport {
  const results: WriteResult[] = []
  const localPath = input.localManager
    ? input.path ?? (input.outcome === 'ok'
      ? undefined
      : input.diagnostics.find((diagnostic) => typeof diagnostic.path === 'string')?.path)
    : undefined
  if (localPath !== undefined && input.outcome === 'ok') {
    results.push({
      ok: true,
      file: localPath,
      ...(input.changed ? {} : { unchanged: true as const }),
    })
  } else if (localPath !== undefined) {
    const code: Extract<WriteResult, { ok: false }>['code'] = input.outcome === 'read-only'
      ? 'read-only'
      : input.outcome === 'not-found'
        ? 'not-found'
        : input.outcome === 'corrupt' || input.outcome === 'invalid-input'
          ? 'invalid-content'
          : 'io-error'
    const messageKey: Extract<WriteResult, { ok: false }>['messageKey'] = input.outcome === 'read-only'
      ? 'diagnostic.write.readOnly.notUserEditable'
      : input.outcome === 'not-found'
        ? 'diagnostic.write.notFound.groupStateMissing'
        : input.outcome === 'corrupt' || input.outcome === 'invalid-input'
          ? 'diagnostic.write.corruptGroupState'
          : 'diagnostic.write.managerFailure'
    results.push({
      ok: false,
      file: localPath,
      code,
      message: input.message ?? String(input.outcome),
      messageKey,
    })
  }
  const selection = input.selection === undefined || input.operation === 'deleteGroupState'
    ? undefined
    : currentSelectionOf(input.selection)
  return {
    kind: 'report',
    group: input.group,
    layer: input.layer,
    operation: input.operation,
    outcome: input.outcome,
    ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
    ...(input.message === undefined ? {} : { message: input.message }),
    changed: input.changed,
    writeState: input.writeState,
    diagnostics: input.diagnostics,
    results,
    digests: [],
    ...(selection === undefined ? {} : { selection }),
    ...(input.effectiveMembers === undefined ? {} : { effectiveMembers: input.effectiveMembers }),
    ...(input.selection === undefined ? {} : { resolution: input.selection }),
    ...(localPath === undefined ? {} : { path: localPath }),
    ...(input.unchanged === true ? { unchanged: true as const } : {}),
  }
}
