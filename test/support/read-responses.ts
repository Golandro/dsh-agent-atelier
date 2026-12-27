/**
 * Test-only builder for the new read-resource responses that compose a legacy
 * `ControlSnapshot` over HTTP/RPC (#255). The shapes mirror the server payloads
 * without bodies/sysPrompt; snapshot composition recovers the prompt text from
 * prompt-lineage and the digest metadata from the resource headers.
 */
import type { AgentDefinition, ModelDefinition } from '../../src/contract/index.ts'
import type { AgentDiagnosticsCounts, AgentResource, ControlSnapshot, ModelResource } from '../../src/control/index.ts'

const FALLBACK_AGENT_ETAG = 'b3s:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

function diagnosticsOf(snapshot: ControlSnapshot, agentName: string): AgentDiagnosticsCounts {
  let errors = 0
  let hints = 0
  for (const entry of snapshot.findings) {
    if (entry.origin === 'cross-layer') {
      if (entry.finding.agentName !== agentName) continue
      if (entry.finding.severity === 'error') errors += 1
      else hints += 1
    } else if (entry.origin === 'agent-scan') {
      if (entry.diagnostic.agentName !== agentName) continue
      if (entry.diagnostic.code === 'unexpected-id' || entry.diagnostic.code === 'no-model-order') hints += 1
      else errors += 1
    }
  }
  return { errors, hints }
}

export function agentResourceFrom(
  agent: AgentDefinition,
  diagnostics: AgentDiagnosticsCounts = { errors: 0, hints: 0 },
): AgentResource {
  const { body: _body, digests, ...metadata } = agent
  return {
    ...metadata,
    entryETag: digests?.entryETag ?? FALLBACK_AGENT_ETAG,
    chunks: digests?.chunks ?? [],
    diagnostics,
  }
}

export function modelResourceFrom(model: ModelDefinition): ModelResource {
  const { sysPrompt: _sysPrompt, digests, ...metadata } = model
  return {
    ...metadata,
    entryETag: digests?.entryETag ?? null,
    chunks: digests?.chunks ?? [],
  }
}

function agentPayloadOf(snapshot: ControlSnapshot, agent: ControlSnapshot['agents'][number]): Record<string, unknown> {
  const { body: _body, digests, ...metadata } = agent as AgentDefinition
  return {
    ...metadata,
    entryETag: digests?.entryETag ?? FALLBACK_AGENT_ETAG,
    chunks: digests?.chunks ?? [],
    diagnostics: diagnosticsOf(snapshot, agent.agentName),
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
    '/agent-atelier/agents': { cwd, scope, agents: snapshot.agents.map((agent) => agentPayloadOf(snapshot, agent)) },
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
