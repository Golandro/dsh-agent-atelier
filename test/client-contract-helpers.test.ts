import { describe, expect, it } from 'vitest'

import {
  ControlClientError,
  InvalidWriteRequestError,
  resourceWriteError,
  writeInternalError,
} from '../src/control/client-contract/client-errors.ts'
import { resourceWriteOutcomeOf } from '../src/control/client-contract/resource-write-port.ts'

interface ResourceLike {
  readonly name: string
}

describe('resourceWriteOutcomeOf (#305)', () => {
  it('omits an absent resource and preserves the status and unchanged flag', () => {
    const deleted = resourceWriteOutcomeOf<ResourceLike>(204, undefined, false)
    expect(deleted).toEqual({ status: 204, unchanged: false })
    expect('resource' in deleted).toBe(false)

    const updated = resourceWriteOutcomeOf<ResourceLike>(200, { name: 'alpha' }, true)
    expect(updated).toEqual({ status: 200, resource: { name: 'alpha' }, unchanged: true })
  })
})

describe('adapter-neutral error normalization (#305)', () => {
  it('writeInternalError keeps a ControlClientError and wraps others as 500 internal', () => {
    const existing = new ControlClientError(409, 'conflict', 'conflict')
    expect(writeInternalError(existing)).toBe(existing)
    expect(writeInternalError(new Error('boom'))).toMatchObject({ status: 500, code: 'internal', message: 'boom' })
    expect(writeInternalError('raw')).toMatchObject({ status: 500, code: 'internal', message: 'raw' })
  })

  it('resourceWriteError maps InvalidWriteRequestError to 400 invalid-request and keeps client errors', () => {
    const existing = new ControlClientError(500, 'internal', 'broken')
    expect(resourceWriteError(existing)).toBe(existing)
    expect(resourceWriteError(new InvalidWriteRequestError('bad envelope'))).toMatchObject({
      status: 400,
      code: 'invalid-request',
      message: 'bad envelope',
    })
    expect(resourceWriteError(new Error('disk full'))).toMatchObject({ status: 500, code: 'internal', message: 'disk full' })
  })
})
