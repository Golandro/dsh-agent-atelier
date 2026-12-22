import { describe, expect, it } from 'vitest'

import { ALIAS_REGISTRY_LAYER_SOURCES, ALIAS_REGISTRY_SOURCE_ORDER } from '../src/contract/index.ts'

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
