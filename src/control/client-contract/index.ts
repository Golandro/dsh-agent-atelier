/**
 * Public entry of the browser-safe control client-contract subpackage (#284 / #299).
 *
 * Aggregates the runtime values and types of the browser-safe control modules,
 * including the #302 pure-type call-contract and read-contract leaves.
 * Browser layers consume the exact narrow targets authorized in
 * `scripts/checklist/matrix.mjs` instead of this barrel, and this entry never
 * imports or re-exports the top-level `src/control/index.ts` barrel.
 */
export * from './call-contract.ts'
export * from './call-scope.ts'
export type * from './capabilities.ts'
export * from './agent-read-port.ts'
export * from './agent-resource-read-port.ts'
export * from './client-errors.ts'
export * from './diagnostic-read-port.ts'
export * from './diagnostic-text.ts'
export * from './endpoint-operations.ts'
export * from './group-selection-frames.ts'
export * from './group-availability-port.ts'
export * from './group-selection-client.ts'
export * from './group-selection-port.ts'
export * from './http-client.ts'
export * from './preview.ts'
export * from './prompt-lineage-port.ts'
export * from './query.ts'
export * from './read-contract.ts'
export * from './read-resources.ts'
export * from './read-token-port.ts'
export * from './registry-view-port.ts'
export * from './resource-write-port.ts'
export * from './rpc-client.ts'
export * from './structural-slice.ts'
export * from './surface.ts'
