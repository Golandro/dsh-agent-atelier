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
  ControlClientOptions,
  ControlFinding,
  ModelResource,
} from '../../control/index.ts'
import type { AliasDefinition } from '../../contract/index.ts'

/** The pure data slices consumed by the advisor panel. */
export interface AdvisorData {
  readonly findings: readonly ControlFinding[]
  readonly assemblies: AssembliesPayload['assemblies']
  readonly models: readonly ModelResource[]
  readonly aliases: readonly AliasDefinition[]
}

/** On-demand advisor data read; rejects on transport / shape failures. */
export type AdvisorReadHandler = (signal: AbortSignal) => Promise<AdvisorData>

/** Structural slice of the optional diagnostic read port. */
interface DiagnosticReader {
  readFindings(options?: ControlClientOptions): Promise<{ readonly findings: readonly ControlFinding[] }>
  readAssemblies(options?: ControlClientOptions): Promise<{ readonly assemblies: AssembliesPayload['assemblies'] }>
  readModels(options?: ControlClientOptions): Promise<{ readonly models: readonly ModelResource[] }>
  readAliases(options?: ControlClientOptions): Promise<{ readonly aliases: readonly AliasDefinition[] }>
}

/** Whether the client exposes all four diagnostic read methods. */
export function hasDiagnosticRead(client: unknown): client is DiagnosticReader {
  if (client === null || typeof client !== 'object') return false
  const candidate = client as Record<string, unknown>
  return typeof candidate.readFindings === 'function'
    && typeof candidate.readAssemblies === 'function'
    && typeof candidate.readModels === 'function'
    && typeof candidate.readAliases === 'function'
}

/** Build the parallel advisor read handler bound to the current cwd. */
export function advisorReadHandlerOf(client: unknown, cwd: string | undefined): AdvisorReadHandler | undefined {
  if (!hasDiagnosticRead(client)) return undefined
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
