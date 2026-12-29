/**
 * The write path (ticket 11): planning is a pure function from a composed
 * document plus edits to per-file write plans and rejections; committing is
 * atomic — temp file in the target directory, rename over the target,
 * post-write re-read — and never throws.
 *
 * Each accepted edit is validated as it is applied: the assembled document
 * must still parse, and an edit that breaks it is rolled back and rejected
 * instead of poisoning the rest. The plan entry carries the document text it
 * was planned against (`baseText`), so commit can refuse to overwrite a file
 * that changed on disk since it was composed.
 */
import { dirname } from 'node:path'

import { parseAgentDocument, readRegistryLayer } from '../../catalog/index.ts'

import type { ControlFileSystem } from '../../catalog/index.ts'
import { errorMessage } from '../client-contract/client-errors.ts'
import { applyFrontmatterField, assembleAgentDocument } from '../document/index.ts'
import type { DiagnosticParams, WriteDiagnosticKey } from '../../contract/index.ts'
import type { DocumentEdit } from '../document/index.ts'
import type {
  WritePlan,
  WritePlanEntry,
  WriteRejection,
  WriteRejectionCode,
  WriteResult,
} from './write-contract.ts'
import type { BlockId, ComposedAgentDocument } from '../document/index.ts'

/**
 * Plan the writes for one composed document's edits — sync and pure: no I/O,
 * same inputs, same plan.
 *
 * Rejections are per edit (indexed into the caller's list); an edit the
 * document cannot absorb is refused without affecting the others. A net-zero
 * edit produces neither an entry nor a rejection.
 */
export function planDocumentEdits(doc: ComposedAgentDocument, edits: readonly DocumentEdit[]): WritePlan {
  const entries: WritePlanEntry[] = []
  const rejections: WriteRejection[] = []
  const accepted: number[] = []
  let frontmatterText = doc.frontmatterText
  let bodyText = doc.bodyText
  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index]
    if (edit === undefined) break
    /**
     * 一条拒绝：文案 + 键 + 参数三件同源。
     *
     * 文案参数**仍然叫 `message`**：守卫按本地函数的参数名判输出位，改名会让这
     * 三个调用点从基线里消失——而 ADR-0010 说 `message` 是**永久保留**的，把
     * 它藏出守卫视野等于让后续新增文案也不进闸门。服务端翼的计数因此不因本票
     * 下降，这是设计，不是漏做。
     */
    const reject = (code: WriteRejectionCode, messageKey: WriteDiagnosticKey, params: DiagnosticParams, message: string): void => {
      rejections.push({ code, message, messageKey, params, editIndex: index, file: doc.path })
    }
    if (edit.agentName !== doc.agentName) {
      reject(
        'unknown-agent',
        'diagnostic.write.unknownAgent.agentMismatch',
        { editAgent: edit.agentName, documentAgent: doc.agentName },
        `edit names agent "${edit.agentName}" but the document is "${doc.agentName}"`,
      )
      continue
    }
    const previousFrontmatter = frontmatterText
    const previousBody = bodyText
    if (edit.kind === 'setBlockText') {
      if (edit.blockId === 'frontmatter') {
        if (doc.framing.kind === 'plain') {
          reject(
            'unknown-block',
            'diagnostic.write.unknownBlock.noFrontmatterBlock',
            { agentName: doc.agentName },
            `document "${doc.agentName}" has no frontmatter block to set`,
          )
          continue
        }
        // Keep the fenced invariant: non-empty frontmatter text ends with its newline.
        const next = edit.text === '' || edit.text.endsWith('\n') ? edit.text : `${edit.text}\n`
        if (next !== frontmatterText) frontmatterText = next
      } else if (edit.text !== bodyText) {
        bodyText = edit.text
      }
    } else {
      const applied = applyFrontmatterField(frontmatterText, edit.field, edit.value)
      if (!applied.ok) {
        // The field compiler owns the skeleton and its params; this layer only
        // carries them onto the wire, so the two can never describe different
        // failures.
        rejections.push({
          code: 'invalid-field',
          message: applied.reason,
          ...(applied.messageKey === undefined ? {} : { messageKey: applied.messageKey }),
          ...(applied.params === undefined ? {} : { params: applied.params }),
          editIndex: index,
          file: doc.path,
        })
        continue
      }
      if (applied.text !== frontmatterText) frontmatterText = applied.text
    }
    const content = assembleAgentDocument(doc, frontmatterText, bodyText)
    const problems = parseAgentDocument(content).frontmatter.problems
    if (problems.length > 0) {
      frontmatterText = previousFrontmatter
      bodyText = previousBody
      // 不键化：`problems.join('; ')` 是文档原文的拼接（闭集里是 `never`）。
      rejections.push({ code: 'unparseable-frontmatter', message: problems.join('; '), editIndex: index, file: doc.path })
      continue
    }
    accepted.push(index)
  }
  if (accepted.length > 0) {
    const content = assembleAgentDocument(doc, frontmatterText, bodyText)
    if (content !== doc.baseText) {
      const blockIds: BlockId[] = []
      if (frontmatterText !== doc.frontmatterText) blockIds.push('frontmatter')
      if (bodyText !== doc.bodyText) blockIds.push('prose')
      entries.push({
        agentName: doc.agentName,
        resourceKind: 'agent',
        resourceName: doc.agentName,
        file: doc.path,
        content,
        blockIds,
        baseText: doc.baseText,
        editIndices: accepted,
      })
    }
  }
  return { entries, rejections }
}

/**
 * Commit a plan: per entry, pre-validate, refuse an overwritten change, then
 * write atomically. Every outcome is a result row; this never throws.
 */
export async function commitPlan(plan: WritePlan, fileSystem: ControlFileSystem): Promise<{ readonly results: readonly WriteResult[] }> {
  const results: WriteResult[] = []
  for (const entry of plan.entries) {
    results.push(await commitEntry(entry, fileSystem))
  }
  return { results }
}

/** Commit one planned file. */
async function commitEntry(entry: WritePlanEntry, fileSystem: ControlFileSystem): Promise<WriteResult> {
  // Defensive re-validation: the plan is pure data and may have travelled.
  const validity = validateEntryContent(entry)
  if (validity !== undefined) return rowWithIndices({ ok: false, file: entry.file, code: 'invalid-content', message: validity }, entry.editIndices)
  if (entry.content === entry.baseText) {
    return rowWithIndices({ ok: true, file: entry.file, unchanged: true }, entry.editIndices)
  }
  try {
    const diskText = await fileSystem.readTextFile(entry.file)
    if (diskText === undefined && entry.createFile !== true) {
      return rowWithIndices({
        ok: false,
        file: entry.file,
        code: 'not-found',
        message: `file disappeared since it was composed: ${entry.file}`,
        messageKey: 'diagnostic.write.notFound.fileDisappeared',
        params: { file: entry.file },
      }, entry.editIndices)
    }
    if (diskText !== undefined && diskText !== entry.baseText && diskText !== entry.content) {
      return rowWithIndices({
        ok: false,
        file: entry.file,
        code: 'conflict',
        message: `file changed on disk since it was composed: ${entry.file}`,
        messageKey: 'diagnostic.write.conflict.changedOnDisk',
        params: { file: entry.file },
      }, entry.editIndices)
    }
  } catch (error) {
    return rowWithIndices({ ok: false, file: entry.file, code: 'io-error', message: errorMessage(error) }, entry.editIndices)
  }
  return rowWithIndices(await atomicWriteFile(entry.file, entry.content, fileSystem), entry.editIndices)
}

/** Revalidate one planned file's content against the parser its resource owns. */
function validateEntryContent(entry: WritePlanEntry): string | undefined {
  if (entry.resourceKind === 'model' || entry.resourceKind === 'alias') {
    const layer = readRegistryLayer(entry.content)
    return layer.ok ? undefined : layer.failures.map((failure) => failure.message).join('; ')
  }
  const problems = parseAgentDocument(entry.content).frontmatter.problems
  return problems.length > 0 ? problems.join('; ') : undefined
}

/** Stamp a result row with its originating edit indices when the plan carried them. */
function rowWithIndices(row: WriteResult, editIndices: readonly number[] | undefined): WriteResult {
  if (editIndices === undefined) return row
  return { ...row, editIndices }
}

/**
 * Atomic replace: create a temp file in the target directory, rename it over
 * the target, then re-read to confirm. The temp file is cleaned up when the
 * write fails partway.
 */
export async function atomicWriteFile(file: string, content: string, fileSystem: ControlFileSystem): Promise<WriteResult> {
  const directory = dirname(file)
  let tempPath: string | undefined
  try {
    await fileSystem.ensureDirectory(directory)
    tempPath = await fileSystem.writeNewFile(directory, content, 0o600)
    await fileSystem.renameFile(tempPath, file)
  } catch (error) {
    if (tempPath !== undefined) await fileSystem.removeFile(tempPath).catch(() => {})
    return { ok: false, file, code: 'io-error', message: errorMessage(error) }
  }
  let written: string | undefined
  try {
    written = await fileSystem.readTextFile(file)
  } catch (error) {
    return { ok: false, file, code: 'io-error', message: errorMessage(error) }
  }
  if (written !== content) {
    return { ok: false, file, code: 'io-error', message: `post-write verification failed: ${file}` }
  }
  return { ok: true, file }
}

/**
 * Public generic prepared-file commit used by the parent generic policy
 * manager (#306). The low-level atomicWriteFile stays an internal seam
 * (only deep-importable by the kernel internal test); this named operation is
 * the only public path that writes a prepared file outside a WritePlan.
 */
export async function writePreparedFile(
  file: string,
  content: string,
  fileSystem: ControlFileSystem,
): Promise<WriteResult> {
  return await atomicWriteFile(file, content, fileSystem)
}
