/**
 * Sole full-capability client aggregate (#303 / #289): the frozen
 * `ControlClient` plus all ten optional capability ports, including
 * `GroupSelectionPort`. Pure types in the browser-safe `client-contract`
 * sublayer, in a module separate from the domain-type-only call-contract leaf.
 *
 * This aggregate is the return type of the three adapters, the connector
 * resolution and the three-adapter contract fixtures; it is not a structural
 * guard (use each port's `is<Capability>Capable` predicate at runtime).
 */
import type { ControlClient } from './call-contract.ts'
import type { PromptPreviewPort } from './preview.ts'
import type { RegistryViewPort } from './registry-view-port.ts'
import type { PromptLineagePort } from './prompt-lineage-port.ts'
import type { AgentReadPort } from './agent-read-port.ts'
import type { AgentResourceReadPort } from './agent-resource-read-port.ts'
import type { DiagnosticReadPort } from './diagnostic-read-port.ts'
import type { ReadTokenPort } from './read-token-port.ts'
import type { GroupSelectionPort } from './group-selection-port.ts'
import type { GroupAvailabilityPort } from './group-availability-port.ts'
import type { ResourceWritePort } from './resource-write-port.ts'

/** A control client carrying the frozen port and every optional capability. */
export type ControlClientWithCapabilities = ControlClient
  & PromptPreviewPort
  & RegistryViewPort
  & PromptLineagePort
  & AgentReadPort
  & AgentResourceReadPort
  & DiagnosticReadPort
  & ReadTokenPort
  & GroupSelectionPort
  & GroupAvailabilityPort
  & ResourceWritePort
