/**
 * Shared browser-safe structural method-slice helper (#303).
 *
 * Optional capability ports are consumed structurally at runtime: the
 * canonical `is<Capability>Capable` guards and the UI binders' partial
 * `Pick<Port, ...>` slices both check method presence through this one
 * helper, so consumers never re-declare local guards or interfaces. Zero
 * imports and zero host dependencies; it stays in the browser-safe
 * `client-contract` sublayer.
 */

/**
 * Return `client` narrowed to the named method slice when every named member
 * is a function; otherwise `undefined`. `null` and non-objects are absent.
 */
export function methodSliceOf<Slice extends object>(
  client: unknown,
  names: readonly (keyof Slice)[],
): Slice | undefined {
  if (typeof client !== 'object' || client === null) return undefined
  const candidate = client as Record<PropertyKey, unknown>
  for (const name of names) {
    if (typeof candidate[name] !== 'function') return undefined
  }
  return client as Slice
}
