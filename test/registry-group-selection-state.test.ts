/**
 * Client three-state derivation and browser-boundary anchors (#264).
 *
 * The server DTO owns E (members) and A (activeMembers); the client derives
 * checked / indeterminate / unchecked from counts only and never re-evaluates
 * group selection rules. The DTO types stay in control and are not mirrored
 * into chunk-contracts or any new runtime narrow entry.
 */
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { groupSelectionCheckState } from '../src/client/chunks/registry/group-selection-state.ts'

function sourceOf(relativePath: string): string {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')
}

describe('groupSelectionCheckState', () => {
  it('derives checked only when E > 0 and A === E', () => {
    expect(groupSelectionCheckState(1, 1)).toBe('checked')
    expect(groupSelectionCheckState(3, 3)).toBe('checked')
    expect(groupSelectionCheckState(0, 0)).toBe('unchecked')
    expect(groupSelectionCheckState(0, 1)).toBe('unchecked')
  })

  it('derives indeterminate only for 0 < A < E', () => {
    expect(groupSelectionCheckState(3, 1)).toBe('indeterminate')
    expect(groupSelectionCheckState(3, 2)).toBe('indeterminate')
    expect(groupSelectionCheckState(3, 0)).toBe('unchecked')
  })

  it('treats A === 0, E === 0 and out-of-range counts as unchecked, never checked', () => {
    expect(groupSelectionCheckState(5, 0)).toBe('unchecked')
    expect(groupSelectionCheckState(5, 6)).toBe('unchecked')
    expect(groupSelectionCheckState(-1, -1)).toBe('unchecked')
    expect(groupSelectionCheckState(Number.NaN, 0)).toBe('unchecked')
  })
})

describe('group selection browser boundary', () => {
  it('keeps the three-state derivation a chunk-private pure module with no reimplementation', () => {
    const source = sourceOf('src/client/chunks/registry/group-selection-state.ts')
    expect(source).not.toMatch(/from\s+['"]/)
    expect(source).not.toMatch(/resolveGroupSelection|modelGroupOf|buildGroups|evaluateQuery|fold|selection\.active/)
  })

  it('defines the group selection DTO only in control and never mirrors it in chunk-contracts or contract', () => {
    const chunkContracts = sourceOf('src/dsh/client/chunk-contracts.ts')
    for (const name of ['GroupSelectionFacts', 'GroupManagementFacts', 'GroupManagementKind', 'GroupManagementStatus', 'activeMembers', 'selectionSource']) {
      expect(chunkContracts).not.toContain(name)
    }
    const controlEntry = sourceOf('src/control/index.ts')
    for (const name of ['GroupFacts', 'GroupManagementFacts', 'GroupSelectionFacts']) {
      expect(controlEntry).toMatch(new RegExp(`export type \\{[^}]*\\b${name}\\b`, 's'))
    }
    const contractManagement = sourceOf('src/contract/management.ts')
    expect(contractManagement).not.toMatch(/interface GroupSelectionFacts|interface GroupManagementFacts/)
    const groupFacts = sourceOf('src/control/model-group/group-facts.ts')
    expect(groupFacts).toMatch(/export interface GroupSelectionFacts/)
    expect(groupFacts).toMatch(/export interface GroupManagementFacts/)
  })

  it('does not add a new runtime narrow entry for the three-state helper', () => {
    const clientEntry = sourceOf('src/client/index.ts')
    expect(clientEntry).not.toContain('groupSelectionCheckState')
    expect(clientEntry).not.toContain('group-selection-state')
    const chunkEntry = sourceOf('src/client/chunks/registry/index.tsx')
    expect(chunkEntry).not.toContain('groupSelectionCheckState')
  })
})
