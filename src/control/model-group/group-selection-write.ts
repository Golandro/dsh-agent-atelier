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
import { groupKeyProblem, modelGroupOf } from '../../catalog/index.ts'
import {
  compareCodepoint,
  normalizeSelectionRecord,
  resolveGroupSelection,
  unlinkSelectionEntry,
} from './read.ts'
import { createPolicyManagement } from './group-management.ts'
import { GENERIC_MANAGER_ID, POLICY_MANAGER_REQUIRED_CAPABILITIES } from '../../contract/index.ts'
import { InvalidWriteRequestError } from '../client-contract/client-errors.ts'
import { writeBaseOf, type WriteBaseDigest } from '../write-kernel/index.ts'

import type {
  GroupSelectionRecord,
  GroupSelectionResolution,
  GroupSelectionWriteResult,
  ManagementDiagnostic,
  ModelDefinition,
  PolicyManager,
  PolicyManagerContext,
  PolicyManagerLayer,
  PolicyManagerOutcome,
  PolicyManagerResult,
  PolicyManagers,
  ResourceOwnershipResolution,
} from '../../contract/index.ts'
import type { PolicyManagement } from './group-management.ts'
import type {
  GroupSelectionOperation,
  GroupSelectionOperationKind,
} from './group-operation.ts'
import type {
  GroupSelectionPlan,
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

/** One resolved group-selection write scope (requested cwd plus the single project root). */
export interface GroupSelectionWriteScope {
  readonly requestedCwd: string | null
  readonly projectRoot: string | null
}

/**
 * Narrow dependency input of one group-selection write plan (#296 / #310).
 * The parent core resolves scope, reads the merged snapshot for E and builds
 * the policy-manager context; the model-group subpackage owns every domain
 * validation / rejection / plan / base rule.
 */
export interface GroupSelectionWriteContextInput {
  readonly normalized: NormalizedGroupSelectionRequest
  readonly scope: GroupSelectionWriteScope
  readonly resourceScope: 'project' | 'user'
  readonly context: PolicyManagerContext
  readonly effectiveMembers: readonly string[]
  readonly managers: PolicyManagers | undefined
  readonly digest: WriteBaseDigest | undefined
}

/** Resolved plan context shared by plan and apply (core only orchestrates its calls). */
export interface GroupSelectionWriteContext {
  readonly normalized: NormalizedGroupSelectionRequest
  readonly scope: GroupSelectionWriteScope
  readonly resourceScope: 'project' | 'user'
  readonly context: PolicyManagerContext
  readonly management?: PolicyManagement | undefined
  readonly manager?: PolicyManager | undefined
  readonly ownership?: ResourceOwnershipResolution | undefined
  readonly layers: readonly PolicyManagerLayer[]
  readonly layer?: PolicyManagerLayer | undefined
  readonly resolution?: GroupSelectionResolution | undefined
  readonly target: GroupSelectionTargetResult
  readonly localManager: boolean
  readonly plan: GroupSelectionPlan
}

/**
 * Build the full group-selection write context: key / ownership / layer /
 * capability validation, manager resolution read, target plan and independent
 * read-set base (#296). Errors stay data rejections, never throws.
 */
export async function buildGroupSelectionWriteContext(input: GroupSelectionWriteContextInput): Promise<GroupSelectionWriteContext> {
  const { normalized, scope, resourceScope, context, effectiveMembers, managers: rawManagers, digest } = input
  const setupRejections: WriteRejection[] = []
  const setupDiagnostics: ManagementDiagnostic[] = []
  const pushRejection = (
    code: WriteRejectionCode,
    messageKey: WriteRejection['messageKey'],
    message: string,
    params?: Readonly<Record<string, string | number>>,
    outcome?: PolicyManagerOutcome,
    diagnostics?: readonly ManagementDiagnostic[],
  ): void => {
    if (setupRejections.some((existing) => existing.code === code)) return
    const rejection: WriteRejection = {
      code,
      message,
      messageKey,
      editIndex: 0,
      ...(params === undefined ? {} : { params }),
      groupKey: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      ...(outcome === undefined ? {} : { outcome }),
      ...(diagnostics === undefined ? {} : { diagnostics }),
    }
    setupRejections.push(rejection)
    if (diagnostics !== undefined) setupDiagnostics.push(...diagnostics)
  }

  const keyProblem = groupKeyProblem(normalized.group)
  if (keyProblem !== undefined) {
    pushRejection(
      'invalid-group-key',
      'diagnostic.write.invalidGroupKey',
      'invalid group key "' + normalized.group + '": ' + keyProblem,
      { group: normalized.group, reason: keyProblem },
    )
  }

  let management: PolicyManagement | undefined
  let ownership: ResourceOwnershipResolution | undefined
  let manager: PolicyManager | undefined
  let layers: readonly PolicyManagerLayer[] = []
  let layer: PolicyManagerLayer | undefined
  let resolution: GroupSelectionResolution | undefined
  let ownershipState: 'linked' | 'unlinked' | 'host' | 'unavailable' = 'unavailable'

  if (rawManagers === undefined) {
    pushRejection(
      'unlinked',
      'diagnostic.write.unlinked',
      'the policy manager registry is unavailable',
      { group: normalized.group },
      'unlinked',
      [{ code: 'unlinked-owner', resource: { kind: 'model-prompt-group-selection', key: normalized.group, scope: resourceScope }, unlinkedCause: 'registry-unavailable' }],
    )
  } else {
    management = createPolicyManagement(rawManagers)
    const declaration = {
      resource: { kind: 'model-prompt-group-selection' as const, key: normalized.group, scope: resourceScope },
    }
    ownership = management.resolveOwnership(declaration)
    ownershipState = ownership.state
    if (ownership.state === 'host') {
      pushRejection(
        'host-owned',
        'diagnostic.write.hostOwned',
        'host resources are never writable through the group-selection write face',
        undefined,
        'host-owned',
        ownership.diagnostics,
      )
    } else if (ownership.state === 'unlinked') {
      const cause = ownership.unlinkedCause
      if (cause === 'capability-missing') {
        pushRejection(
          'capability-missing',
          'diagnostic.write.capabilityMissing',
          'the policy manager lacks the manageConfig capability',
          { operation: 'read', capabilities: 'manageConfig' },
          'capability-missing',
          ownership.diagnostics,
        )
      } else {
        pushRejection(
          'unlinked',
          'diagnostic.write.unlinked',
          'resource "' + normalized.group + '" is unlinked (' + (cause ?? 'unknown') + ')',
          { group: normalized.group },
          'unlinked',
          ownership.diagnostics,
        )
      }
    } else {
      manager = ownership.manager
      if (manager === undefined) {
        pushRejection(
          'unlinked',
          'diagnostic.write.unlinked',
          'resource "' + normalized.group + '" has no linked policy manager',
          { group: normalized.group },
          'unlinked',
          ownership.diagnostics,
        )
      } else {
        try {
          layers = [...manager.listLayers(context)]
        } catch {
          layers = []
          pushRejection(
            'manager-failure',
            'diagnostic.write.managerFailure',
            'the policy manager failed to list its layers',
            { operation: normalized.operation },
            'failure',
            [{ code: 'manager-failure', resource: declaration.resource, managerId: manager.id, operation: 'read' }],
          )
        }
        if (setupRejections.some((existing) => existing.code === 'manager-failure')) {
          layer = undefined
        } else {
          layer = layers.find((candidate) => candidate.name === normalized.layer)
          if (layer === undefined) {
            pushRejection(
              'unknown-layer',
              'diagnostic.write.unknownLayer',
              'the policy manager does not declare target layer "' + normalized.layer + '"',
              { layer: normalized.layer },
            )
          } else if (!layer.writable) {
            pushRejection(
              'read-only',
              'diagnostic.write.readOnly.notUserEditable',
              'layer "' + layer.name + '" is read-only',
              { source: layer.name },
            )
          }
          const requiredOperation = normalized.operation === 'unlink'
            ? 'unlink'
            : normalized.operation === 'deleteGroupState'
              ? 'delete'
              : 'apply'
          const missing = POLICY_MANAGER_REQUIRED_CAPABILITIES[requiredOperation]
            .filter((capability) => manager?.capabilities?.[capability] !== true)
          if (missing.length > 0) {
            pushRejection(
              'capability-missing',
              'diagnostic.write.capabilityMissing',
              'the policy manager lacks capabilities required for "' + requiredOperation + '": ' + missing.join(', '),
              { operation: requiredOperation, capabilities: missing.join(', ') },
              'capability-missing',
              [{ code: 'capability-missing', resource: declaration.resource, managerId: manager.id, operation: requiredOperation }],
            )
          }
          resolution = await management.readGroupSelection({
            groupKey: normalized.group,
            scope: resourceScope,
            context,
            effectiveMembers,
          })
          switch (resolution.status) {
            case 'resolved': {
              const unavailable = resolution.diagnostics.find((diagnostic) => diagnostic.code === 'unavailable-layer')
              if (unavailable !== undefined) {
                pushRejection(
                  'unavailable-layer',
                  'diagnostic.write.unavailableLayer',
                  'target layer "' + normalized.layer + '" is unavailable',
                  { layer: normalized.layer },
                  'unavailable',
                  [unavailable],
                )
              }
              break
            }
            case 'corrupt':
              pushRejection(
                'corrupt-group-state',
                'diagnostic.write.corruptGroupState',
                'the group state is corrupt; refusing to write and leaving it untouched',
                undefined,
                'corrupt',
                resolution.diagnostics,
              )
              break
            case 'unlinked':
              pushRejection(
                'unlinked',
                'diagnostic.write.unlinked',
                'resource "' + normalized.group + '" is unlinked',
                { group: normalized.group },
                'unlinked',
                resolution.diagnostics,
              )
              break
            case 'host':
              pushRejection(
                'host-owned',
                'diagnostic.write.hostOwned',
                'host resources are never writable through the group-selection write face',
                undefined,
                'host-owned',
                resolution.diagnostics,
              )
              break
            case 'failed': {
              const first = resolution.diagnostics[0]
              switch (first?.code) {
                case 'read-only-layer':
                  pushRejection(
                    'read-only',
                    'diagnostic.write.readOnly.notUserEditable',
                    'the policy manager reports group "' + normalized.group + '" is read-only',
                    { operation: normalized.operation },
                    'read-only',
                    resolution.diagnostics,
                  )
                  break
                case 'capability-missing':
                  pushRejection(
                    'capability-missing',
                    'diagnostic.write.capabilityMissing',
                    'the policy manager lacks capabilities required for "' + requiredOperation + '": manageConfig',
                    { operation: requiredOperation, capabilities: 'manageConfig' },
                    'capability-missing',
                    resolution.diagnostics,
                  )
                  break
                case 'unknown-result':
                  pushRejection(
                    'manager-unknown',
                    'diagnostic.write.managerUnknown',
                    'the policy manager returned an unknown result for "' + normalized.operation + '"',
                    { operation: normalized.operation },
                    'unknown',
                    resolution.diagnostics,
                  )
                  break
                case 'unavailable-layer':
                  pushRejection(
                    'unavailable-layer',
                    'diagnostic.write.unavailableLayer',
                    'target layer "' + normalized.layer + '" is unavailable',
                    { layer: normalized.layer },
                    'unavailable',
                    resolution.diagnostics,
                  )
                  break
                default:
                  pushRejection(
                    'manager-failure',
                    'diagnostic.write.managerFailure',
                    'the policy manager failed while reading group "' + normalized.group + '"',
                    { operation: normalized.operation },
                    'failure',
                    resolution.diagnostics,
                  )
              }
              break
            }
          }
        }
      }
    }
  }

  let target: GroupSelectionTargetResult = {
    deleteRecord: false,
    unchanged: false,
    rejections: [],
  }
  if (setupRejections.length === 0 && resolution !== undefined && resolution.status === 'resolved') {
    target = planGroupSelectionTarget({
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
      resolution,
    })
  }
  const rejections: readonly WriteRejection[] = [...setupRejections, ...target.rejections]
  const base = groupSelectionBaseOf({
    cwd: scope.requestedCwd,
    projectRoot: scope.projectRoot,
    resourceScope,
    group: normalized.group,
    targetLayer: normalized.layer,
    layers: layers.map((entry) => ({
      name: entry.name,
      ...(entry.source === undefined ? {} : { source: entry.source }),
      ...(entry.path === undefined ? {} : { path: entry.path }),
      writable: entry.writable,
    })),
    effectiveMembers,
    ...(resolution === undefined ? {} : { resolution }),
    ownershipState,
    ...(ownership?.diagnostics === undefined ? {} : { ownershipDiagnostics: ownership.diagnostics }),
    ...(setupDiagnostics.length === 0 ? {} : { setupDiagnostics }),
  }, digest)
  const managerId = manager?.id ?? ownership?.managerId
  const plan: GroupSelectionPlan = {
    group: normalized.group,
    layer: normalized.layer,
    operation: normalized.operation,
    ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
    effectiveMembers,
    ...(target.selection === undefined ? {} : { selection: target.selection }),
    rejections,
    base,
    unchanged: rejections.length === 0 && target.unchanged,
    ...(managerId === undefined ? {} : { managerId }),
  }
  return {
    normalized,
    scope,
    resourceScope,
    context,
    ...(management === undefined ? {} : { management }),
    ...(manager === undefined ? {} : { manager }),
    ...(ownership === undefined ? {} : { ownership }),
    layers,
    ...(layer === undefined ? {} : { layer }),
    ...(resolution === undefined ? {} : { resolution }),
    target,
    localManager: manager?.id === GENERIC_MANAGER_ID,
    plan,
  }
}

/** Rejection when the policy-manager registry is unavailable while applying. */
export function groupSelectionUnavailableRejection(normalized: NormalizedGroupSelectionRequest): WriteRejection {
  return {
    code: 'unlinked',
    message: 'the policy manager registry is unavailable',
    messageKey: 'diagnostic.write.unlinked',
    editIndex: 0,
    groupKey: normalized.group,
    layer: normalized.layer,
    operation: normalized.operation,
    outcome: 'unlinked',
  }
}

/** Rejection for the defensive no-target-selection branch in apply. */
export function groupSelectionInvalidSelectionRejection(normalized: NormalizedGroupSelectionRequest): WriteRejection {
  return {
    code: 'invalid-selection',
    message: 'the group selection plan has no canonical target selection',
    messageKey: 'diagnostic.write.invalidSelection',
    editIndex: 0,
    groupKey: normalized.group,
    layer: normalized.layer,
    operation: normalized.operation,
  }
}

/** Report for an unchanged group-selection plan that never invokes the manager. */
export function groupSelectionPlanUnchangedReportOf(built: GroupSelectionWriteContext): GroupSelectionWriteReport {
  const managerId = built.manager?.id ?? built.ownership?.managerId
  return groupSelectionReportOf({
    localManager: built.localManager,
    group: built.normalized.group,
    layer: built.normalized.layer,
    operation: built.normalized.operation,
    outcome: 'ok',
    ...(managerId === undefined ? {} : { managerId }),
    changed: false,
    writeState: 'unchanged',
    ...(built.layer?.path === undefined ? {} : { path: built.layer.path }),
    diagnostics: [],
    ...(built.resolution === undefined ? {} : { selection: built.resolution }),
    effectiveMembers: built.plan.effectiveMembers,
    unchanged: true,
  })
}

/** Input of the domain interpretation of one policy-manager write result. */
export interface GroupSelectionManagerResultInput {
  readonly result: PolicyManagerResult<GroupSelectionWriteResult>
  readonly normalized: NormalizedGroupSelectionRequest
  readonly localManager: boolean
  readonly managerId?: string | undefined
  readonly resourceScope: 'project' | 'user'
  readonly effectiveMembers: readonly string[]
  readonly hasTargetSelection: boolean
  readonly resolution?: GroupSelectionResolution | undefined
}

/** Either an already-final dataized report, or the changed facts needed for post-write read. */
export type GroupSelectionManagerInterpretation =
  | { readonly kind: 'report'; readonly report: GroupSelectionWriteReport }
  | { readonly kind: 'changed'; readonly path?: string | undefined; readonly diagnostics: readonly ManagementDiagnostic[] }

/**
 * Interpret one manager write result: malformed ok values become unknown-result
 * diagnostics, non-ok outcomes build the report from the manager answer, and a
 * real change returns the facts the core uses for the authoritative post-write
 * read / report. Never throws.
 */
export function interpretGroupSelectionManagerResult(input: GroupSelectionManagerResultInput): GroupSelectionManagerInterpretation {
  const { result, normalized, localManager, managerId, resourceScope, effectiveMembers, hasTargetSelection, resolution } = input
  let outcome = result.outcome
  const diagnostics = [...(result.diagnostics ?? [])]
  let value: GroupSelectionWriteResult | undefined = result.value
  if (outcome === 'ok' && (typeof value !== 'object' || value === null || typeof value.changed !== 'boolean')) {
    outcome = 'unknown'
    value = undefined
    diagnostics.push({
      code: 'unknown-result',
      resource: { kind: 'model-prompt-group-selection', key: normalized.group, scope: resourceScope },
      ...(managerId === undefined ? {} : { managerId }),
      operation: normalized.operation === 'unlink' ? 'unlink' : normalized.operation === 'deleteGroupState' ? 'delete' : 'apply',
    })
  }
  if (outcome !== 'ok' || value === undefined) {
    const writeState = outcome === 'failure' || outcome === 'unknown' ? 'unknown' : 'not-written'
    const failurePath = value !== undefined && typeof value === 'object' && value !== null && typeof value.path === 'string'
      ? value.path
      : undefined
    const report = groupSelectionReportOf({
      localManager,
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      outcome,
      ...(managerId === undefined ? {} : { managerId }),
      changed: false,
      writeState,
      ...(failurePath === undefined ? {} : { path: failurePath }),
      diagnostics,
    })
    return { kind: 'report', report }
  }
  if (value.changed !== true) {
    const path = value.path
    const report = groupSelectionReportOf({
      localManager,
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      outcome: 'ok',
      ...(managerId === undefined ? {} : { managerId }),
      changed: false,
      writeState: 'unchanged',
      ...(path === undefined ? {} : { path }),
      diagnostics,
      ...(hasTargetSelection && resolution !== undefined ? { selection: resolution } : {}),
      effectiveMembers,
      unchanged: true,
    })
    return { kind: 'report', report }
  }
  return {
    kind: 'changed',
    ...(value.path === undefined ? {} : { path: value.path }),
    diagnostics,
  }
}

/** Validate the one authoritative post-write resolution (throws on contract violation). */
export function requireAuthoritativeGroupSelectionResolution(resolution: GroupSelectionResolution): void {
  if (resolution.status !== 'resolved') {
    throw new Error('authoritative read returned status "' + resolution.status + '"')
  }
  if (resolution.diagnostics.some((diagnostic) => diagnostic.code === 'unavailable-layer')) {
    throw new Error('authoritative read reported an unavailable layer')
  }
}

/** Build the changed report after the core's authoritative post-write read. */
export function groupSelectionWrittenReportOf(input: {
  readonly built: GroupSelectionWriteContext
  readonly resolution: GroupSelectionResolution
  readonly effectiveMembers: readonly string[]
  readonly managerId?: string | undefined
  readonly path?: string | undefined
  readonly diagnostics: readonly ManagementDiagnostic[]
}): GroupSelectionWriteReport {
  const { built, resolution, effectiveMembers, managerId, path, diagnostics } = input
  return groupSelectionReportOf({
    localManager: built.localManager,
    group: built.normalized.group,
    layer: built.normalized.layer,
    operation: built.normalized.operation,
    outcome: 'ok',
    ...(managerId === undefined ? {} : { managerId }),
    changed: true,
    writeState: 'written',
    ...(path === undefined ? {} : { path }),
    diagnostics,
    selection: resolution,
    effectiveMembers,
  })
}
