/**
 * Optional registry-view read capability on the control client (ticket #196).
 *
 * `ControlClient` is the frozen adapter port; like the prompt-preview port,
 * the relation-projection read is added as an optional capability in the
 * browser-safe `client-contract` sublayer (#303) rather than a new member on
 * the frozen interface.
 */
import { methodSliceOf } from './structural-slice.ts'

import type { ControlClientOptions } from './call-contract.ts'
import type { RegistryView, RegistryViewQuery } from '../registry-view.ts'

/** One projected registry read over the control client seam. */
export interface RegistryViewPort {
  registryView(query: RegistryViewQuery, options?: ControlClientOptions): Promise<RegistryView>
}

/**
 * Structural guard for the `RegistryViewPort` capability: true only when
 * `registryView` is a function. It says nothing about the frozen
 * `ControlClient` member table or the other optional capabilities.
 */
export function isRegistryViewCapable(client: unknown): client is RegistryViewPort {
  return methodSliceOf<RegistryViewPort>(client, ['registryView']) !== undefined
}
