/**
 * Minimal shell read of `/state` via the optional `ReadTokenPort` (#274 / #279).
 *
 * The shell only needs the `{ cwd, scope }` basic configuration mapping for
 * startup, workspace switching and manual refresh; every tab owns its own read
 * list. The capability is read structurally like the other optional control
 * ports, so a client without `readSnapshot` is reported as an error instead of
 * falling back to the removed aggregate snapshot.
 */
import { ControlClientError } from '../../control/client-contract/client-errors.ts'

import type { ControlStatePayload, ReadTokenPort } from '../../control/index.ts'

/** The single state-read method the shell consumes. */
export type StateReader = Pick<ReadTokenPort, 'readSnapshot'>

/** Structural slice of the optional `/state` token read. */
export function stateReaderOf(client: unknown): StateReader | undefined {
  if (client === null || typeof client !== 'object') return undefined
  const candidate = client as { readSnapshot?: unknown }
  return typeof candidate.readSnapshot === 'function' ? client as StateReader : undefined
}

/** Read the `{ cwd, scope }` state value, requiring a fresh answer. */
export async function readStateValue(
  client: unknown,
  options: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined },
): Promise<ControlStatePayload> {
  const reader = stateReaderOf(client)
  if (reader === undefined) {
    throw new ControlClientError(503, 'unavailable', 'the control client has no /state read capability')
  }
  const read = await reader.readSnapshot({
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  if (read.kind !== 'fresh') {
    throw new ControlClientError(500, 'internal', 'the /state read returned no fresh value')
  }
  return read.value
}
