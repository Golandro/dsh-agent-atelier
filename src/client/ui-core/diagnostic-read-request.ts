/**
 * Diagnostic read wiring for the advisor panel (#274 / #279).
 *
 * The advisor panel is the only consumer of `/findings`, `/assemblies`,
 * `/models` and `/aliases`; the capabilities are read structurally from the
 * single control client (no extension of the frozen `ControlClient` member
 * table). One handler starts the four reads in parallel and returns the five
 * data slices the advisor consumes (agents come from the agent page's `/agents`
 * collection).
 */
import type {
  AgentResource,
  AssembliesPayload,
  ControlFinding,
  ModelResource,
} from '../../control/index.ts'
import type { AliasDefinition } from '../../contract/index.ts'
import { isDiagnosticReadCapable } from '../../control/client-contract/diagnostic-read-port.ts'

/** The pure data slices consumed by the advisor panel. */
export interface AdvisorData {
  readonly findings: readonly ControlFinding[]
  readonly assemblies: AssembliesPayload['assemblies']
  readonly models: readonly ModelResource[]
  readonly aliases: readonly AliasDefinition[]
}

/** On-demand advisor data read; rejects on transport / shape failures. */
export type AdvisorReadHandler = (signal: AbortSignal) => Promise<AdvisorData>

/** Whether the client exposes all four diagnostic read methods. */
export { isDiagnosticReadCapable as hasDiagnosticRead }

/** Build the parallel advisor read handler bound to the current cwd. */
export function advisorReadHandlerOf(client: unknown, cwd: string | undefined): AdvisorReadHandler | undefined {
  if (!isDiagnosticReadCapable(client)) return undefined
  const reader = client
  return async (signal) => {
    const call = { cwd, signal }
    const [findings, assemblies, models, aliases] = await Promise.all([
      reader.readFindings(call),
      reader.readAssemblies(call),
      reader.readModels(call),
      reader.readAliases(call),
    ])
    return {
      findings: findings.findings,
      assemblies: assemblies.assemblies,
      models: models.models,
      aliases: aliases.aliases,
    }
  }
}

/** Agent rows slice used by the advisor (re-exported with the data shape). */
export type AdvisorAgent = AgentResource
