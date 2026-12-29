/**
 * Browser-safe call-level cwd precedence (#305).
 *
 * The order is fixed across the memory, HTTP and RPC adapters: the per-call
 * `call.cwd` wins over the adapter's constructor default, which wins over a
 * group request's own `cwd`. This helper returns the raw value; soft-boundary
 * normalization stays in `control/endpoint.ts` (`normalizeEndpointCwd`) and the
 * memory adapter keeps normalizing before delegating to the core.
 */

/** Resolve the raw cwd for one adapter call (`call.cwd` > constructor default > request.cwd). */
export function resolveCallCwd(
  call: { readonly cwd?: string | undefined } | undefined,
  defaults: { readonly cwd?: string | undefined },
): string | undefined
export function resolveCallCwd(
  call: { readonly cwd?: string | undefined } | undefined,
  defaults: { readonly cwd?: string | undefined },
  request: { readonly cwd?: string | null | undefined } | undefined,
): string | null | undefined
export function resolveCallCwd(
  call: { readonly cwd?: string | undefined } | undefined,
  defaults: { readonly cwd?: string | undefined },
  request?: { readonly cwd?: string | null | undefined },
): string | null | undefined {
  return call?.cwd ?? defaults.cwd ?? request?.cwd
}
