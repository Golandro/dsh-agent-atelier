/**
 * Optional registry-view read capability on the control client (ticket #196).
 *
 * `ControlClient` is the frozen adapter port; like the prompt-preview port,
 * the relation-projection read is added as an intersecting optional capability
 * rather than a new member on the frozen interface.
 */
import type { ControlClient, ControlClientOptions } from './client-contract/call-contract.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'

/** One projected registry read over the control client seam. */
export interface RegistryViewPort {
  registryView(query: RegistryViewQuery, options?: ControlClientOptions): Promise<RegistryView>
}

/** A control client that can also answer relation projection reads. */
export type RegistryViewCapableControlClient = ControlClient & RegistryViewPort
