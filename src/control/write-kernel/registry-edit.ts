/**
 * Registry tuning edits (#177/#226/#228/#259): the pure virtual-state planner
 * shared by the model-entry and alias resource adapters.
 *
 * The caller hands in one read set (every layer file's raw text/existence, plus
 * the catalog snapshot used for built-in/read-only entries and stale-layer
 * fallbacks) and the ordered edit list. Planning is pure: every edit is
 * evaluated in input order against the virtual layer state, a refused edit is
 * rolled back alone while later edits continue, and accepted edits on the same
 * layer merge into one `WritePlanEntry` (single atomic write, baseText precheck).
 * Edits that leave the final layer text equal to the planned base are net zero
 * and reported as unchanged targets instead of write entries.
 */
import { DEFAULT_ALIAS_NAME, readRegistryLayer } from '../../catalog/index.ts'
import { blockEnd, indentOf, KEY_NAME_RE, splitKeyLine } from '../../yaml/index.ts'

import type {
  AliasDeclaration,
  AliasDefinition,
  AliasRegistryLayerSource,
  DiagnosticParams,
  ModelDeclaration,
  ModelDefinition,
  WriteDiagnosticKey,
} from '../../contract/index.ts'
import { InvalidWriteRequestError } from '../client-contract/client-errors.ts'
import { serializeFrontmatterScalar } from '../document/index.ts'
import { groupKeyProblem } from './group-key.ts'
import { modelLandingOf } from './model-entry.ts'
import type { RegistryEdit } from './registry-edit-contract.ts'
import type { WritePlanEntry, WriteRejection, WriteRejectionCode } from './write-contract.ts'

/** One registry layer as the read step saw it (raw bytes, not parsed declarations). */
export interface RegistryLayerReadState {
  readonly source: AliasRegistryLayerSource
  readonly path: string
  readonly exists: boolean
  readonly text: string | undefined
  readonly readError: string | undefined
}

/** Inputs of one pure registry resource plan. */
export interface RegistryWriteReadSet {
  readonly kind: 'model' | 'alias'
  readonly name: string
  readonly scope: { readonly cwd: string | null; readonly projectRoot: string | null }
  readonly layers: readonly RegistryLayerReadState[]
  /** Initial catalog snapshot: built-in entries and stale-layer fallbacks only. */
  readonly snapshotModels: readonly ModelDefinition[]
  readonly snapshotAliases: readonly AliasDefinition[]
}

/** One target file whose edits left it byte-identical to its planned base. */
export interface RegistryUnchangedFile {
  readonly file: string
  readonly editIndices: readonly number[]
}

/** Pure plan plus net-zero targets the kernel reports as `unchanged: true`. */
export interface RegistryPlanOutcome {
  readonly entries: readonly WritePlanEntry[]
  readonly rejections: readonly WriteRejection[]
  readonly unchanged: readonly RegistryUnchangedFile[]
}

/** Legacy adapters keep unknown-target entries as `not-found` rejections; the new resource reader refuses them. */
export interface PlanRegistryOptions {
  readonly allowUnknownResource?: boolean | undefined
}

interface ParsedLayer {
  readonly models: readonly ModelDeclaration[]
  readonly aliases: readonly AliasDeclaration[]
}

interface VirtualLayer {
  readonly source: AliasRegistryLayerSource
  readonly path: string
  readonly initialText: string | undefined
  readonly readError: string | undefined
  exists: boolean
  text: string | undefined
  parseOk: boolean
  parseFailure: string | undefined
  edited: boolean
  models: readonly ModelDeclaration[]
  aliases: readonly AliasDeclaration[]
}

function parseLayerText(text: string | undefined): { readonly ok: true; readonly data: ParsedLayer } | { readonly ok: false; readonly reason: string } {
  if (text === undefined) return { ok: true, data: { models: [], aliases: [] } }
  const read = readRegistryLayer(text)
  return read.ok ? { ok: true, data: read.data } : { ok: false, reason: describeRead(read) }
}

function describeRead(read: { readonly failures: readonly { readonly message: string }[] }): string {
  return read.failures.map((failure) => failure.message).join('; ')
}

interface LayerRefusal {
  readonly code: 'invalid-content' | 'io-error'
  readonly message: string
  readonly file: string
}

function layerEditable(layer: VirtualLayer): LayerRefusal | undefined {
  if (layer.readError !== undefined) return { code: 'io-error', message: layer.readError, file: layer.path }
  if (!layer.parseOk) {
    return {
      code: 'invalid-content',
      message: `layer file does not parse, refusing to edit it: ${layer.path}: ${layer.parseFailure ?? ''}`,
      file: layer.path,
    }
  }
  return undefined
}

function keyedRejection(
  code: WriteRejectionCode,
  editIndex: number,
  message: string,
  messageKey: WriteDiagnosticKey,
  params: DiagnosticParams,
  file?: string,
): WriteRejection {
  return { code, message, editIndex, messageKey, params, ...(file === undefined ? {} : { file }) }
}

function unkeyedRejection(code: WriteRejectionCode, editIndex: number, message: string, file?: string): WriteRejection {
  return { code, message, editIndex, ...(file === undefined ? {} : { file }) }
}

/** Plan one model-entry or alias resource across ordered edits in virtual layer state. */
export function planRegistryResource(
  readSet: RegistryWriteReadSet,
  edits: readonly RegistryEdit[],
  options: PlanRegistryOptions = {},
): RegistryPlanOutcome {
  const layers: VirtualLayer[] = readSet.layers.map((layer) => {
    if (layer.readError !== undefined) {
      return {
        source: layer.source,
        path: layer.path,
        initialText: layer.text,
        readError: layer.readError,
        exists: layer.exists,
        text: layer.text,
        parseOk: false,
        parseFailure: layer.readError,
        edited: false,
        models: [],
        aliases: [],
      }
    }
    const parsed = parseLayerText(layer.text)
    return {
      source: layer.source,
      path: layer.path,
      initialText: layer.text,
      readError: undefined,
      exists: layer.exists,
      text: layer.text,
      parseOk: parsed.ok,
      parseFailure: parsed.ok ? undefined : parsed.reason,
      edited: false,
      models: parsed.ok ? parsed.data.models : [],
      aliases: parsed.ok ? parsed.data.aliases : [],
    }
  })

  const lookupModel = (name: string): ModelDefinition | undefined => {
    for (const layer of layers) {
      if (!layer.parseOk) continue
      const entry = layer.models.find((candidate) => candidate.modelName === name)
      if (entry !== undefined) return { ...entry, source: layer.source, path: layer.path }
    }
    const fallback = readSet.snapshotModels.find((candidate) => candidate.modelName === name)
    if (fallback === undefined) return undefined
    if (fallback.source === 'built-in') return fallback
    const layer = layers.find((candidate) => candidate.source === fallback.source)
    return layer === undefined || !layer.edited ? fallback : undefined
  }

  const lookupAlias = (name: string): AliasDefinition | undefined => {
    for (const layer of layers) {
      if (!layer.parseOk) continue
      const entry = layer.aliases.find((candidate) => candidate.alias === name)
      if (entry !== undefined) return { ...entry, source: layer.source, path: layer.path }
    }
    const fallback = readSet.snapshotAliases.find((candidate) => candidate.alias === name)
    if (fallback === undefined) return undefined
    if (fallback.source === 'built-in') return fallback
    const layer = layers.find((candidate) => candidate.source === fallback.source)
    return layer === undefined || !layer.edited ? fallback : undefined
  }

  const initialExists = readSet.kind === 'model' ? lookupModel(readSet.name) !== undefined : lookupAlias(readSet.name) !== undefined
  const creatorKind = readSet.kind === 'model' ? 'addModel' : 'addAlias'
  const hasCreator = edits.some((edit) => edit.kind === creatorKind)
  if (options.allowUnknownResource !== true && !initialExists && !hasCreator) {
    throw new InvalidWriteRequestError(`unknown ${readSet.kind} resource: "${readSet.name}"`)
  }

  const entries: WritePlanEntry[] = []
  const rejections: WriteRejection[] = []
  const touched = new Map<string, number[]>()

  const touch = (layer: VirtualLayer, index: number): void => {
    const indices = touched.get(layer.path)
    if (indices === undefined) touched.set(layer.path, [index])
    else indices.push(index)
  }

  const layerByPath = (path: string): VirtualLayer | undefined => layers.find((layer) => layer.path === path)
  const layerBySource = (source: AliasRegistryLayerSource): VirtualLayer | undefined => layers.find((layer) => layer.source === source)

  const resolveExistingModel = (name: string, index: number): VirtualLayer | undefined => {
    const model = lookupModel(name)
    if (model === undefined) {
      rejections.push(keyedRejection(
        'not-found',
        index,
        `registry has no entry named "${name}"`,
        'diagnostic.write.notFound.entryMissing',
        { name },
      ))
      return undefined
    }
    const landing = modelLandingOf(model)
    if (landing.kind === 'read-only') {
      rejections.push(keyedRejection(
        'read-only',
        index,
        `"${model.source}" entries are not user-editable`,
        'diagnostic.write.readOnly.notUserEditable',
        { source: model.source },
      ))
      return undefined
    }
    const layer = layerByPath(landing.path) ?? layerBySource(landing.source)
    if (layer === undefined) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        `no ${landing.source} layer is available: the workspace has no project root`,
        'diagnostic.write.invalidEdit.layerUnavailable',
        { source: landing.source },
      ))
      return undefined
    }
    return layer
  }

  const resolveExistingAlias = (name: string, index: number): VirtualLayer | undefined => {
    const alias = lookupAlias(name)
    if (alias === undefined) {
      rejections.push(keyedRejection(
        'not-found',
        index,
        `registry has no entry named "${name}"`,
        'diagnostic.write.notFound.entryMissing',
        { name },
      ))
      return undefined
    }
    const landing = modelLandingOf(alias)
    if (landing.kind === 'read-only') {
      rejections.push(keyedRejection(
        'read-only',
        index,
        `"${alias.source}" entries are not user-editable`,
        'diagnostic.write.readOnly.notUserEditable',
        { source: alias.source },
      ))
      return undefined
    }
    const layer = layerByPath(landing.path) ?? layerBySource(landing.source)
    if (layer === undefined) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        `no ${landing.source} layer is available: the workspace has no project root`,
        'diagnostic.write.invalidEdit.layerUnavailable',
        { source: landing.source },
      ))
      return undefined
    }
    return layer
  }

  const checkName = (name: string, index: number): boolean => {
    if (name === DEFAULT_ALIAS_NAME) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        `"${name}" is reserved for the built-in alias`,
        'diagnostic.write.invalidEdit.aliasReservedName',
        { name },
      ))
      return false
    }
    if (!KEY_NAME_RE.test(name)) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        `"${name}" is not a valid registry entry name (expected ${KEY_NAME_RE.source})`,
        'diagnostic.write.invalidEdit.invalidEntryName',
        { name, pattern: KEY_NAME_RE.source },
      ))
      return false
    }
    return true
  }

  const checkAliasTarget = (edit: { readonly target: string }, index: number): boolean => {
    if (edit.target === '') {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        'alias target must not be empty',
        'diagnostic.write.invalidEdit.aliasTargetEmpty',
        {},
      ))
      return false
    }
    if (lookupModel(edit.target) === undefined) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        `alias target "${edit.target}" is not a model the registry has`,
        'diagnostic.write.invalidEdit.aliasTargetUnknown',
        { target: edit.target },
      ))
      return false
    }
    return true
  }

  const resolveAddLayer = (source: AliasRegistryLayerSource, index: number): VirtualLayer | undefined => {
    const layer = layerBySource(source)
    if (layer === undefined) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        `no ${source} layer is available: the workspace has no project root`,
        'diagnostic.write.invalidEdit.layerUnavailable',
        { source },
      ))
      return undefined
    }
    return layer
  }

  const checkModelGroup = (value: string | undefined, index: number): boolean => {
    if (value === undefined || value === '') return true
    const problem = groupKeyProblem(value)
    if (problem === undefined) return true
    rejections.push(keyedRejection(
      'invalid-group-key',
      index,
      `invalid group key "${value}": ${problem}`,
      'diagnostic.write.invalidGroupKey',
      { group: value, reason: problem },
    ))
    return false
  }

  const spliceInto = (layer: VirtualLayer, edit: RegistryEdit, index: number): boolean => {
    const refusal = layerEditable(layer)
    if (refusal !== undefined) {
      rejections.push(unkeyedRejection(refusal.code, index, refusal.message, refusal.file))
      return false
    }
    const current = layer.text ?? ''
    const { lines: editable, suffix } = toEditableLines(current)
    const spliced = spliceEdit(editable, suffix, edit, { models: layer.models, aliases: layer.aliases }, layer.path)
    if (spliced.ok === false) {
      rejections.push(keyedRejection(
        'invalid-edit',
        index,
        spliced.message,
        spliced.messageKey,
        spliced.params,
        layer.path,
      ))
      return false
    }
    const after = readRegistryLayer(spliced.text)
    if (!after.ok) {
      rejections.push(unkeyedRejection(
        'invalid-content',
        index,
        `edit would produce an invalid layer: ${describeRead(after)}`,
        layer.path,
      ))
      return false
    }
    layer.text = spliced.text
    layer.exists = true
    layer.parseOk = true
    layer.parseFailure = undefined
    layer.edited = true
    layer.models = after.data.models
    layer.aliases = after.data.aliases
    touch(layer, index)
    return true
  }

  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index]
    if (edit === undefined) break
    if (readSet.kind === 'model') {
      if (edit.kind === 'addModel') {
        if (!checkName(edit.modelName, index)) continue
        if (edit.provider === '' || edit.model === '') {
          rejections.push(keyedRejection(
            'invalid-edit',
            index,
            'a model entry requires a non-empty provider and model',
            'diagnostic.write.invalidEdit.modelRequiresProviderAndModel',
            {},
          ))
          continue
        }
        if (!checkModelGroup(edit.modelGroup, index)) continue
        const layer = resolveAddLayer(edit.source, index)
        if (layer === undefined) continue
        spliceInto(layer, edit, index)
        continue
      }
      if (edit.kind === 'setModelGroup') {
        if (!checkModelGroup(edit.modelGroup, index)) continue
        const layer = resolveExistingModel(edit.modelName, index)
        if (layer === undefined) continue
        spliceInto(layer, edit, index)
        continue
      }
      if (edit.kind === 'setAvailable' || edit.kind === 'setSysPrompt' || edit.kind === 'deleteModel') {
        const layer = resolveExistingModel(edit.modelName, index)
        if (layer === undefined) continue
        spliceInto(layer, edit, index)
      }
      continue
    }
    if (edit.kind === 'addAlias') {
      if (!checkName(edit.alias, index)) continue
      if (!checkAliasTarget(edit, index)) continue
      const layer = resolveAddLayer(edit.source, index)
      if (layer === undefined) continue
      spliceInto(layer, edit, index)
      continue
    }
    if (edit.kind === 'remapAlias') {
      const layer = resolveExistingAlias(edit.alias, index)
      if (layer === undefined) continue
      if (!checkAliasTarget(edit, index)) continue
      spliceInto(layer, edit, index)
      continue
    }
    if (edit.kind === 'deleteAlias') {
      const layer = resolveExistingAlias(edit.alias, index)
      if (layer === undefined) continue
      spliceInto(layer, edit, index)
    }
  }

  const changedFiles = new Set<string>()
  for (const layer of layers) {
    if (layer.text === layer.initialText) continue
    changedFiles.add(layer.path)
    entries.push({
      resourceKind: readSet.kind,
      resourceName: readSet.name,
      file: layer.path,
      content: layer.text ?? '',
      blockIds: [],
      baseText: layer.initialText ?? '',
      ...(layer.initialText === undefined ? { createFile: true as const } : {}),
      editIndices: touched.get(layer.path) ?? [],
    })
  }
  const unchanged: RegistryUnchangedFile[] = []
  for (const [file, editIndices] of touched) {
    if (changedFiles.has(file)) continue
    unchanged.push({ file, editIndices })
  }
  return { entries, rejections, unchanged }
}

/** One top-level section of a registry file: the `key:` line and its entry indent. */
interface Section {
  readonly index: number
  /** Indent of the entries under the section; `-1` when the section is empty. */
  readonly entryIndent: number
}

/** Outcome of the line splice: the new layer text, or why the edit cannot land. */
type SpliceOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string; readonly messageKey: WriteDiagnosticKey; readonly params: DiagnosticParams }

/** The layer declarations an edit checks for duplicate names before splicing. */
interface LayerDeclarations {
  readonly models: readonly { readonly modelName: string }[]
  readonly aliases: readonly { readonly alias: string }[]
}

/** Run the line splice for one edit against the layer text. */
function spliceEdit(lines: string[], suffix: string, edit: RegistryEdit, before: LayerDeclarations, file: string): SpliceOutcome {
  switch (edit.kind) {
    case 'setAvailable': {
      const entry = findModelEntry(lines, edit.modelName, file)
      if (entry.ok === false) return entry
      const end = blockEnd(lines, entry.entryIndex, entry.section.entryIndent)
      setOrInsertField(lines, entry.entryIndex, end, entry.section.entryIndent, 'available', `available: ${edit.available ? 'true' : 'false'}`)
      break
    }
    case 'setSysPrompt': {
      const entry = findModelEntry(lines, edit.modelName, file)
      if (entry.ok === false) return entry
      const end = blockEnd(lines, entry.entryIndex, entry.section.entryIndent)
      const value = edit.sysPrompt === '' ? undefined : edit.sysPrompt
      if (value === undefined) {
        const fieldIndex = findFieldLine(lines, entry.entryIndex + 1, end, 'sysPrompt')
        if (fieldIndex >= 0) lines.splice(fieldIndex, 1)
      } else {
        setOrInsertField(lines, entry.entryIndex, end, entry.section.entryIndent, 'sysPrompt', `sysPrompt: ${serializeFrontmatterScalar(value)}`)
      }
      break
    }
    case 'setModelGroup': {
      const entry = findModelEntry(lines, edit.modelName, file)
      if (entry.ok === false) return entry
      const end = blockEnd(lines, entry.entryIndex, entry.section.entryIndent)
      const value = edit.modelGroup === '' ? undefined : edit.modelGroup
      if (value === undefined) {
        const fieldIndex = findFieldLine(lines, entry.entryIndex + 1, end, 'modelGroup')
        if (fieldIndex >= 0) lines.splice(fieldIndex, 1)
      } else {
        setOrInsertField(lines, entry.entryIndex, end, entry.section.entryIndent, 'modelGroup', `modelGroup: ${serializeFrontmatterScalar(value)}`)
      }
      break
    }
    case 'remapAlias': {
      const section = findSection(lines, 'aliases')
      if (section === undefined) {
        return { ok: false, message: `aliases section is missing in ${file}`, messageKey: 'diagnostic.write.invalidEdit.aliasesSectionMissing', params: { file } }
      }
      const entryIndex = findEntryLine(lines, section, edit.alias)
      if (entryIndex < 0) {
        return { ok: false, message: `alias "${edit.alias}" is not in ${file}`, messageKey: 'diagnostic.write.invalidEdit.aliasNotInFile', params: { alias: edit.alias, file } }
      }
      lines.splice(
        entryIndex,
        blockEnd(lines, entryIndex, section.entryIndent) - entryIndex,
        `${' '.repeat(section.entryIndent)}${edit.alias}: [${serializeFrontmatterScalar(edit.target)}]`,
      )
      break
    }
    case 'deleteAlias': {
      const section = findSection(lines, 'aliases')
      if (section === undefined) {
        return { ok: false, message: `aliases section is missing in ${file}`, messageKey: 'diagnostic.write.invalidEdit.aliasesSectionMissing', params: { file } }
      }
      const entryIndex = findEntryLine(lines, section, edit.alias)
      if (entryIndex < 0) {
        return { ok: false, message: `alias "${edit.alias}" is not in ${file}`, messageKey: 'diagnostic.write.invalidEdit.aliasNotInFile', params: { alias: edit.alias, file } }
      }
      lines.splice(entryIndex, blockEnd(lines, entryIndex, section.entryIndent) - entryIndex)
      break
    }
    case 'deleteModel': {
      const section = findSection(lines, 'models')
      if (section === undefined) {
        return { ok: false, message: `models section is missing in ${file}`, messageKey: 'diagnostic.write.invalidEdit.modelsSectionMissing', params: { file } }
      }
      const entryIndex = findEntryLine(lines, section, edit.modelName)
      if (entryIndex < 0) {
        return { ok: false, message: `model "${edit.modelName}" is not in ${file}`, messageKey: 'diagnostic.write.invalidEdit.modelNotInFile', params: { modelName: edit.modelName, file } }
      }
      lines.splice(entryIndex, blockEnd(lines, entryIndex, section.entryIndent) - entryIndex)
      break
    }
    case 'addAlias': {
      if (before.aliases.some((entry) => entry.alias === edit.alias)) {
        return { ok: false, message: `alias "${edit.alias}" already exists in ${file}`, messageKey: 'diagnostic.write.invalidEdit.aliasAlreadyExists', params: { alias: edit.alias, file } }
      }
      const section = ensureSection(lines, 'aliases')
      const pad = ' '.repeat(section.entryIndent >= 0 ? section.entryIndent : 2)
      lines.splice(sectionInsertIndex(lines, section), 0, `${pad}${edit.alias}: [${serializeFrontmatterScalar(edit.target)}]`)
      break
    }
    case 'addModel': {
      if (before.models.some((entry) => entry.modelName === edit.modelName)) {
        return { ok: false, message: `model "${edit.modelName}" already exists in ${file}`, messageKey: 'diagnostic.write.invalidEdit.modelAlreadyExists', params: { modelName: edit.modelName, file } }
      }
      const section = ensureSection(lines, 'models')
      const indent = section.entryIndent >= 0 ? section.entryIndent : 2
      const pad = ' '.repeat(indent)
      const fieldPad = ' '.repeat(indent + 2)
      const entryLines = [
        `${pad}${edit.modelName}:`,
        `${fieldPad}provider: ${serializeFrontmatterScalar(edit.provider)}`,
        `${fieldPad}model: ${serializeFrontmatterScalar(edit.model)}`,
      ]
      if (edit.modelGroup !== undefined && edit.modelGroup !== '') entryLines.push(`${fieldPad}modelGroup: ${serializeFrontmatterScalar(edit.modelGroup)}`)
      if (edit.sysPrompt !== undefined && edit.sysPrompt !== '') entryLines.push(`${fieldPad}sysPrompt: ${serializeFrontmatterScalar(edit.sysPrompt)}`)
      if (edit.available === false) entryLines.push(`${fieldPad}available: false`)
      lines.splice(sectionInsertIndex(lines, section), 0, ...entryLines)
      break
    }
  }
  return { ok: true, text: fromEditableLines(lines, suffix) }
}

function findModelEntry(
  lines: readonly string[],
  modelName: string,
  file: string,
): { readonly ok: true; readonly entryIndex: number; readonly section: Section } | Extract<SpliceOutcome, { readonly ok: false }> {
  const section = findSection(lines, 'models')
  if (section === undefined) {
    return { ok: false, message: `models section is missing in ${file}`, messageKey: 'diagnostic.write.invalidEdit.modelsSectionMissing', params: { file } }
  }
  const entryIndex = findEntryLine(lines, section, modelName)
  if (entryIndex < 0) {
    return { ok: false, message: `model "${modelName}" is not in ${file}`, messageKey: 'diagnostic.write.invalidEdit.modelNotInFile', params: { modelName, file } }
  }
  return { ok: true, entryIndex, section }
}

function setOrInsertField(lines: string[], entryIndex: number, end: number, entryIndent: number, field: string, rendered: string): void {
  const fieldIndex = findFieldLine(lines, entryIndex + 1, end, field)
  if (fieldIndex >= 0) {
    const line = lines[fieldIndex] ?? ''
    lines[fieldIndex] = `${' '.repeat(indentOf(line))}${rendered}`
    return
  }
  const fieldIndent = blockFieldIndent(lines, entryIndex + 1, end, entryIndent)
  lines.splice(end, 0, `${' '.repeat(fieldIndent)}${rendered}`)
}

function ensureSection(lines: string[], key: 'models' | 'aliases'): Section {
  const existing = findSection(lines, key)
  if (existing !== undefined) {
    const line = lines[existing.index] ?? ''
    if (line.trimEnd() === `${key}: {}`) lines[existing.index] = `${key}:`
    return existing
  }
  if (lines.length > 0) lines.push('')
  lines.push(`${key}:`)
  const section = findSection(lines, key)
  if (section !== undefined) return section
  return { index: lines.length - 1, entryIndent: -1 }
}

function findSection(lines: readonly string[], key: 'models' | 'aliases'): Section | undefined {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (!line.startsWith(`${key}:`)) continue
    return { index, entryIndent: sectionEntryIndent(lines, index) }
  }
  return undefined
}

function sectionEntryIndent(lines: readonly string[], sectionIndex: number): number {
  for (let index = sectionIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '') continue
    const indent = indentOf(line)
    return indent === 0 ? -1 : indent
  }
  return -1
}

function findEntryLine(lines: readonly string[], section: Section, name: string): number {
  if (section.entryIndent < 0) return -1
  for (let index = section.index + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '') continue
    const split = splitKeyLine(line)
    if (split === undefined) {
      if (indentOf(line) === 0) break
      continue
    }
    if (split.indent === 0) break
    if (split.indent === section.entryIndent && split.key === name) return index
  }
  return -1
}

function findFieldLine(lines: readonly string[], start: number, end: number, field: string): number {
  for (let index = start; index < end; index += 1) {
    const split = splitKeyLine(lines[index] ?? '')
    if (split !== undefined && split.key === field) return index
  }
  return -1
}

function blockFieldIndent(lines: readonly string[], start: number, end: number, entryIndent: number): number {
  for (let index = start; index < end; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() !== '') return indentOf(line)
  }
  return entryIndent + 2
}

function sectionInsertIndex(lines: readonly string[], section: Section): number {
  for (let index = section.index + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '') continue
    const split = splitKeyLine(line)
    if (split === undefined ? indentOf(line) === 0 : split.indent === 0) return index
  }
  return lines.length
}

function toEditableLines(text: string): { readonly lines: string[]; readonly suffix: string } {
  const suffix = text.endsWith('\n') ? '\n' : ''
  const body = suffix === '\n' ? text.slice(0, -1) : text
  return { lines: body === '' ? [] : body.split('\n'), suffix }
}

function fromEditableLines(lines: readonly string[], suffix: string): string {
  if (lines.length === 0) return ''
  return lines.join('\n') + suffix
}
