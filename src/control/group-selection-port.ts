/**
 * Optional group-selection write capability on the browser control client
 * (#265). `ControlClient` is the frozen adapter port, so the group-selection
 * write face is added as an intersecting optional capability (same pattern as
 * `PromptPreviewPort`, `RegistryViewPort` and `ReadTokenPort`).
 *
 * The port carries only case-level requests (single-group scope + operation,
 * never member lists) and resolves to the domain plan / report; HTTP degrades
 * `mode: 'stream'` to its unary terminal result, while RPC may deliver
 * `accepted → committed → state` frames through the optional `onFrame`
 * callback. Errors use the shared control-client status/code mapping.
 */
import type { ControlClient, ControlClientOptions } from './client-contract/call-contract.ts'
import type {
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionStreamFrame,
  GroupSelectionWriteReport,
} from './group-write-contract.ts'

/** Per-call options of a group-selection apply. */
export interface GroupSelectionApplyOptions extends ControlClientOptions {
  /** RPC stream hint; REST accepts the unary terminal result as authoritative. */
  readonly mode?: 'stream' | undefined
  /** Receives streamed frames on transports that support streaming (RPC / memory). */
  readonly onFrame?: ((frame: GroupSelectionStreamFrame) => void) | undefined
}

/** Optional group-selection write capability carried by a control client. */
export interface GroupSelectionPort {
  /** Pure plan/preview: canonical selection, rejections and an opaque base. */
  planGroupSelection(
    request: GroupSelectionRequest,
    options?: ControlClientOptions,
  ): Promise<GroupSelectionPlan>
  /** Apply one single-group operation; resolves with the success/unchanged report. */
  applyGroupSelection(
    request: GroupSelectionRequest,
    options?: GroupSelectionApplyOptions,
  ): Promise<GroupSelectionWriteReport>
}

/** A control client carrying the group-selection write capability. */
export type GroupSelectionCapableControlClient = ControlClient & GroupSelectionPort

/**
 * Structural guard for the `GroupSelectionPort` capability: true only when
 * both group-selection methods are functions. It says nothing about the frozen
 * `ControlClient` member table or the other optional capabilities.
 */
export function isGroupSelectionCapable(client: unknown): client is GroupSelectionPort {
  if (typeof client !== 'object' || client === null) return false
  const candidate = client as Partial<GroupSelectionPort>
  return typeof candidate.planGroupSelection === 'function'
    && typeof candidate.applyGroupSelection === 'function'
}
