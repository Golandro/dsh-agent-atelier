/**
 * Pure group selection core (#262; decisions #231 / #233 / #235).
 *
 * One logical record (`selection: { mode, active }`) and one resolution over
 * effective members E: missing records take the manager-declared default without
 * pretending to be explicit, explicit records are normalized (`custom []` ->
 * `none`), stale active names and orphan records are reported as diagnostics,
 * corrupt / unlinked / host states never fall back to the default or the generic
 * manager, and the internal ALL IN switch forces effective without inventing a
 * persisted mode. No I/O, no clock, no caching.
 */
import type {
  GroupSelectionDefaultMode,
  GroupSelectionRecord,
  GroupSelectionResolution,
  GroupSelectionState,
  ManagementDiagnostic,
} from '../contract/index.ts'

/** Maximum accepted group-key length; any non-empty string otherwise round-trips. */
export const MAX_GROUP_KEY_LENGTH = 4096

/** Why a group key is invalid, when it is. Arbitrary non-empty strings are legal (including quotes/newlines). */
export function groupKeyProblem(group: string): 'empty' | 'tooLong' | 'containsNul' | undefined {
  if (group.length === 0) return 'empty'
  if (group.length > MAX_GROUP_KEY_LENGTH) return 'tooLong'
  if (group.includes('\0')) return 'containsNul'
  return undefined
}

/** Input of {@link resolveGroupSelection}; already-shaped facts from one read. */
export interface GroupSelectionResolutionInput {
  readonly groupKey: string
  readonly effectiveMembers: readonly string[]
  readonly state: GroupSelectionState
  readonly defaultMode: GroupSelectionDefaultMode
  readonly managerId?: string | undefined
  readonly allIn?: boolean | undefined
}

/** Outcome of applying one unlink to a resolved selection (pure; used by managers). */
export type UnlinkSelectionOutcome =
  | { readonly kind: 'updated'; readonly selection: GroupSelectionRecord }
  | { readonly kind: 'unchanged'; readonly selection: GroupSelectionRecord }
  | { readonly kind: 'not-found' }

/** Deduplicate strings preserving first-seen order. */
function uniqueStrings(values: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    if (seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

/**
 * Normalize one logical record: non-custom modes carry no meaningful active list,
 * duplicate active names collapse preserving order, and an empty custom list
 * normalizes to `none`. A custom list covering every current member (or holding
 * only stale names) stays `custom`.
 */
export function normalizeSelectionRecord(record: GroupSelectionRecord): GroupSelectionRecord {
  if (record.mode !== 'custom') return { mode: record.mode, active: [] }
  const active = uniqueStrings(record.active)
  if (active.length === 0) return { mode: 'none', active: [] }
  return { mode: 'custom', active }
}

/** Whether a state's diagnostics already name a code. */
function hasDiagnostic(diagnostics: readonly ManagementDiagnostic[], code: ManagementDiagnostic['code']): boolean {
  return diagnostics.some((diagnostic) => diagnostic.code === code)
}

/** Resolve one group's selection facts from already-shaped state and effective members. */
export function resolveGroupSelection(input: GroupSelectionResolutionInput): GroupSelectionResolution {
  const effectiveMembers = [...input.effectiveMembers]
  const memberSet = new Set(effectiveMembers)
  const allIn = input.allIn === true
  const base = {
    groupKey: input.groupKey,
    effectiveMembers,
    allIn,
    ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
  }

  switch (input.state.kind) {
    case 'missing': {
      const diagnostics = [...(input.state.diagnostics ?? [])]
      if (effectiveMembers.length === 0 && !hasDiagnostic(diagnostics, 'empty-group')) {
        diagnostics.push({ code: 'empty-group', groupKey: input.groupKey })
      }
      const activeMembers = allIn || input.defaultMode === 'all' ? effectiveMembers : []
      return {
        ...base,
        status: 'resolved',
        configured: false,
        mode: input.defaultMode,
        active: [],
        activeMembers,
        staleActive: [],
        orphan: false,
        diagnostics,
      }
    }
    case 'explicit': {
      const record = normalizeSelectionRecord(input.state.record)
      const active = record.mode === 'custom' ? [...record.active] : []
      const activeSet = new Set(active)
      const staleActive = active.filter((name) => !memberSet.has(name))
      const orphan = effectiveMembers.length === 0
      const diagnostics = [...(input.state.diagnostics ?? [])]
      if (orphan) {
        diagnostics.push({ code: 'orphan-group-record', groupKey: input.groupKey })
        if (!hasDiagnostic(diagnostics, 'empty-group')) diagnostics.push({ code: 'empty-group', groupKey: input.groupKey })
      }
      for (const entry of staleActive) diagnostics.push({ code: 'stale-active-entry', groupKey: input.groupKey, entry })
      let activeMembers: readonly string[]
      if (record.mode === 'all') activeMembers = effectiveMembers
      else if (record.mode === 'none') activeMembers = []
      else activeMembers = effectiveMembers.filter((name) => activeSet.has(name))
      if (allIn) activeMembers = effectiveMembers
      return {
        ...base,
        status: 'resolved',
        configured: true,
        mode: record.mode,
        active,
        activeMembers,
        staleActive,
        orphan,
        source: input.state.source,
        diagnostics,
      }
    }
    case 'corrupt': {
      const diagnostics = [...(input.state.diagnostics ?? [])]
      if (!hasDiagnostic(diagnostics, 'corrupt-group-state')) {
        diagnostics.push({ code: 'corrupt-group-state', groupKey: input.groupKey })
      }
      return {
        ...base,
        status: 'corrupt',
        configured: false,
        active: [],
        activeMembers: allIn ? effectiveMembers : [],
        staleActive: [],
        orphan: false,
        ...(input.state.source === undefined ? {} : { source: input.state.source }),
        diagnostics,
      }
    }
    case 'unlinked': {
      const record = input.state.record === undefined ? undefined : normalizeSelectionRecord(input.state.record)
      const active = record?.mode === 'custom' ? [...record.active] : []
      const diagnostics = [...(input.state.diagnostics ?? [])]
      if (!hasDiagnostic(diagnostics, 'unlinked-owner')) {
        diagnostics.push({
          code: 'unlinked-owner',
          groupKey: input.groupKey,
          unlinkedCause: input.state.unlinkedCause,
          ...(input.state.owner === undefined ? {} : { managerId: input.state.owner.id }),
        })
      }
      return {
        ...base,
        status: 'unlinked',
        configured: record !== undefined,
        ...(record === undefined ? {} : { mode: record.mode }),
        active,
        activeMembers: allIn ? effectiveMembers : [],
        staleActive: [],
        orphan: false,
        ...(input.state.source === undefined ? {} : { source: input.state.source }),
        ...(input.state.owner === undefined ? {} : { managerId: input.state.owner.id }),
        unlinkedCause: input.state.unlinkedCause,
        diagnostics,
      }
    }
    case 'host': {
      const diagnostics = [...(input.state.diagnostics ?? [])]
      if (!hasDiagnostic(diagnostics, 'host-resource')) {
        diagnostics.push({ code: 'host-resource', groupKey: input.groupKey })
      }
      return {
        ...base,
        status: 'host',
        configured: false,
        active: [],
        activeMembers: [],
        staleActive: [],
        orphan: false,
        diagnostics,
      }
    }
  }
}

/**
 * Apply one unlink to a resolved selection (decision #233): remove the target's
 * explicit selection only; `all` turns into `custom (E \ {target})` or `none`,
 * `none` is unchanged for an E member, `custom` drops the active name and
 * becomes `none` only when no explicit name remains (stale names count as
 * explicit). A target neither in E nor explicitly listed is `not-found`.
 */
export function unlinkSelectionEntry(
  resolution: GroupSelectionResolution,
  entry: string,
): UnlinkSelectionOutcome {
  if (resolution.status !== 'resolved') return { kind: 'not-found' }
  return unlinkFromResolved(resolution, entry)
}

function unlinkFromResolved(resolution: GroupSelectionResolution, entry: string): UnlinkSelectionOutcome {
  const mode = resolution.mode ?? 'all'
  const effectiveMembers = resolution.effectiveMembers
  const inEffective = effectiveMembers.includes(entry)
  const active = mode === 'custom' ? resolution.active : []
  const inActive = active.includes(entry)
  if (!inEffective && !inActive) return { kind: 'not-found' }
  if (mode === 'none') return { kind: 'unchanged', selection: { mode: 'none', active: [] } }
  if (mode === 'all') {
    const remaining = effectiveMembers.filter((name) => name !== entry)
    return {
      kind: 'updated',
      selection: remaining.length === 0
        ? { mode: 'none', active: [] }
        : { mode: 'custom', active: remaining },
    }
  }
  if (!inActive) {
    return { kind: 'unchanged', selection: normalizeSelectionRecord({ mode: 'custom', active }) }
  }
  const remainingActive = active.filter((name) => name !== entry)
  if (remainingActive.length === 0) return { kind: 'updated', selection: { mode: 'none', active: [] } }
  return { kind: 'updated', selection: { mode: 'custom', active: remainingActive } }
}
