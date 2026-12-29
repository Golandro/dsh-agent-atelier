/**
 * Optional prompt-lineage read capability on the control client (#209).
 *
 * `ControlClient` is the frozen adapter port; the inheritance-projection read
 * is added as an intersecting optional capability rather than a new member on
 * the frozen interface.
 */
import type { ControlClientOptions } from './client-contract/call-contract.ts'
import type { PromptLineageView } from './prompt-lineage.ts'

/** One projected prompt inheritance read over the control client seam. */
export interface PromptLineagePort {
  promptLineage(options?: ControlClientOptions): Promise<PromptLineageView>
}
