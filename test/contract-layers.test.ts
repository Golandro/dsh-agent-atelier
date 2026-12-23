import { describe, expect, it } from 'vitest'

import {
  ALIAS_REGISTRY_LAYER_SOURCES,
  ALIAS_REGISTRY_SOURCE_ORDER,
  REGISTRY_KINDS,
  REGISTRY_SPACES,
  REGISTRY_VIEW_DIRECTIONS,
  REGISTRY_VIEW_SORTS,
} from '../src/contract/index.ts'

describe('contract registry layer tables', () => {
  it('fixes file layers and the full source order in precedence order', () => {
    // The ordered tables are the single authority for precedence (decision 202
    // §6): workspace layer first, global layer second, built-in pointer last.
    expect([...ALIAS_REGISTRY_LAYER_SOURCES]).toEqual(['project-dsh', 'user-dsh'])
    expect([...ALIAS_REGISTRY_SOURCE_ORDER]).toEqual(['project-dsh', 'user-dsh', 'built-in'])
  })

  it('keeps the tables immutable at runtime', () => {
    expect(Object.isFrozen(ALIAS_REGISTRY_LAYER_SOURCES)).toBe(true)
    expect(Object.isFrozen(ALIAS_REGISTRY_SOURCE_ORDER)).toBe(true)
  })
})

describe('contract registry query tables', () => {
  it('fixes the four query domains in their published order', () => {
    expect([...REGISTRY_SPACES]).toEqual(['merged', 'project', 'user'])
    expect([...REGISTRY_KINDS]).toEqual(['alias', 'model'])
    expect([...REGISTRY_VIEW_SORTS]).toEqual(['name', 'refs', 'layer'])
    expect([...REGISTRY_VIEW_DIRECTIONS]).toEqual(['asc', 'desc'])
  })

  it('keeps the query tables immutable at runtime', () => {
    expect(Object.isFrozen(REGISTRY_SPACES)).toBe(true)
    expect(Object.isFrozen(REGISTRY_KINDS)).toBe(true)
    expect(Object.isFrozen(REGISTRY_VIEW_SORTS)).toBe(true)
    expect(Object.isFrozen(REGISTRY_VIEW_DIRECTIONS)).toBe(true)
  })
})
