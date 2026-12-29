/**
 * Group-availability write-face planning helpers (#240 / #266).
 *
 * Pure normalization and target calculation over the merged effective registry
 * snapshot. One group key addresses every effective member (`modelGroupOf`
 * equals the key); the input is only `group + action`, never a member list.
 * `open` targets only the declared-false triggers and is strict about read-only
 * triggers; `close` writes every writable member declaring `available: true`
 * and reports read-only members as top-level `skipped`, while a group already
 * unavailable is an idempotent zero-write success. Only existing `setAvailable`
 * edits are generated; group selection state, management ownership and policy
 * managers are never consulted.
 */
import { groupKeyProblem, modelGroupOf, modelLandingOf } from '../../catalog/index.ts'
import { InvalidWriteRequestError } from '../client-contract/client-errors.ts'
import { compareCodepoint, modelGroupStateOf } from './read.ts'
import { modelDeclarationRowsOf } from './group-facts.ts'

import type { AliasRegistryLayerSnapshot, ModelDefinition } from '../../contract/index.ts'
import type { ModelLandingReadOnlyReason } from '../../catalog/index.ts'
import type { RegistryEdit, WriteRejection, WriteRejectionCode, WriteResult } from '../write-kernel/index.ts'
import type {
  GroupAvailabilityAction,
} from './group-operation.ts'
import type {
  GroupAvailabilitySkipped,
  GroupAvailabilityWriteReport,
} from './group-write-contract.ts'

/** Envelope-normalized group-availability request. */
export interface NormalizedGroupAvailabilityRequest {
  readonly group: string
  readonly action: GroupAvailabilityAction
}

/** Validate the request envelope strictly enough for both wire faces. */
export function normalizeGroupAvailabilityRequest(request: unknown): NormalizedGroupAvailabilityRequest {
  if (typeof request !== 'object' || request === null || Array.isArray(request)) {
    throw new InvalidWriteRequestError('group availability request must be an object')
  }
  const record = request as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!['cwd', 'group', 'action'].includes(key)) {
      throw new InvalidWriteRequestError(`unexpected group availability field "${key}"`)
    }
  }
  const rawGroup = record['group']
  if (typeof rawGroup !== 'string') throw new InvalidWriteRequestError('group availability "group" must be a string')
  const rawAction = record['action']
  if (rawAction !== 'open' && rawAction !== 'close') {
    throw new InvalidWriteRequestError('group availability "action" must be "open" or "close"')
  }
  const rawCwd = record['cwd']
  if (rawCwd !== undefined && rawCwd !== null && typeof rawCwd !== 'string') {
    throw new InvalidWriteRequestError('group availability "cwd" must be a string or null')
  }
  return { group: rawGroup, action: rawAction }
}

/** One effective member of the addressed group, with its declaration and landing facts. */
export interface GroupAvailabilityMemberFact {
  readonly name: string
  readonly declaredAvailable?: boolean | undefined
  readonly available: boolean
  readonly writable: boolean
  readonly readOnlyReason?: ModelLandingReadOnlyReason | undefined
  readonly declaredSource?: string | undefined
  readonly declaredPath?: string | undefined
}

/** Effective members E of one group from the merged snapshot, with winner declarations sorted by name. */
export function groupAvailabilityMembersOf(
  group: string,
  models: readonly ModelDefinition[],
  registryLayers: readonly AliasRegistryLayerSnapshot[],
): readonly GroupAvailabilityMemberFact[] {
  const modelRefsByName = modelDeclarationRowsOf(registryLayers)
  const members: GroupAvailabilityMemberFact[] = []
  for (const model of models) {
    if (modelGroupOf(model) !== group) continue
    const winner = modelRefsByName.get(model.modelName)?.[0]
    const state = modelGroupStateOf(model, winner?.declaration)
    const landing = modelLandingOf(model)
    members.push({
      name: model.modelName,
      ...(state.declaredAvailable === undefined ? {} : { declaredAvailable: state.declaredAvailable }),
      available: model.available,
      writable: landing.kind === 'writable',
      ...(landing.kind === 'read-only' ? { readOnlyReason: landing.reason } : {}),
      ...(winner === undefined ? {} : { declaredSource: winner.source }),
      ...(winner?.path === undefined ? {} : { declaredPath: winner.path }),
    })
  }
  return members.sort((left, right) => compareCodepoint(left.name, right.name))
}

/** Pure target calculation outcome; rejections are data, never throws. */
export interface GroupAvailabilityTargetPlan {
  /** Existing `setAvailable` edits expanded from the group (never a new edit kind). */
  readonly edits: readonly RegistryEdit[]
  readonly rejections: readonly WriteRejection[]
  readonly skipped: readonly GroupAvailabilitySkipped[]
  /** True only when the target state already holds with zero edits (idempotent success). */
  readonly unchanged: boolean
}

export interface GroupAvailabilityPlanInput {
  readonly group: string
  readonly action: GroupAvailabilityAction
  readonly members: readonly GroupAvailabilityMemberFact[]
}

/** Compute one group-availability expansion's edits, skipped members and plan rejections. */
export function planGroupAvailability(input: GroupAvailabilityPlanInput): GroupAvailabilityTargetPlan {
  const { group, action, members } = input
  const rejectionOf = (
    code: WriteRejectionCode,
    messageKey: WriteRejection['messageKey'],
    message: string,
    params: Readonly<Record<string, string>> = {},
    extra: Partial<Pick<WriteRejection, 'file' | 'member' | 'reason'>> = {},
  ): WriteRejection => ({
    code,
    message,
    messageKey,
    editIndex: 0,
    params: { group, action, ...params },
    groupKey: group,
    action,
    ...extra,
  })
  const readOnlyRejectionOf = (member: GroupAvailabilityMemberFact): WriteRejection => {
    const reason = member.readOnlyReason ?? 'missing-path'
    return rejectionOf(
      'read-only',
      'diagnostic.write.readOnly.notUserEditable',
      `member "${member.name}" in model group "${group}" is read-only (${reason})`,
      { source: member.declaredSource ?? '', member: member.name, reason },
      { member: member.name, reason, ...(member.declaredPath === undefined ? {} : { file: member.declaredPath }) },
    )
  }
  const keyProblem = groupKeyProblem(group)
  if (keyProblem !== undefined) {
    return {
      edits: [],
      skipped: [],
      unchanged: false,
      rejections: [rejectionOf(
        'invalid-group-key',
        'diagnostic.write.invalidGroupKey',
        `invalid group key "${group}": ${keyProblem}`,
        { reason: keyProblem },
      )],
    }
  }
  if (members.length === 0) {
    return {
      edits: [],
      skipped: [],
      unchanged: false,
      rejections: [rejectionOf(
        'not-found',
        'diagnostic.write.notFound.entryMissing',
        `model group "${group}" has no effective members`,
        { name: group },
      )],
    }
  }
  if (action === 'open') {
    const triggers = members.filter((member) => member.declaredAvailable === false)
    if (triggers.length === 0) return { edits: [], skipped: [], unchanged: true, rejections: [] }
    const locked = triggers.filter((member) => !member.writable)
    if (locked.length > 0) {
      return { edits: [], skipped: [], unchanged: false, rejections: locked.map(readOnlyRejectionOf) }
    }
    return {
      edits: triggers.map((member) => ({ kind: 'setAvailable' as const, modelName: member.name, available: true })),
      skipped: [],
      unchanged: false,
      rejections: [],
    }
  }
  const writable = members.filter((member) => member.declaredAvailable === true && member.writable)
  const readOnly = members.filter((member) => member.declaredAvailable === true && !member.writable)
  const skipped: GroupAvailabilitySkipped[] = readOnly.map((member) => ({
    name: member.name,
    reason: member.readOnlyReason ?? 'missing-path',
  }))
  if (writable.length === 0) {
    if (!members.every((member) => member.available)) {
      return { edits: [], skipped, unchanged: true, rejections: [] }
    }
    return {
      edits: [],
      skipped: [],
      unchanged: false,
      rejections: readOnly.length > 0
        ? readOnly.map(readOnlyRejectionOf)
        : [rejectionOf(
            'read-only',
            'diagnostic.write.readOnly.notUserEditable',
            `model group "${group}" has no writable members to close`,
          )],
    }
  }
  return {
    edits: writable.map((member) => ({ kind: 'setAvailable' as const, modelName: member.name, available: false })),
    skipped,
    unchanged: false,
    rejections: [],
  }
}

/** Idempotent zero-write success report when one availability action targets no edit. */
export function groupAvailabilityUnchangedReportOf(input: {
  readonly group: string
  readonly action: GroupAvailabilityAction
  readonly skipped: readonly GroupAvailabilitySkipped[]
}): GroupAvailabilityWriteReport {
  return {
    group: input.group,
    action: input.action,
    results: [],
    digests: [],
    skipped: input.skipped,
    unchanged: true,
  }
}

/** Build the availability report from committed rows; zero-write all-unchanged rows stay unchanged. */
export function groupAvailabilityReportOf(input: {
  readonly group: string
  readonly action: GroupAvailabilityAction
  readonly results: readonly WriteResult[]
  readonly skipped: readonly GroupAvailabilitySkipped[]
}): GroupAvailabilityWriteReport {
  const zeroWrite = input.results.length > 0 && input.results.every((row) => row.ok && row.unchanged === true)
  return {
    group: input.group,
    action: input.action,
    results: input.results,
    digests: [],
    skipped: input.skipped,
    ...(zeroWrite ? { unchanged: true as const } : {}),
  }
}
