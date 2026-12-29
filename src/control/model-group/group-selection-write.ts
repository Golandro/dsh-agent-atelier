/**
 * Group-selection write-face planning helpers (#233 / #234 / #265).
 *
 * Pure normalization, selection math and target calculation over one resolved
 * group selection. The server derives effective members E from the merged
 * effective snapshot via the single catalog rule modelGroupOf; clients never
 * enumerate members.
 */
import { groupKeyProblem, MAX_GROUP_KEY_LENGTH, modelGroupOf } from '../../catalog/index.ts'
import {
  compareCodepoint,
  normalizeSelectionRecord,
  unlinkSelectionEntry,
} from './read.ts'
import { InvalidWriteRequestError } from '../client-contract/client-errors.ts'

import type {
  GroupSelectionRecord,
  GroupSelectionResolution,
  ManagementDiagnostic,
  ModelDefinition,
  PolicyManagerOutcome,
} from '../../contract/index.ts'
import type { GroupSelectionOperationKind } from './group-operation.ts'
import type { WriteRejection, WriteRejectionCode } from '../write-kernel/index.ts'

/** Maximum accepted unlink target entry length (same bound as catalog group keys). */
export const MAX_GROUP_ENTRY_LENGTH = MAX_GROUP_KEY_LENGTH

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

/** Why an unlink target entry is invalid, when it is (delegates to catalog groupKeyProblem). */
export function groupEntryProblem(entry: string | undefined): 'missing' | 'empty' | 'tooLong' | 'containsNul' | undefined {
  if (entry === undefined) return 'missing'
  return groupKeyProblem(entry)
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
    wording: string,
    params?: Readonly<Record<string, string | number>>,
  ): GroupSelectionTargetResult => ({
    deleteRecord: false,
    unchanged: false,
    rejections: [groupSelectionRejection(code, messageKey, wording, {
      ...base,
      ...(params === undefined ? {} : { params }),
    })],
  })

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

/** Whether a normalized group-selection request must answer `stale-plan` (missing invert base or planned base mismatch). */
export function isGroupSelectionStalePlan(normalized: NormalizedGroupSelectionRequest, planBase?: string): boolean {
  if (normalized.operation === 'invert' && (normalized.base === undefined || normalized.base.length === 0)) return true
  return planBase !== undefined && normalized.base !== undefined && normalized.base !== planBase
}
