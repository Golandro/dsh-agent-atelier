import { describe, expect, it } from 'vitest'

import {
  groupAvailabilityReportShapeProblem,
  groupSelectionAcceptedFrameOf,
  groupSelectionCommittedFrameOf,
  groupSelectionErrorResultOf,
  groupSelectionMetaOf,
  groupSelectionReportShapeProblem,
  groupSelectionStateFrameOf,
  isGroupAvailabilityReport,
  isGroupSelectionReport,
  isValidGroupSelectionReport,
} from '../src/control/client-contract/group-selection-client.ts'
import { GROUP_SELECTION_STREAM_FRAME_ORDER } from '../src/control/client-contract/group-selection-frames.ts'

import type {
  GroupAvailabilityWriteReport,
  GroupSelectionStreamFrame,
  GroupSelectionWriteReport,
} from '../src/control/index.ts'

function reportOf(overrides: Partial<GroupSelectionWriteReport> = {}): GroupSelectionWriteReport {
  return {
    group: 'g',
    layer: 'project-dsh',
    operation: 'selectAll',
    outcome: 'ok',
    changed: true,
    writeState: 'written',
    results: [],
    digests: [],
    diagnostics: [],
    ...overrides,
  }
}

describe('groupSelectionMetaOf (#305)', () => {
  it('extracts group / layer / operation and the unlink entry from string and object operations', () => {
    expect(groupSelectionMetaOf({ group: 'g', layer: 'l', operation: 'unlink', entry: 'alpha' })).toEqual({
      group: 'g',
      layer: 'l',
      operation: 'unlink',
      entry: 'alpha',
    })
    expect(groupSelectionMetaOf({ group: 'g', layer: 'l', operation: { kind: 'clear' } })).toEqual({
      group: 'g',
      layer: 'l',
      operation: 'clear',
    })
    expect(groupSelectionMetaOf({ group: 'g', layer: 'l', operation: { kind: 'unlink', entry: 'inner' }, entry: 'outer' })).toEqual({
      group: 'g',
      layer: 'l',
      operation: 'unlink',
      entry: 'inner',
    })
    expect(groupSelectionMetaOf({ group: 'g', layer: 'l', operation: { kind: 'unlink' }, entry: 'outer' })).toEqual({
      group: 'g',
      layer: 'l',
      operation: 'unlink',
      entry: 'outer',
    })
    expect('entry' in groupSelectionMetaOf({ group: 'g', layer: 'l', operation: 'clear' })).toBe(false)
  })
})

describe('groupSelectionErrorResultOf (#305)', () => {
  it('maps stale-plan, edit-rejected, embedded report and generic errors', () => {
    expect(groupSelectionErrorResultOf({ code: 'stale-plan', message: 'stale' })).toEqual({
      result: { kind: 'stale-plan' },
    })
    const rejected = groupSelectionErrorResultOf({
      code: 'edit-rejected',
      message: 'rejected',
      rejections: [{ code: 'not-found', message: 'missing', editIndex: 0 }],
    })
    expect(rejected.result.kind).toBe('plan-rejected')
    if (rejected.result.kind === 'plan-rejected') expect(rejected.result.rejections).toHaveLength(1)
    expect(groupSelectionErrorResultOf({ code: 'edit-rejected', message: 'rejected' })).toEqual({
      result: { kind: 'plan-rejected', rejections: [] },
    })

    const report = reportOf()
    expect(groupSelectionErrorResultOf({ code: 'conflict', message: 'failed', report })).toEqual({
      result: { kind: 'report', report },
      report,
    })
    expect(groupSelectionErrorResultOf({ code: 'edit-rejected', message: 'rejected', report })).toEqual({
      result: { kind: 'plan-rejected', rejections: [] },
      report,
    })
    expect(groupSelectionErrorResultOf({ code: 'conflict', message: 'failed', report: { results: [], digests: [] } })).toEqual({
      result: { kind: 'error', code: 'conflict', message: 'failed' },
    })
  })
})

describe('group selection frame helpers (#305)', () => {
  const meta = { group: 'g', layer: 'project-dsh', operation: 'selectAll' as const }

  it('assembles accepted and committed frames from normalized metadata and a report', () => {
    expect(groupSelectionAcceptedFrameOf({ cwd: '/p', meta, base: 'wbase:v1:x' })).toEqual({
      kind: 'accepted',
      cwd: '/p',
      ...meta,
      base: 'wbase:v1:x',
    })
    const report = reportOf()
    expect(groupSelectionCommittedFrameOf({ cwd: null, meta, report })).toEqual({
      kind: 'committed',
      cwd: null,
      ...meta,
      report,
    })
  })

  it('shares the accepted → committed → state frame order with the transport frames (#309)', () => {
    const report = reportOf()
    const frames: GroupSelectionStreamFrame[] = [
      groupSelectionAcceptedFrameOf({ cwd: '/p', meta }),
      groupSelectionCommittedFrameOf({ cwd: '/p', meta, report }),
      groupSelectionStateFrameOf({ cwd: '/p', meta, result: { kind: 'report', report } }),
    ]
    expect(GROUP_SELECTION_STREAM_FRAME_ORDER).toEqual(['accepted', 'committed', 'state'])
    expect(frames.map((frame) => frame.kind)).toEqual([...GROUP_SELECTION_STREAM_FRAME_ORDER])
  })

  it('projects report facts, selection, unchanged and derived failure onto a state frame', () => {
    const report = reportOf({ selection: { mode: 'none', active: [] }, unchanged: true })
    const frame = groupSelectionStateFrameOf({ cwd: '/p', meta, result: { kind: 'report', report } })
    expect(frame).toEqual({
      kind: 'state',
      cwd: '/p',
      ...meta,
      result: { kind: 'report', report },
      report,
      selection: { mode: 'none', active: [] },
      unchanged: true,
    })

    const failed = reportOf({ outcome: 'not-found', message: 'missing group' })
    const failedFrame = groupSelectionStateFrameOf({ cwd: null, meta, result: { kind: 'report', report: failed } })
    expect(failedFrame).toEqual({
      kind: 'state',
      cwd: null,
      ...meta,
      result: { kind: 'report', report: failed },
      report: failed,
      error: { code: 'not-found', message: 'missing group' },
    })
  })

  it('keeps explicit report / error overrides and error results', () => {
    const report = reportOf({ selection: { mode: 'all', active: ['a'] } })
    const frame = groupSelectionStateFrameOf({
      cwd: null,
      meta,
      result: { kind: 'error', code: 'internal', message: 'boom' },
      report,
      error: { code: 'stale-plan', message: 'explicit' },
    })
    expect(frame.error).toEqual({ code: 'stale-plan', message: 'explicit' })
    expect(frame.report).toBe(report)
    expect(frame.selection).toEqual({ mode: 'all', active: ['a'] })

    const rejected = groupSelectionStateFrameOf({
      cwd: null,
      meta,
      result: { kind: 'plan-rejected', rejections: [{ code: 'unknown-group', message: 'missing', editIndex: 0 }] },
    })
    expect(rejected.error).toEqual({ code: 'edit-rejected', message: 'missing' })
    expect('report' in rejected).toBe(false)
  })
})

describe('group report shape predicates (#305)', () => {
  const valid = reportOf()

  it('validates the full group-selection report shape and reports the first problem', () => {
    expect(groupSelectionReportShapeProblem(valid)).toBeUndefined()
    expect(isValidGroupSelectionReport(valid)).toBe(true)
    expect(groupSelectionReportShapeProblem(null)).toBe('not-object')
    expect(groupSelectionReportShapeProblem({ ...valid, group: 1 })).toBe('missing-meta')
    expect(groupSelectionReportShapeProblem({ ...valid, outcome: 1 })).toBe('missing-outcome')
    expect(groupSelectionReportShapeProblem({ ...valid, writeState: 1 })).toBe('missing-write-state')
    expect(groupSelectionReportShapeProblem({ ...valid, changed: 'yes' })).toBe('missing-changed')
    expect(groupSelectionReportShapeProblem({ ...valid, digests: undefined })).toBe('missing-results-digests')
    expect(groupSelectionReportShapeProblem({ ...valid, diagnostics: undefined })).toBe('missing-diagnostics')
    expect(isValidGroupSelectionReport({ ...valid, diagnostics: undefined } as unknown as GroupSelectionWriteReport)).toBe(false)
  })

  it('keeps the loose embedded-report predicate narrower than the full shape check', () => {
    expect(isGroupSelectionReport({ group: 'g', outcome: 'ok', results: [] })).toBe(true)
    expect(isGroupSelectionReport({ group: 'g', outcome: 'ok' })).toBe(false)
    expect(isGroupSelectionReport(null)).toBe(false)
  })

  it('validates the group-availability report shape with indexed skipped rows', () => {
    const validAvailability = { group: 'g', action: 'open', results: [], digests: [], skipped: [] }
    expect(groupAvailabilityReportShapeProblem(validAvailability)).toBeUndefined()
    expect(isGroupAvailabilityReport(validAvailability)).toBe(true)
    expect(groupAvailabilityReportShapeProblem(null)).toEqual({ kind: 'not-object' })
    expect(groupAvailabilityReportShapeProblem({ ...validAvailability, group: 1 })).toEqual({ kind: 'missing-group' })
    expect(groupAvailabilityReportShapeProblem({ ...validAvailability, action: 'x' })).toEqual({ kind: 'invalid-action' })
    expect(groupAvailabilityReportShapeProblem({ ...validAvailability, results: undefined })).toEqual({ kind: 'missing-results' })
    expect(groupAvailabilityReportShapeProblem({ ...validAvailability, digests: undefined })).toEqual({ kind: 'missing-digests' })
    expect(groupAvailabilityReportShapeProblem({ ...validAvailability, skipped: undefined })).toEqual({ kind: 'missing-skipped' })
    expect(groupAvailabilityReportShapeProblem({
      ...validAvailability,
      skipped: [{ name: 'a', reason: 'built-in' }, { name: 'b', reason: 'nope' }],
    })).toEqual({ kind: 'invalid-skipped', index: 1 })
    expect(groupAvailabilityReportShapeProblem({ ...validAvailability, unchanged: false })).toEqual({ kind: 'invalid-unchanged' })
    expect(isGroupAvailabilityReport({ ...validAvailability, unchanged: true })).toBe(true)
    expect(isGroupAvailabilityReport({ ...validAvailability, skipped: [{ name: 'a', reason: 'nope' }] } as unknown as GroupAvailabilityWriteReport)).toBe(false)
  })
})
