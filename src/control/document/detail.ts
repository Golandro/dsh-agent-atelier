/**
 * Agent-detail document reads and same-source verification (#283 / #300).
 *
 * The parent detail combines the editor's raw block view with the registry's
 * summary metadata. To prove the digest preimage and the blocks come from the
 * same document snapshot, the read compares the catalog-parsed trimmed payload
 * of the raw bytes against the same-generation `AgentDefinition.body`
 * byte-for-byte. Control never re-hashes BLAKE3.
 *
 * On a mismatch (payload differs, parse problems, or an unterminated fence)
 * the scope is invalidated once through the caller's existing scope semantics
 * (project root, or `''` for user-global), the whole same-generation input read
 * (agents + alias snapshot + diagnostics counts) and file read run once more,
 * and the identity is relocated. A second mismatch throws an explicit internal
 * error instead of mixing generations; there is no second retry and no watcher.
 *
 * Boundary: a mismatch check proves digest-preimage identity, not whole-file
 * metadata freshness. External frontmatter-only edits whose trimmed payload is
 * unchanged may leave metadata behind the freshly read blocks until an explicit
 * invalidate / write / provider change / restart; that boundary is deliberate.
 */
import { parseAgentDocument, splitAgentFence } from '../../catalog/index.ts'

import type { AgentDefinition } from '../../contract/index.ts'
import type { AgentDiagnosticsCounts, AgentResource } from '../client-contract/read-resources.ts'
import { composeAgentDocument } from './compose.ts'
import { DocumentContractError } from './errors.ts'
import type { AgentDetailPayload, ComposedAgentDocument } from './types.ts'

/** Minimal file-read port needed by stored-document composition. */
export interface AgentDocumentFileSource {
  readTextFile(path: string): Promise<string | undefined>
}

/** Same-generation agent inputs plus diagnostics counts (core keeps the read orchestration). */
export interface AgentResourceReadInputs {
  readonly agents: readonly AgentDefinition[]
  readonly counts: ReadonlyMap<string, AgentDiagnosticsCounts>
}

/** Strict identity of one agent resource read. */
export interface AgentDocumentIdentity {
  readonly providerId: string
  readonly origin: string
  readonly agentName: string
}

/** Why one raw file read disagrees with the same-generation agent definition. */
export type AgentDocumentSourceMismatch =
  | { readonly kind: 'unterminated-fence' }
  | { readonly kind: 'parse-problems'; readonly problems: readonly string[] }
  | { readonly kind: 'payload-mismatch'; readonly expected: string; readonly actual: string }

/** Core-supplied orchestration ports; the document deep module owns the document rules. */
export interface AgentDetailReadContext {
  readonly cwd: string | null
  readonly scope: { readonly cwd: string | null; readonly projectRoot: string | null }
  readonly fileSystem: AgentDocumentFileSource
  /** Whole same-generation input read (agents + alias snapshot + diagnostics counts). */
  readonly readInputs: () => Promise<AgentResourceReadInputs>
  /** Core's existing scope invalidation semantics (projectRoot null -> user-global `''`). */
  readonly invalidateScope: () => void | Promise<void>
  /** Shared read-resource projection for the same-generation agent + counts. */
  readonly resourceOf: (agent: AgentDefinition, counts: AgentDiagnosticsCounts | undefined) => AgentResource
  /** Caller-owned not-found error (keeps document independent of client-errors runtime). */
  readonly notFound: (message: string) => Error
}

/**
 * Compare the raw file bytes with the same-generation definition's body using
 * catalog's own trim rule. Returns `undefined` only when the digest preimage
 * matches and parsing produced no problems.
 */
export function agentDocumentSourceMismatch(
  baseText: string,
  definition: AgentDefinition,
): AgentDocumentSourceMismatch | undefined {
  const fence = splitAgentFence(baseText)
  if (fence.kind === 'unterminated') return { kind: 'unterminated-fence' }
  const parsed = parseAgentDocument(baseText)
  if (parsed.frontmatter.problems.length > 0) {
    return { kind: 'parse-problems', problems: parsed.frontmatter.problems }
  }
  if (parsed.body !== definition.body) {
    return { kind: 'payload-mismatch', expected: definition.body, actual: parsed.body }
  }
  return undefined
}

interface StoredAgentDocument {
  readonly baseText: string
  readonly document: ComposedAgentDocument
}

/** Read the stored bytes and compose them once; missing bytes stay a hard error. */
async function readStoredAgentDocument(
  fileSystem: AgentDocumentFileSource,
  definition: AgentDefinition,
): Promise<StoredAgentDocument> {
  const baseText = await fileSystem.readTextFile(definition.path)
  if (baseText === undefined) throw new Error(`agent document is unreadable: ${definition.path}`)
  return { baseText, document: composeAgentDocument(definition, baseText) }
}

/** Read and compose one stored agent document; missing bytes stay a hard error. */
export async function composeStoredAgentDocument(
  fileSystem: AgentDocumentFileSource,
  definition: AgentDefinition,
): Promise<ComposedAgentDocument> {
  return (await readStoredAgentDocument(fileSystem, definition)).document
}

interface AgentDetailAttempt {
  readonly agent: AgentDefinition
  readonly counts: AgentDiagnosticsCounts | undefined
  readonly document: ComposedAgentDocument
  readonly mismatch: AgentDocumentSourceMismatch | undefined
}

async function readDetailAttempt(
  identity: AgentDocumentIdentity,
  context: AgentDetailReadContext,
): Promise<AgentDetailAttempt> {
  const { agents, counts } = await context.readInputs()
  const agent = agents.find((candidate) => (
    candidate.providerId === identity.providerId
    && candidate.origin === identity.origin
    && candidate.agentName === identity.agentName
  ))
  if (agent === undefined) {
    throw context.notFound(`unknown agent resource: ${identity.providerId}/${identity.origin}/${identity.agentName}`)
  }
  const { baseText, document } = await readStoredAgentDocument(context.fileSystem, agent)
  return {
    agent,
    counts: counts.get(agent.agentName),
    document,
    mismatch: agentDocumentSourceMismatch(baseText, agent),
  }
}

function mismatchMessage(identity: AgentDocumentIdentity, agent: AgentDefinition, mismatch: AgentDocumentSourceMismatch): string {
  const resource = `${identity.providerId}/${identity.origin}/${identity.agentName}`
  if (mismatch.kind === 'unterminated-fence') {
    return `agent document source mismatch for ${resource} at ${agent.path}: unterminated frontmatter fence`
  }
  if (mismatch.kind === 'parse-problems') {
    return `agent document source mismatch for ${resource} at ${agent.path}: frontmatter problems: ${mismatch.problems.join('; ')}`
  }
  return `agent document source mismatch for ${resource} at ${agent.path}: parsed payload differs from the registered agent body`
}

function detailPayloadOf(attempt: AgentDetailAttempt, context: AgentDetailReadContext): AgentDetailPayload {
  return {
    cwd: context.cwd,
    scope: context.scope,
    ...context.resourceOf(attempt.agent, attempt.counts),
    framing: attempt.document.framing,
    blocks: attempt.document.blocks,
  }
}

/**
 * Read one parent detail payload with the same-source check. A single mismatch
 * invalidates the scope once and retries the whole same-generation read + file
 * read; a second mismatch throws an internal contract error.
 */
export async function readAgentDetail(
  identity: AgentDocumentIdentity,
  context: AgentDetailReadContext,
): Promise<AgentDetailPayload> {
  const first = await readDetailAttempt(identity, context)
  if (first.mismatch === undefined) return detailPayloadOf(first, context)

  await context.invalidateScope()
  const retry = await readDetailAttempt(identity, context)
  if (retry.mismatch !== undefined) {
    throw new DocumentContractError(mismatchMessage(identity, retry.agent, retry.mismatch))
  }
  return detailPayloadOf(retry, context)
}
