/**
 * Whole-group availability write wiring (#269).
 *
 * The chunk only knows the cwd-bound, abortable handler prop; the main shell
 * is the one place that holds the ControlClient. The capability is read
 * structurally (like `registryViewHandlerOf`): no `applyGroupAvailability`
 * method means the group write face is absent, never a client-side expansion
 * of member edits.
 */
import type { GroupAvailabilityHandler } from '../../dsh/client/chunk-contracts.ts'
import { isGroupAvailabilityCapable } from '../../control/client-contract/group-availability-port.ts'

/** Whether the control client carries the optional group-availability port. */
export { isGroupAvailabilityCapable as hasGroupAvailability }

/** Build the handler prop; cwd follows the page's current workspace. */
export function groupAvailabilityHandlerOf(
  client: unknown,
  cwd: string | undefined,
): GroupAvailabilityHandler | undefined {
  if (!isGroupAvailabilityCapable(client)) return undefined
  return async (request, signal) => await client.applyGroupAvailability(request, { cwd, signal })
}
