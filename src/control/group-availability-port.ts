/**
 * Optional group-availability write capability on the browser control client
 * (#269). `ControlClient` is the frozen adapter port, so the group-level
 * availability write face (#266) is added as an intersecting optional
 * capability (same pattern as `GroupSelectionPort` / `ResourceWritePort`).
 *
 * The port carries only `group + action` (never a member list): the server
 * expands the action to `setAvailable` edits and resolves with the
 * `GroupAvailabilityWriteReport` (top-level `skipped` / `unchanged`). Plan
 * rejections and write failures reject with `ControlClientError`; abort is the
 * shared `AbortError`.
 */
import type { ControlClient, ControlClientOptions } from './client-contract/call-contract.ts'
import type { GroupAvailabilityRequest, GroupAvailabilityWriteReport } from './group-write-contract.ts'

/** Optional group-availability write capability carried by a control client. */
export interface GroupAvailabilityPort {
  /** Apply one whole-group availability action; resolves with the success/unchanged report. */
  applyGroupAvailability(
    request: GroupAvailabilityRequest,
    options?: ControlClientOptions,
  ): Promise<GroupAvailabilityWriteReport>
}

/** A control client carrying the group-availability write capability. */
export type GroupAvailabilityCapableControlClient = ControlClient & GroupAvailabilityPort

/**
 * Structural guard for the `GroupAvailabilityPort` capability: true only when
 * `applyGroupAvailability` is a function. It says nothing about the frozen
 * `ControlClient` member table or the other optional capabilities.
 */
export function isGroupAvailabilityCapable(client: unknown): client is GroupAvailabilityPort {
  if (typeof client !== 'object' || client === null) return false
  return typeof (client as Partial<GroupAvailabilityPort>).applyGroupAvailability === 'function'
}
