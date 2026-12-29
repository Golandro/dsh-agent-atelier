/**
 * The agent list's single query evaluator (ticket 11): the view's filter and
 * sort configuration compiles into one {@link AgentListQuery} and this module
 * is the only place that interprets it — the same rows a test asserts are the
 * rows the table renders.
 *
 * Since #302 the query options and the list row model live here with their
 * evaluator; the old parent aggregate types module no longer owns them.
 *
 * Issue weights follow the prototype's formula (`errors * 10 + hints`), which
 * used to be rewritten inline by the list it now serves.
 */
import { AGENT_SOURCE_RANK } from '../../contract/index.ts'
import type { AgentSource } from '../../contract/index.ts'
import type { AgentDiagnosticsCounts, AgentResource } from './read-resources.ts'

/** Query options of the agent list; the view's filter/sort config compiles into it. */
export interface AgentListQuery {
  /** Which discovery root layer to show; `undefined` shows all. */
  readonly layer?: 'project' | 'user' | 'bundled' | undefined
  /** Case-insensitive haystack over agent name, display name and description. */
  readonly text?: string | undefined
  /** Only rows with at least one error or hint. */
  readonly onlyIssues?: boolean | undefined
  /** Row order; `undefined` sorts by name. */
  readonly sort?: 'name' | 'layer' | 'issues' | 'models' | undefined
  /** Sort direction; `undefined` is ascending. */
  readonly direction?: 'asc' | 'desc' | undefined
}

/** One list row: the agent plus its issue counts (hints weigh less than errors). */
export interface AgentRow {
  readonly agent: AgentResource
  /** Server-side lightweight counts taken straight from `agent.diagnostics` (#275). */
  readonly diagnostics: AgentDiagnosticsCounts
}

/**
 * The layer rank the `layer` axis sorts by: the one contract table (簇 F),
 * exposed through the evaluator so the client list never carries its own copy.
 */
export function layerRankOf(source: AgentSource): number {
  return AGENT_SOURCE_RANK[source]
}

/** Evaluate one query against the rows: filter first, then sort. Stable on ties. */
export function evaluateAgentQuery(rows: readonly AgentRow[], query: AgentListQuery): readonly AgentRow[] {
  let result = rows
  if (query.layer !== undefined) result = result.filter((row) => layerOf(row.agent.source) === query.layer)
  const text = query.text?.trim().toLowerCase() ?? ''
  if (text !== '') result = result.filter((row) => haystack(row.agent).includes(text))
  if (query.onlyIssues === true) result = result.filter((row) => row.diagnostics.errors + row.diagnostics.hints > 0)
  const direction = query.direction === 'desc' ? -1 : 1
  const sort = query.sort ?? 'name'
  return [...result].sort((left, right) => {
    const bySort = compareBySort(sort, left, right) * direction
    if (bySort !== 0) return bySort
    return left.agent.agentName.localeCompare(right.agent.agentName)
  })
}

/** Compare two rows on the requested axis. */
function compareBySort(sort: NonNullable<AgentListQuery['sort']>, left: AgentRow, right: AgentRow): number {
  switch (sort) {
    case 'name':
      return left.agent.agentName.localeCompare(right.agent.agentName)
    case 'layer':
      return layerRankOf(left.agent.source) - layerRankOf(right.agent.source)
    case 'issues':
      return issueWeight(left) - issueWeight(right)
    case 'models':
      return chainSize(left.agent) - chainSize(right.agent)
  }
}

/** `errors` weigh ten hints: the formula the prototype's list used. */
function issueWeight(row: AgentRow): number {
  return row.diagnostics.errors * 10 + row.diagnostics.hints
}

/** Size of the agent's model chain: the alias order plus the legacy chain. */
function chainSize(agent: AgentResource): number {
  return (agent.modelOrder?.length ?? 0) + (agent.model?.length ?? 0)
}

/** Which list layer a discovery root belongs to. */
function layerOf(source: AgentSource): NonNullable<AgentListQuery['layer']> {
  if (source.startsWith('project')) return 'project'
  if (source.startsWith('user')) return 'user'
  return 'bundled'
}

/** The lowercase haystack a text filter matches against. */
function haystack(agent: AgentResource): string {
  return `${agent.agentName}\n${agent.name}\n${agent.description}`.toLowerCase()
}
