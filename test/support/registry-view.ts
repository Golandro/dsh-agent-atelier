/**
 * Test-only DTO fixture helper: build a RegistryView from an existing
 * ControlSnapshot through the real control projection (never a second row
 * builder). UI tests pass the DTO plus the snapshot only where the transitional
 * snapshot consumers (prompt preview, remap preview, add-model validation) still
 * need it.
 */
import { resolveExplicitObservation } from '../../src/control/health-observation.ts'
import { projectRegistryView } from '../../src/control/registry-view.ts'

import type { ChainObservations } from '../../src/contract/index.ts'
import type { ControlSnapshot, RegistryView, RegistryViewQuery } from '../../src/control/index.ts'
import type { RegistryGroupReads } from '../../src/control/registry-relation.ts'

export interface RegistryViewFixtureOptions {
  readonly observations?: ChainObservations | undefined
  readonly observedAt?: number | undefined
  /** Explicit same-generation group selection facts; absent uses the generic default for pure fixtures. */
  readonly groupReads?: RegistryGroupReads | undefined
}

export function viewOfSnapshot(
  snapshot: ControlSnapshot,
  query: Partial<RegistryViewQuery> & Pick<RegistryViewQuery, 'space' | 'kind'>,
  options: RegistryViewFixtureOptions = {},
): RegistryView {
  return projectRegistryView(
    {
      agents: snapshot.agents,
      aliasSnapshot: { models: snapshot.models, aliases: snapshot.aliases },
      registryLayers: snapshot.registryLayers,
      aliasDiagnostics: snapshot.aliasDiagnostics,
      ...(options.groupReads === undefined ? {} : { groupReads: options.groupReads }),
      scope: snapshot.scope,
      cwd: snapshot.scope.cwd,
    },
    { ...query, space: query.space, kind: query.kind },
    resolveExplicitObservation(options.observations, options.observedAt),
  )
}
