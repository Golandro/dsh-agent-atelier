/**
 * Test-only DTO fixture helper: build a PromptLineageView from an existing
 * ControlSnapshot through the real control projection (never a second card
 * derivation). UI tests pass the DTO where the pages now consume server facts.
 */
import { projectPromptLineage } from '../../src/control/prompt-lineage.ts'

import type { ControlSnapshot, PromptLineageView } from '../../src/control/index.ts'

export function lineageOfSnapshot(snapshot: ControlSnapshot): PromptLineageView {
  return projectPromptLineage({
    agents: snapshot.agents,
    aliasSnapshot: { models: snapshot.models, aliases: snapshot.aliases },
    registryLayers: snapshot.registryLayers,
    aliasDiagnostics: snapshot.aliasDiagnostics,
    scope: snapshot.scope,
    cwd: snapshot.scope.cwd,
  })
}
