/**
 * Post-write prompt digest metadata (map #241, implementation #256).
 *
 * The write face never hashes written bytes itself: after a successful write
 * the control core invalidates the catalog registries and takes one
 * authoritative post-write read per successful target, projecting the
 * catalog's own prompt digests into `WriteReport.digests`. Only successful
 * targets are read (failed rows are omitted), entries are sorted by
 * `resourceId` ascending, and chunk lists are sorted by slot ascending.
 *
 * A read or digest failure is an explicit `WriteDigestError` (never a
 * partial digest list): the caller must not see a 200 response carrying
 * incomplete metadata. A model with no effective sysPrompt still gets an
 * entry (`entryETag: null`, `chunks: []`); an Agent with an empty body gets
 * its 0-byte chunk entry.
 */
import type {
  AgentRegistry,
  AliasRegistry,
  PromptChunkDigest,
  PromptDigests,
  WriteReportDigest,
} from '../../contract/index.ts'
import { errorMessage } from '../client-contract/client-errors.ts'
import type { RegistryEdit } from './registry-edit-contract.ts'
import type { ResourceWriteAuthority, WriteResult } from './write-contract.ts'

/** Explicit failure of a post-write digest read or recompute. */
export class WriteDigestError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WriteDigestError'
  }
}

/** One successful write target whose prompt digest must be read back. */
export type WriteDigestTarget =
  | { readonly kind: 'agent'; readonly name: string }
  | { readonly kind: 'model'; readonly name: string }

/** The catalog ports and scope used for the authoritative post-write read. */
export interface WriteDigestSource {
  readonly agentRegistry: AgentRegistry
  readonly aliasRegistry: AliasRegistry
  /** Walked project root; `undefined` means user-global only. */
  readonly projectRoot: string | undefined
}

/** Which registry edits affect an effective prompt (and thus produce a digest entry). */
const PROMPT_AFFECTING_EDIT_KINDS: { readonly [K in RegistryEdit['kind']]: boolean } = {
  setAvailable: false,
  setSysPrompt: true,
  setModelGroup: false,
  remapAlias: false,
  deleteAlias: false,
  deleteModel: false,
  addAlias: false,
  addModel: true,
}

/**
 * Digest targets of one registry edit. `setSysPrompt` and `addModel` affect
 * the model's prompt (including clearing it to the null-ETag boundary);
 * `deleteModel` has no tombstone, `setAvailable` / `setModelGroup` are not
 * prompt edits and alias edits carry no prompt digest.
 */
export function registryEditDigestTargets(edit: RegistryEdit): readonly WriteDigestTarget[] {
  if (!PROMPT_AFFECTING_EDIT_KINDS[edit.kind]) return []
  if (edit.kind === 'setSysPrompt' || edit.kind === 'addModel') {
    return [{ kind: 'model', name: edit.modelName }]
  }
  /* v8 ignore next -- guarded by PROMPT_AFFECTING_EDIT_KINDS above. */
  return []
}

function compareResourceId(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function chunkListOf(resourceId: string, digests: PromptDigests): readonly PromptChunkDigest[] {
  if (typeof digests.entryETag !== 'string' || digests.entryETag.length === 0) {
    throw new WriteDigestError(`post-write prompt digest is missing an entry ETag for ${resourceId}`)
  }
  if (!Array.isArray(digests.chunks) || digests.chunks.length === 0) {
    throw new WriteDigestError(`post-write prompt digest is missing chunks for ${resourceId}`)
  }
  const chunks: PromptChunkDigest[] = digests.chunks.map((chunk, index) => {
    if (
      typeof chunk !== 'object' || chunk === null
      || typeof chunk.slot !== 'number' || !Number.isInteger(chunk.slot) || chunk.slot < 0
      || typeof chunk.etag !== 'string' || chunk.etag.length === 0
    ) {
      throw new WriteDigestError(`post-write prompt digest chunk ${index} is malformed for ${resourceId}`)
    }
    return { slot: chunk.slot, etag: chunk.etag }
  })
  chunks.sort((left, right) => left.slot - right.slot)
  return chunks
}

function digestEntryOf(resourceId: WriteReportDigest['resourceId'], digests: PromptDigests | undefined): WriteReportDigest {
  if (digests === undefined) throw new WriteDigestError(`post-write prompt digest is missing for ${resourceId}`)
  return { resourceId, entryETag: digests.entryETag, chunks: chunkListOf(resourceId, digests) }
}

/**
 * Digest row of one authoritative post-write read (#293 / #307): agent and
 * prompt-affecting model targets derive both digests and the thin resource
 * representation from the same definition, so they cannot disagree.
 */
export function digestEntryOfAuthority(
  target: WriteDigestTarget,
  authority: ResourceWriteAuthority,
): WriteReportDigest {
  if (target.kind === 'agent') {
    if (authority.kind !== 'agent') {
      throw new WriteDigestError(`post-write prompt digest source mismatch for agent:${target.name}`)
    }
    return digestEntryOf(`agent:${target.name}` as const, authority.agent.digests)
  }
  if (authority.kind !== 'model') {
    throw new WriteDigestError(`post-write prompt digest source mismatch for model:${target.name}`)
  }
  const resourceId = `model:${target.name}` as const
  if (authority.model.sysPrompt === undefined || authority.model.sysPrompt === '') {
    return { resourceId, entryETag: null, chunks: [] }
  }
  return digestEntryOf(resourceId, authority.model.digests)
}

async function agentDigestOf(source: WriteDigestSource, name: string): Promise<WriteReportDigest> {
  const resourceId = `agent:${name}` as const
  let definition
  try {
    definition = await source.agentRegistry.get(name, { cwd: source.projectRoot })
  } catch (error) {
    throw new WriteDigestError(`post-write prompt digest read failed for ${resourceId}: ${errorMessage(error)}`, { cause: error })
  }
  if (definition === undefined) throw new WriteDigestError(`post-write prompt digest target is missing: ${resourceId}`)
  return digestEntryOf(resourceId, definition.digests)
}

async function modelDigestOf(source: WriteDigestSource, name: string): Promise<WriteReportDigest> {
  const resourceId = `model:${name}` as const
  let model
  try {
    model = await source.aliasRegistry.getModel(name, { cwd: source.projectRoot })
  } catch (error) {
    throw new WriteDigestError(`post-write prompt digest read failed for ${resourceId}: ${errorMessage(error)}`, { cause: error })
  }
  if (model === undefined) throw new WriteDigestError(`post-write prompt digest target is missing: ${resourceId}`)
  // Effective winner semantics: absent/empty sysPrompt is the null-ETag boundary.
  if (model.sysPrompt === undefined || model.sysPrompt === '') {
    return { resourceId, entryETag: null, chunks: [] }
  }
  return digestEntryOf(resourceId, model.digests)
}

/**
 * Read the authoritative digests of every unique successful target, sorted by
 * `resourceId` ascending. Duplicate targets collapse to one entry; failed
 * targets are the caller's responsibility to omit. Any read/digest failure
 * throws `WriteDigestError` and never returns a partial list.
 */
export async function computeWriteDigests(
  source: WriteDigestSource,
  targets: readonly WriteDigestTarget[],
): Promise<readonly WriteReportDigest[]> {
  const unique = new Map<string, WriteDigestTarget>()
  for (const target of targets) {
    const resourceId = `${target.kind}:${target.name}`
    if (!unique.has(resourceId)) unique.set(resourceId, target)
  }
  const ids = [...unique.keys()].sort(compareResourceId)
  const entries: WriteReportDigest[] = []
  for (const resourceId of ids) {
    const target = unique.get(resourceId)
    /* v8 ignore next -- the key came from the same map. */
    if (target === undefined) continue
    entries.push(target.kind === 'agent' ? await agentDigestOf(source, target.name) : await modelDigestOf(source, target.name))
  }
  return entries
}

/**
 * Digest targets of a commit plan's successful result rows. Rows and plan
 * entries are 1:1 by index (commitPlan preserves entry order); each successful
 * row maps to the Agent identity its plan entry carries. A mapping mismatch is
 * an internal error, never a silently omitted digest.
 */
export function commitDigestTargets(
  entries: readonly { readonly agentName?: string | undefined; readonly file: string }[],
  results: readonly WriteResult[],
): readonly WriteDigestTarget[] {
  const targets: WriteDigestTarget[] = []
  for (const [index, result] of results.entries()) {
    if (!result.ok) continue
    const entry = entries[index]
    if (entry === undefined || entry.file !== result.file || typeof entry.agentName !== 'string' || entry.agentName.length === 0) {
      throw new WriteDigestError(`post-write digest mapping failed for ${result.file}`)
    }
    targets.push({ kind: 'agent', name: entry.agentName })
  }
  return targets
}
