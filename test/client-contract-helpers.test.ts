import { describe, expect, it } from 'vitest'

import {
  ControlClientError,
  InvalidWriteRequestError,
  resourceWriteError,
  writeInternalError,
} from '../src/control/client-contract/client-errors.ts'
import { validateAliasResource } from '../src/control/client-contract/result-validation.ts'
import { resourceWriteOutcomeOf } from '../src/control/client-contract/resource-write-port.ts'
import {
  resourceWriteOutcomeFromHttpResponse,
  resourceWriteOutcomeFromReport,
} from '../src/control/client-contract/resource-write-outcome.ts'

import type { WriteReport } from '../src/control/write-kernel/write-contract.ts'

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

describe('resource write outcome normalization (#307)', () => {
  const alias = { alias: 'smart', targets: ['gpt5'], source: 'project-dsh' as const, path: '/proj/registry.yaml' }
  const reportOf = (unchanged = false): WriteReport => ({
    results: [{ ok: true, file: '/proj/registry.yaml', ...(unchanged ? { unchanged: true } : {}) }],
    digests: [],
  })
  const thrown = (run: () => unknown): unknown => {
    try {
      run()
      return undefined
    } catch (error) {
      return error
    }
  }
  const errorOf = (run: () => unknown): ControlClientError => {
    const error = thrown(run)
    expect(error).toBeInstanceOf(ControlClientError)
    return error as ControlClientError
  }

  it('normalizes report-shaped answers into the 200/201/DELETE union', () => {
    expect(resourceWriteOutcomeFromReport({
      method: 'PATCH', report: reportOf(), resource: alias, validate: validateAliasResource, subject: 'applyAliasWrite',
    })).toEqual({ status: 200, resource: alias, unchanged: false })
    expect(resourceWriteOutcomeFromReport({
      method: 'POST', report: reportOf(true), resource: alias, validate: validateAliasResource, subject: 'applyAliasWrite',
    })).toEqual({ status: 201, resource: alias, unchanged: true })
    const deleted = resourceWriteOutcomeFromReport({
      method: 'DELETE', report: reportOf(), validate: validateAliasResource, subject: 'applyAliasWrite',
    })
    expect(deleted).toEqual({ status: 204, unchanged: false })
    expect('resource' in deleted).toBe(false)
  })

  it('normalizes HTTP answers into the same union, stripping unchanged and validating the resource', () => {
    const updated = resourceWriteOutcomeFromHttpResponse({
      method: 'PATCH', status: 200, body: { ...alias, unchanged: true }, validate: validateAliasResource, subject: 'applyAliasWrite',
    })
    expect(updated).toEqual({ status: 200, resource: alias, unchanged: true })
    expect('unchanged' in (updated.resource as object)).toBe(false)
    expect(resourceWriteOutcomeFromHttpResponse({
      method: 'POST', status: 201, body: alias, validate: validateAliasResource, subject: 'applyAliasWrite',
    })).toEqual({ status: 201, resource: alias, unchanged: false })
    const deleted = resourceWriteOutcomeFromHttpResponse({
      method: 'DELETE', status: 204, body: {}, validate: validateAliasResource, subject: 'applyAliasWrite',
    })
    expect(deleted).toEqual({ status: 204, unchanged: false })
    expect('resource' in deleted).toBe(false)
  })

  it('applies identical presence, status and validation failure semantics across report and HTTP answers', () => {
    const reportMissing = errorOf(() => resourceWriteOutcomeFromReport({
      method: 'PATCH', report: reportOf(), validate: validateAliasResource, subject: 'applyAliasWrite',
    }))
    const httpMissing = errorOf(() => resourceWriteOutcomeFromHttpResponse({
      method: 'PATCH', status: 200, body: {}, validate: validateAliasResource, subject: 'applyAliasWrite',
    }))
    expect(reportMissing).toMatchObject({ status: 500, code: 'internal' })
    expect(httpMissing).toMatchObject({
      status: reportMissing.status,
      code: reportMissing.code,
      message: 'applyAliasWrite is missing its resource representation',
    })
    expect(reportMissing.message).toBe(httpMissing.message)

    const reportForbidden = errorOf(() => resourceWriteOutcomeFromReport({
      method: 'DELETE', report: reportOf(), resource: alias, validate: validateAliasResource, subject: 'applyAliasWrite',
    }))
    expect(reportForbidden).toMatchObject({
      status: 500,
      code: 'internal',
      message: 'applyAliasWrite DELETE must not carry a resource representation',
    })
    expect(errorOf(() => resourceWriteOutcomeFromHttpResponse({
      method: 'DELETE', status: 200, body: alias, validate: validateAliasResource, subject: 'applyAliasWrite',
    }))).toMatchObject({ status: 500, code: 'internal' })
    expect(errorOf(() => resourceWriteOutcomeFromHttpResponse({
      method: 'PATCH', status: 204, body: {}, validate: validateAliasResource, subject: 'applyAliasWrite',
    }))).toMatchObject({ status: 500, code: 'internal' })
    expect(errorOf(() => resourceWriteOutcomeFromHttpResponse({
      method: 'PATCH', status: 200, body: { ...alias, unchanged: 'yes' }, validate: validateAliasResource, subject: 'applyAliasWrite',
    }))).toMatchObject({ status: 500, code: 'internal', message: 'applyAliasWrite resource write has an invalid "unchanged"' })
    expect(errorOf(() => resourceWriteOutcomeFromHttpResponse({
      method: 'PATCH', status: 418, body: alias, validate: validateAliasResource, subject: 'applyAliasWrite',
    }))).toMatchObject({ status: 500, code: 'internal' })

    const malformed = { targets: ['gpt5'], source: 'project-dsh' }
    for (const error of [
      errorOf(() => resourceWriteOutcomeFromReport({
        method: 'PATCH', report: reportOf(), resource: malformed, validate: validateAliasResource, subject: 'applyAliasWrite',
      })),
      errorOf(() => resourceWriteOutcomeFromHttpResponse({
        method: 'PATCH', status: 200, body: malformed, validate: validateAliasResource, subject: 'applyAliasWrite',
      })),
    ]) {
      expect(error).toMatchObject({ status: 500, code: 'internal', message: 'applyAliasWrite.resource.alias must be a string' })
    }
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
