/**
 * Shared resource write outcome normalization (#293 / #307).
 *
 * Browser-safe pure helper used by the memory, HTTP and RPC adapters so the
 * 200/201/204 representation rules and validation-error folding have one
 * implementation. Outcome shape/semantics come from `resource-write-port.ts`;
 * thin representation validation and its `ResultValidationError` field-path
 * errors come from `result-validation.ts`.
 */
import { ControlClientError } from './client-errors.ts'
import { ResultValidationError } from './result-validation.ts'
import {
  resourceWriteOutcomeOf,
  resourceWriteUnchanged,
  type ResourceWriteMethod,
  type ResourceWriteOutcome,
} from './resource-write-port.ts'

import type { WriteReport } from '../write-kernel/write-contract.ts'

interface ResourceWriteValidation<Resource> {
  readonly validate: (value: unknown, subject?: string) => Resource
  readonly subject: string
}

function validateWrittenResource<Resource>(
  value: unknown,
  validate: (value: unknown, subject?: string) => Resource,
  subject: string,
): Resource {
  try {
    return validate(value, `${subject}.resource`)
  } catch (error) {
    if (error instanceof ResultValidationError) {
      throw new ControlClientError(500, 'internal', error.message)
    }
    throw error
  }
}

/** Input to the shared #307 outcome normalization from a report-shaped answer. */
export interface ResourceWriteOutcomeFromReportInput<Resource> extends ResourceWriteValidation<Resource> {
  readonly method: ResourceWriteMethod
  readonly report: WriteReport
  readonly resource?: unknown
}

/**
 * Normalize an RPC / memory resource write answer under the #307 outcome rules:
 * 200/201 always carries a validated resource representation (including net-zero
 * unchanged writes), DELETE never carries one and is always 204 `unchanged: false`.
 */
export function resourceWriteOutcomeFromReport<Resource>(
  input: ResourceWriteOutcomeFromReportInput<Resource>,
): ResourceWriteOutcome<Resource> {
  const unchanged = resourceWriteUnchanged(input.report)
  if (input.method === 'DELETE') {
    if (input.resource !== undefined) {
      throw new ControlClientError(500, 'internal', `${input.subject} DELETE must not carry a resource representation`)
    }
    return resourceWriteOutcomeOf<Resource>(204, undefined, false)
  }
  if (input.resource === undefined) {
    throw new ControlClientError(500, 'internal', `${input.subject} is missing its resource representation`)
  }
  const resource = validateWrittenResource(input.resource, input.validate, input.subject)
  const status: 200 | 201 = input.method === 'POST' ? 201 : 200
  return resourceWriteOutcomeOf<Resource>(status, resource, unchanged)
}

/** Input to the shared #307 outcome normalization from an HTTP resource write answer. */
export interface ResourceWriteOutcomeFromHttpInput<Resource> extends ResourceWriteValidation<Resource> {
  readonly method: ResourceWriteMethod
  readonly status: number
  readonly body: Readonly<Record<string, unknown>>
}

/**
 * Normalize an HTTP resource write answer under the same #307 rules as
 * {@link resourceWriteOutcomeFromReport}: DELETE must be 204 without a resource;
 * non-DELETE must be 200/201 with a thin resource and an optional boolean
 * `unchanged` flag (stripped before validation).
 */
export function resourceWriteOutcomeFromHttpResponse<Resource>(
  input: ResourceWriteOutcomeFromHttpInput<Resource>,
): ResourceWriteOutcome<Resource> {
  const { method, status, body, validate, subject } = input
  if (method === 'DELETE') {
    if (status !== 204) {
      throw new ControlClientError(500, 'internal', `${subject} DELETE must return 204`)
    }
    return resourceWriteOutcomeOf<Resource>(204, undefined, false)
  }
  if (status === 204) {
    throw new ControlClientError(500, 'internal', `${subject} non-DELETE write must return 200 or 201 with a resource representation`)
  }
  if (status !== 200 && status !== 201) {
    throw new ControlClientError(500, 'internal', `${subject} resource write returned unexpected status ${status}`)
  }
  if (body.unchanged !== undefined && typeof body.unchanged !== 'boolean') {
    throw new ControlClientError(500, 'internal', `${subject} resource write has an invalid "unchanged"`)
  }
  const unchanged = body.unchanged === true
  const { unchanged: _unchanged, ...resource } = body
  if (Object.keys(resource).length === 0) {
    throw new ControlClientError(500, 'internal', `${subject} is missing its resource representation`)
  }
  const validated = validateWrittenResource(resource, validate, subject)
  return resourceWriteOutcomeOf<Resource>(status, validated, unchanged)
}
