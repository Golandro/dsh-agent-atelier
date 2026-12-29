/**
 * Browser-safe group-selection transport frame DTOs (#265 / #309).
 *
 * Accepted → committed → state are transport protocol shapes shared by the
 * server stream and the memory / RPC client adapters; they never enter the
 * model-group domain public entry. Domain requests, plans, reports and apply
 * results come from the pure model-group type modules via matrix typeEntries.
 */
import type { GroupSelectionOperationKind } from '../model-group/group-operation.ts'
import type {
  GroupSelectionApplyResult,
  GroupSelectionWriteReport,
} from '../model-group/group-write-contract.ts'
import type { GroupSelectionRecord, GroupSelectionResolution } from '../../contract/index.ts'

/** Shared frame ordering of the RPC / memory group-selection stream. */
export const GROUP_SELECTION_STREAM_FRAME_ORDER = ['accepted', 'committed', 'state'] as const

/** One frame kind of the group-selection stream protocol. */
export type GroupSelectionStreamFrameKind = (typeof GROUP_SELECTION_STREAM_FRAME_ORDER)[number]

/** Terminal stream result; `error` is used only when a post-write read fails. */
export type GroupSelectionTerminalResult =
  | GroupSelectionApplyResult
  | { readonly kind: 'error'; readonly code: string; readonly message: string }

/** First RPC stream frame: normalized scope/operation accepted before any write. */
export interface GroupSelectionAcceptedFrame {
  readonly kind: 'accepted'
  readonly cwd: string | null
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string | undefined
  readonly base?: string | undefined
}

/** Second RPC stream frame: emitted only after atomic write + post-write read succeeded. */
export interface GroupSelectionCommittedFrame {
  readonly kind: 'committed'
  readonly cwd: string | null
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly report: GroupSelectionWriteReport
}

/** Terminal RPC stream frame (success, unchanged, rejection, failure or read failure). */
export interface GroupSelectionStateFrame {
  readonly kind: 'state'
  readonly cwd: string | null
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly result: GroupSelectionTerminalResult
  readonly report?: GroupSelectionWriteReport | undefined
  readonly selection?: GroupSelectionRecord | undefined
  readonly resolution?: GroupSelectionResolution | undefined
  readonly unchanged?: boolean | undefined
  readonly error?: { readonly code: string; readonly message: string } | undefined
}

/** One streamed RPC frame for a group-selection apply request. */
export type GroupSelectionStreamFrame =
  | GroupSelectionAcceptedFrame
  | GroupSelectionCommittedFrame
  | GroupSelectionStateFrame
