/**
 * Test-only builder for the new read-resource responses that compose a legacy
 * `ControlSnapshot` over HTTP/RPC (#255). The shapes mirror the server payloads
 * without bodies/sysPrompt; snapshot composition recovers the prompt text from
 * prompt-lineage and the digest metadata from the resource headers.
 */
import type { AgentDefinition, ModelDefinition } from '../../src/contract/index.ts'
import type { ControlSnapshot } from '../../src/control/index.ts'

const FALLBACK_AGENT_ETAG = 'b3s:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

function agentResourceOf(agent: ControlSnapshot['agents'][number]): Record<string, unknown> {
  const { body: _body, digests, ...metadata } = agent as AgentDefinition
  return {
    ...metadata,
    entryETag: digests?.entryETag ?? FALLBACK_AGENT_ETAG,
    chunks: digests?.chunks ?? [],
  }
}

function modelResourceOf(model: ModelDefinition): Record<string, unknown> {
  const { sysPrompt: _sysPrompt, digests, ...metadata } = model
  return {
    ...metadata,
    entryETag: digests?.entryETag ?? null,
    chunks: digests?.chunks ?? [],
  }
}

export function snapshotReadPayloads(snapshot: ControlSnapshot): Record<string, unknown> {
  const { scope } = snapshot
  const cwd = scope.cwd
  return {
    '/agent-atelier/state': { cwd, scope },
    '/agent-atelier/agents': { cwd, scope, agents: snapshot.agents.map(agentResourceOf) },
    '/agent-atelier/models': { cwd, scope, models: snapshot.models.map(modelResourceOf) },
    '/agent-atelier/aliases': { cwd, scope, aliases: snapshot.aliases },
    '/agent-atelier/findings': {
      cwd,
      scope,
      agentDiagnostics: snapshot.agentDiagnostics,
      aliasDiagnostics: snapshot.aliasDiagnostics,
      findings: snapshot.findings,
    },
    '/agent-atelier/assemblies': { cwd, scope, assemblies: snapshot.assemblies },
    '/agent-atelier/registry-layers': { cwd, scope, registryLayers: snapshot.registryLayers },
    '/agent-atelier/prompt-lineage': {
      cwd,
      scope,
      layers: [],
      models: snapshot.models.map((model) => ({ name: model.modelName, sysPrompt: model.sysPrompt })),
    },
  }
}
