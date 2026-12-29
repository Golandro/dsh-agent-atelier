import { describe, expect, it } from 'vitest'

import { normalizeSelectionRecord, resolveGroupSelection, unlinkSelectionEntry } from '../src/control/model-group/read.ts'
import type { GroupSelectionResolution, GroupSelectionState } from '../src/contract/index.ts'

const MEMBERS = ['alpha', 'beta', 'dsh-default', 'synthetic', 'read-only'] as const

function resolution(state: GroupSelectionState, members: readonly string[] = MEMBERS, options: { defaultMode?: 'all' | 'none'; allIn?: boolean; managerId?: string } = {}): GroupSelectionResolution {
  return resolveGroupSelection({
    groupKey: 'team:core',
    effectiveMembers: members,
    state,
    defaultMode: options.defaultMode ?? 'all',
    ...(options.managerId === undefined ? {} : { managerId: options.managerId }),
    ...(options.allIn === undefined ? {} : { allIn: options.allIn }),
  })
}

describe('normalizeSelectionRecord', () => {
  it('drops active on non-custom modes and keeps custom even when it covers every member', () => {
    expect(normalizeSelectionRecord({ mode: 'all', active: ['alpha'] })).toEqual({ mode: 'all', active: [] })
    expect(normalizeSelectionRecord({ mode: 'none', active: ['alpha'] })).toEqual({ mode: 'none', active: [] })
    expect(normalizeSelectionRecord({ mode: 'custom', active: ['alpha', 'beta', 'alpha'] })).toEqual({ mode: 'custom', active: ['alpha', 'beta'] })
  })

  it('normalizes an empty custom list to none', () => {
    expect(normalizeSelectionRecord({ mode: 'custom', active: [] })).toEqual({ mode: 'none', active: [] })
  })

  it('keeps a custom list holding only stale names', () => {
    expect(normalizeSelectionRecord({ mode: 'custom', active: ['gone'] })).toEqual({ mode: 'custom', active: ['gone'] })
  })
})

describe('resolveGroupSelection', () => {
  it('resolves a missing record through the manager-declared default and marks configured false', () => {
    const all = resolution({ kind: 'missing' }, MEMBERS, { managerId: 'generic' })
    expect(all).toMatchObject({
      status: 'resolved',
      configured: false,
      mode: 'all',
      active: [],
      activeMembers: [...MEMBERS],
      staleActive: [],
      orphan: false,
      managerId: 'generic',
      allIn: false,
    })
    expect(all.diagnostics).toEqual([])
    const none = resolution({ kind: 'missing' }, MEMBERS, { defaultMode: 'none' })
    expect(none).toMatchObject({ configured: false, mode: 'none', activeMembers: [] })
  })

  it('covers E === 0 for a missing record without inventing members or an orphan record', () => {
    const empty = resolution({ kind: 'missing' }, [])
    expect(empty).toMatchObject({ status: 'resolved', configured: false, mode: 'all', activeMembers: [], orphan: false })
    expect(empty.diagnostics).toContainEqual({ code: 'empty-group', groupKey: 'team:core' })
  })

  it('resolves explicit all / none / custom over every effective member including built-in, synthetic and read-only names', () => {
    const all = resolution({ kind: 'explicit', record: { mode: 'all', active: ['ignored'] }, source: { managerId: 'generic', layer: 'project-dsh' } })
    expect(all).toMatchObject({ configured: true, mode: 'all', active: [], activeMembers: [...MEMBERS], staleActive: [], orphan: false })
    expect(all.source).toEqual({ managerId: 'generic', layer: 'project-dsh' })
    const none = resolution({ kind: 'explicit', record: { mode: 'none', active: ['alpha'] }, source: { managerId: 'generic' } })
    expect(none).toMatchObject({ configured: true, mode: 'none', active: [], activeMembers: [] })
    const custom = resolution({
      kind: 'explicit',
      record: { mode: 'custom', active: ['dsh-default', 'synthetic', 'read-only', 'gone'] },
      source: { managerId: 'generic' },
    })
    expect(custom).toMatchObject({
      configured: true,
      mode: 'custom',
      active: ['dsh-default', 'synthetic', 'read-only', 'gone'],
      activeMembers: ['dsh-default', 'synthetic', 'read-only'],
      staleActive: ['gone'],
      orphan: false,
    })
    expect(custom.diagnostics).toContainEqual({ code: 'stale-active-entry', groupKey: 'team:core', entry: 'gone' })
  })

  it('keeps custom when the explicit list covers all effective members or only stale names', () => {
    const coversAll = resolution({ kind: 'explicit', record: { mode: 'custom', active: ['beta', 'alpha', 'dsh-default', 'synthetic', 'read-only'] }, source: { managerId: 'generic' } })
    expect(coversAll).toMatchObject({ mode: 'custom', activeMembers: MEMBERS })
    expect(coversAll.activeMembers).toEqual(MEMBERS)
    const staleOnly = resolution({ kind: 'explicit', record: { mode: 'custom', active: ['gone-1', 'gone-2'] }, source: { managerId: 'generic' } })
    expect(staleOnly).toMatchObject({ mode: 'custom', activeMembers: [], staleActive: ['gone-1', 'gone-2'] })
  })

  it('normalizes an explicit empty custom record to none', () => {
    const normalized = resolution({ kind: 'explicit', record: { mode: 'custom', active: [] }, source: { managerId: 'generic' } })
    expect(normalized).toMatchObject({ configured: true, mode: 'none', active: [], activeMembers: [] })
  })

  it('marks a record with E === 0 as orphan and inactive while reporting stale explicit names', () => {
    const orphan = resolution({ kind: 'explicit', record: { mode: 'all', active: [] }, source: { managerId: 'generic' } }, [])
    expect(orphan).toMatchObject({ status: 'resolved', mode: 'all', activeMembers: [], orphan: true })
    expect(orphan.diagnostics).toContainEqual({ code: 'orphan-group-record', groupKey: 'team:core' })
    expect(orphan.diagnostics).toContainEqual({ code: 'empty-group', groupKey: 'team:core' })
    const custom = resolution({ kind: 'explicit', record: { mode: 'custom', active: ['gone'] }, source: { managerId: 'generic' } }, [])
    expect(custom).toMatchObject({ orphan: true, activeMembers: [], staleActive: ['gone'] })
    expect(custom.diagnostics).toContainEqual({ code: 'stale-active-entry', groupKey: 'team:core', entry: 'gone' })
  })

  it('never falls back to the default for corrupt state and keeps corrupt diagnostics', () => {
    const corrupt = resolution({ kind: 'corrupt', source: { managerId: 'generic', layer: 'user-dsh' }, diagnostics: [{ code: 'duplicate-group-key', groupKey: 'team:core' }] })
    expect(corrupt).toMatchObject({ status: 'corrupt', configured: false, activeMembers: [], allIn: false })
    expect(corrupt.mode).toBeUndefined()
    expect(corrupt.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['duplicate-group-key', 'corrupt-group-state'])
  })

  it('keeps unlinked old state inactive without default fallback, and ALL IN forces effective without touching it', () => {
    const state: GroupSelectionState = {
      kind: 'unlinked',
      record: { mode: 'custom', active: ['alpha'] },
      owner: { id: 'gone-manager', apiVersion: 1 },
      unlinkedCause: 'manager-unregistered',
    }
    const unlinked = resolution(state)
    expect(unlinked).toMatchObject({
      status: 'unlinked',
      configured: true,
      mode: 'custom',
      active: ['alpha'],
      activeMembers: [],
      staleActive: [],
      managerId: 'gone-manager',
      unlinkedCause: 'manager-unregistered',
    })
    expect(unlinked.diagnostics).toContainEqual({
      code: 'unlinked-owner',
      groupKey: 'team:core',
      unlinkedCause: 'manager-unregistered',
      managerId: 'gone-manager',
    })
    const bare = resolution({ kind: 'unlinked', unlinkedCause: 'api-version-mismatch', owner: { id: 'old', apiVersion: 1 } })
    expect(bare).toMatchObject({ status: 'unlinked', configured: false, activeMembers: [] })
    expect(bare.mode).toBeUndefined()
    const forced = resolution(state, MEMBERS, { allIn: true })
    expect(forced).toMatchObject({ status: 'unlinked', configured: true, mode: 'custom', activeMembers: [...MEMBERS], allIn: true })
  })

  it('forces corrupt state effective under ALL IN while keeping the corrupt status and diagnostics', () => {
    const forced = resolution({ kind: 'corrupt' }, MEMBERS, { allIn: true })
    expect(forced).toMatchObject({ status: 'corrupt', configured: false, activeMembers: [...MEMBERS], allIn: true })
    expect(forced.mode).toBeUndefined()
    expect(forced.diagnostics).toContainEqual({ code: 'corrupt-group-state', groupKey: 'team:core' })
  })

  it('never routes host resources through selection defaults or ALL IN', () => {
    const host = resolution({ kind: 'host' }, MEMBERS, { allIn: true })
    expect(host).toMatchObject({ status: 'host', configured: false, activeMembers: [], allIn: true })
    expect(host.diagnostics).toContainEqual({ code: 'host-resource', groupKey: 'team:core' })
  })
})

describe('unlinkSelectionEntry', () => {
  function resolved(record: { mode: 'all' | 'none' | 'custom'; active: string[] }, members: readonly string[] = ['a', 'b']): GroupSelectionResolution {
    return resolution({ kind: 'explicit', record, source: { managerId: 'generic' } }, members)
  }

  it('turns a single-member all selection into explicit none', () => {
    expect(unlinkSelectionEntry(resolved({ mode: 'all', active: [] }, ['a']), 'a')).toEqual({
      kind: 'updated',
      selection: { mode: 'none', active: [] },
    })
  })

  it('turns all into custom(E minus target)', () => {
    expect(unlinkSelectionEntry(resolved({ mode: 'all', active: [] }, ['a', 'b', 'c']), 'b')).toEqual({
      kind: 'updated',
      selection: { mode: 'custom', active: ['a', 'c'] },
    })
  })

  it('leaves none unchanged for a member and rejects a target outside E', () => {
    expect(unlinkSelectionEntry(resolved({ mode: 'none', active: [] }, ['a']), 'a')).toEqual({
      kind: 'unchanged',
      selection: { mode: 'none', active: [] },
    })
    expect(unlinkSelectionEntry(resolved({ mode: 'none', active: [] }, ['a']), 'other')).toEqual({ kind: 'not-found' })
    expect(unlinkSelectionEntry(resolved({ mode: 'all', active: [] }, ['a']), 'other')).toEqual({ kind: 'not-found' })
  })

  it('removes one explicit custom name and normalizes when nothing explicit remains', () => {
    expect(unlinkSelectionEntry(resolved({ mode: 'custom', active: ['a', 'b'] }, ['a', 'b']), 'a')).toEqual({
      kind: 'updated',
      selection: { mode: 'custom', active: ['b'] },
    })
    expect(unlinkSelectionEntry(resolved({ mode: 'custom', active: ['a'] }, ['a', 'b']), 'a')).toEqual({
      kind: 'updated',
      selection: { mode: 'none', active: [] },
    })
    expect(unlinkSelectionEntry(resolved({ mode: 'custom', active: ['a', 'gone'] }, ['a', 'b']), 'a')).toEqual({
      kind: 'updated',
      selection: { mode: 'custom', active: ['gone'] },
    })
    expect(unlinkSelectionEntry(resolved({ mode: 'custom', active: ['a', 'gone'] }, ['a', 'b']), 'gone')).toEqual({
      kind: 'updated',
      selection: { mode: 'custom', active: ['a'] },
    })
  })

  it('is unchanged for a custom member not actively selected and rejects names in neither E nor the explicit list', () => {
    expect(unlinkSelectionEntry(resolved({ mode: 'custom', active: ['a'] }, ['a', 'b']), 'b')).toEqual({
      kind: 'unchanged',
      selection: { mode: 'custom', active: ['a'] },
    })
    expect(unlinkSelectionEntry(resolved({ mode: 'custom', active: ['a'] }, ['a', 'b']), 'missing')).toEqual({ kind: 'not-found' })
  })
})
