/**
 * Optional prompt-lineage read capability on the control client (#209).
 *
 * `ControlClient` is the frozen adapter port; the inheritance-projection read
 * is added as an optional capability in the browser-safe `client-contract`
 * sublayer (#303) rather than a new member on the frozen interface.
 */
import { methodSliceOf } from './structural-slice.ts'

import type { ControlClientOptions } from './call-contract.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'

/** One projected prompt inheritance read over the control client seam. */
export interface PromptLineagePort {
  promptLineage(options?: ControlClientOptions): Promise<PromptLineageView>
}

/**
 * Structural guard for the `PromptLineagePort` capability: true only when
 * `promptLineage` is a function. It says nothing about the frozen
 * `ControlClient` member table or the other optional capabilities.
 */
export function isPromptLineageCapable(client: unknown): client is PromptLineagePort {
  return methodSliceOf<PromptLineagePort>(client, ['promptLineage']) !== undefined
}
