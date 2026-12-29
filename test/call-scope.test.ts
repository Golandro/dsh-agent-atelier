import { describe, expect, it } from 'vitest'

import { resolveCallCwd } from '../src/control/client-contract/call-scope.ts'

describe('resolveCallCwd (#305)', () => {
  it('applies call cwd > constructor default > group request cwd', () => {
    expect(resolveCallCwd({ cwd: '/call' }, { cwd: '/default' }, { cwd: '/request' })).toBe('/call')
    expect(resolveCallCwd({}, { cwd: '/default' }, { cwd: '/request' })).toBe('/default')
    expect(resolveCallCwd(undefined, {}, { cwd: '/request' })).toBe('/request')
  })

  it('returns undefined when no cwd source exists and keeps an explicit request null', () => {
    expect(resolveCallCwd(undefined, {})).toBeUndefined()
    expect(resolveCallCwd({ cwd: undefined }, { cwd: undefined }, { cwd: null })).toBeNull()
    expect(resolveCallCwd(undefined, { cwd: '/default' })).toBe('/default')
    expect(resolveCallCwd({ cwd: '/call' }, {})).toBe('/call')
  })
})
