/**
 * Server-side resource read projection (#292 §3 / #293 / #307).
 *
 * One thin projection entry for post-write resource representations: read the
 * authoritative AgentDefinition / ModelDefinition / alias definition (with the
 * same-generation agent diagnostics counts `/agents` uses) and project it
 * without reading file bodies, composing document blocks, or going through
 * agentDetail / modelDetail / listAliases. Pure DTO projection stays browser-
 * safe in `client-contract/read-resources.ts`; this module only owns the
 * server-side authoritative read seam and delegates to `agentResourceOf` /
 * `modelResourceOf` so DTO logic is never duplicated.
 */
import { errorMessage } from './client-contract/client-errors.ts'
import { agentResourceOf, modelResourceOf, ZERO_AGENT_DIAGNOSTICS } from './client-contract/read-resources.ts'
import { agentDiagnosticCountsOf } from './agent-diagnostics.ts'
import { requireStrictAgentDefinition } from './document/index.ts'

import type { AgentRegistry, AliasRegistry } from '../contract/index.ts'
import type {
  ResourceWriteAuthority,
  ResourceWriteRepresentation,
  WriteResourceTarget,
  WriteScopeSnapshot,
} from './write-kernel/index.ts'

/** Registry dependencies used by the authoritative post-write read. */
export interface ResourceProjectionDependencies {
  readonly agentRegistry: AgentRegistry
  readonly aliasRegistry: AliasRegistry
}

/**
 * Read the authoritative post-write inputs for one resource target. Every
 * failure is a plain internal error (never a domain 404): the write already
 * succeeded, so a missing/unreadable target is an internal inconsistency that
 * must surface as 500 `internal`.
 */
export async function readResourceWriteAuthority(
  dependencies: ResourceProjectionDependencies,
  target: WriteResourceTarget,
  scope: WriteScopeSnapshot,
  identity?: { readonly providerId: string; readonly origin: string } | undefined,
): Promise<ResourceWriteAuthority> {
  const cwd = scope.projectRoot ?? undefined
  if (target.kind === 'agent') {
    try {
      const [agents, aliasSnapshot, agentDiagnostics] = await Promise.all([
        dependencies.agentRegistry.list({ cwd }),
        dependencies.aliasRegistry.snapshot({ cwd }),
        dependencies.agentRegistry.diagnostics({ cwd }),
      ])
      const counts = agentDiagnosticCountsOf(agents, aliasSnapshot, agentDiagnostics)
      const agent = identity === undefined
        ? agents.find((candidate) => candidate.agentName === target.name)
        : requireStrictAgentDefinition(agents, {
          providerId: identity.providerId,
          origin: identity.origin,
          agentName: target.name,
        })
      if (agent === undefined) throw new Error(`target is missing: ${target.name}`)
      return {
        kind: 'agent',
        agent,
        counts: counts.get(agent.agentName) ?? ZERO_AGENT_DIAGNOSTICS,
      }
    } catch (error) {
      throw new Error(`post-write resource read failed for agent:${target.name}: ${errorMessage(error)}`, { cause: error })
    }
  }
  let snapshot
  try {
    snapshot = await dependencies.aliasRegistry.snapshot({ cwd })
  } catch (error) {
    throw new Error(`post-write resource read failed for ${target.kind}:${target.name}: ${errorMessage(error)}`, { cause: error })
  }
  if (target.kind === 'model') {
    const model = snapshot.models.find((candidate) => candidate.modelName === target.name)
    if (model === undefined) {
      throw new Error(`post-write resource read failed for model:${target.name}: target is missing`)
    }
    return { kind: 'model', model }
  }
  const alias = snapshot.aliases.find((candidate) => candidate.alias === target.name)
  if (alias === undefined) {
    throw new Error(`post-write resource read failed for alias:${target.name}: target is missing`)
  }
  return { kind: 'alias', alias }
}

/** Project one authoritative post-write read into the thin resource representation. */
export function projectResourceWriteRepresentation(authority: ResourceWriteAuthority): ResourceWriteRepresentation {
  if (authority.kind === 'agent') return agentResourceOf(authority.agent, authority.counts)
  if (authority.kind === 'model') return modelResourceOf(authority.model)
  return authority.alias
}
