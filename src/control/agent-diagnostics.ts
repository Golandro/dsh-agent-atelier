/**
 * Pure agent-diagnostic classification and per-agent counts (#278).
 *
 * One rule set backs both the full `/findings` projection and the lightweight
 * `diagnostics: { errors, hints }` counts on `/agents` rows and details. Only
 * `agent-scan` and `cross-layer` findings with an `agentName` are attributable;
 * `registry-layer` findings and findings without an `agentName` are never
 * counted. Advisory scan codes are hints, every other scan code is an error;
 * cross-layer findings follow their own `severity`.
 */
import { inspectAliasRegistry } from '../catalog/index.ts'
import type {
  AgentDefinition,
  AgentDiagnostic,
  AgentDiagnosticCode,
  AliasDiagnostic,
  AliasRegistrySnapshot,
} from '../contract/index.ts'
import type { AgentDiagnosticsCounts } from './client-contract/read-resources.ts'
import type { ControlFinding } from './client-contract/read-contract.ts'

/** Scan diagnostic codes that flag a still-usable agent; classified as hints. */
const ADVISORY_AGENT_SCAN_CODES: ReadonlySet<AgentDiagnosticCode> = new Set<AgentDiagnosticCode>([
  'unexpected-id',
  'no-model-order',
])

/** The single normalized findings projection shared by `/findings` and snapshot reads. */
export function controlFindingsOf(
  agents: readonly AgentDefinition[],
  aliasSnapshot: AliasRegistrySnapshot,
  agentDiagnostics: readonly AgentDiagnostic[],
  aliasDiagnostics: readonly AliasDiagnostic[],
): ControlFinding[] {
  return [
    ...agentDiagnostics.map((diagnostic) => ({ origin: 'agent-scan' as const, diagnostic })),
    ...aliasDiagnostics.map((diagnostic) => ({ origin: 'registry-layer' as const, diagnostic })),
    ...inspectAliasRegistry(aliasSnapshot, agents).map((finding) => ({ origin: 'cross-layer' as const, finding })),
  ]
}

interface AttributedFinding {
  readonly agentName: string
  readonly severity: 'error' | 'hint'
}

/** One finding's agent attribution and severity bucket, or `undefined` when not counted. */
function attributedFindingOf(entry: ControlFinding): AttributedFinding | undefined {
  if (entry.origin === 'cross-layer') {
    const { finding } = entry
    if (finding.agentName === undefined) return undefined
    return { agentName: finding.agentName, severity: finding.severity === 'error' ? 'error' : 'hint' }
  }
  if (entry.origin === 'agent-scan') {
    const { diagnostic } = entry
    if (diagnostic.agentName === undefined) return undefined
    return {
      agentName: diagnostic.agentName,
      severity: ADVISORY_AGENT_SCAN_CODES.has(diagnostic.code) ? 'hint' : 'error',
    }
  }
  return undefined
}

/** Per-agent diagnostic counts derived from the same findings rules; no finding detail escapes. */
export function agentDiagnosticCountsOf(
  agents: readonly AgentDefinition[],
  aliasSnapshot: AliasRegistrySnapshot,
  agentDiagnostics: readonly AgentDiagnostic[],
): ReadonlyMap<string, AgentDiagnosticsCounts> {
  const counts = new Map<string, { errors: number; hints: number }>()
  for (const entry of controlFindingsOf(agents, aliasSnapshot, agentDiagnostics, [])) {
    const attributed = attributedFindingOf(entry)
    if (attributed === undefined) continue
    let current = counts.get(attributed.agentName)
    if (current === undefined) {
      current = { errors: 0, hints: 0 }
      counts.set(attributed.agentName, current)
    }
    if (attributed.severity === 'error') current.errors += 1
    else current.hints += 1
  }
  return counts
}
