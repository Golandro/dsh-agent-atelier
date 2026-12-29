/**
 * Built-in generic manager's group state file format (manager-owned shape; #231).
 *
 * A layer's group state lives next to that layer's `registry.yaml` in the agents
 * directory as `model-groups.yaml`. The file is a small YAML-shaped mapping of
 * JSON-quoted arbitrary group keys to canonical one-line JSON records, so any
 * group key (including quotes, colons, or escaped newlines) round-trips without
 * a YAML library or escaping rules:
 *
 *     groups:
 *       "group key": {"mode":"custom","active":["a","b"]}
 *
 * Parsing is strict and whole-file: a syntax / schema problem or a duplicate
 * group key rejects the layer as corrupt (never half-read), writes refuse to
 * rewrite it, and line-preserving upsert / delete touch only the one entry line.
 */
import type { GroupSelectionRecord, ManagementDiagnostic } from '../../contract/index.ts'
import { normalizeSelectionRecord } from './group-selection.ts'

/** One parsed group entry and the raw line it occupies. */
export interface GroupStateEntry {
  readonly key: string
  readonly record: GroupSelectionRecord
  readonly lineIndex: number
}

/** Parsed file plus the raw line structure writes splice over. */
export interface GroupStateDocument {
  readonly entries: readonly GroupStateEntry[]
  readonly lines: readonly string[]
  readonly headerIndex: number
}

/** Whole-file parse result. */
export type GroupStateParse =
  | { readonly ok: true; readonly document: GroupStateDocument }
  | { readonly ok: false; readonly diagnostics: readonly ManagementDiagnostic[] }

/** Outcome of a pure line-preserving upsert or delete on a parsed file text. */
export type GroupStateEdit =
  | { readonly ok: true; readonly text: string; readonly changed: boolean }
  | { readonly ok: false; readonly diagnostics: readonly ManagementDiagnostic[] }

function corrupt(): GroupStateParse {
  return { ok: false, diagnostics: [{ code: 'corrupt-group-state' }] }
}

function duplicate(key: string): GroupStateParse {
  return { ok: false, diagnostics: [{ code: 'duplicate-group-key', groupKey: key }] }
}

/** Split text into body lines and remember the trailing newline. */
function splitLines(text: string): { readonly lines: readonly string[]; readonly suffix: string } {
  const suffix = text.endsWith('\n') ? '\n' : ''
  const body = suffix === '\n' ? text.slice(0, -1) : text
  const lines = body === '' ? [] : body.split('\n').map((line) => line.replace(/\r$/, ''))
  return { lines, suffix }
}

/** Read a JSON string literal at the start of a line fragment; returns the decoded string and end index. */
function parseQuotedKey(text: string): { readonly key: string; readonly end: number } | undefined {
  if (!text.startsWith('"')) return undefined
  let index = 1
  while (index < text.length) {
    const char = text[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (char === '"') {
      const raw = text.slice(0, index + 1)
      try {
        const decoded: unknown = JSON.parse(raw)
        if (typeof decoded !== 'string') return undefined
        return { key: decoded, end: index + 1 }
      } catch {
        return undefined
      }
    }
    index += 1
  }
  return undefined
}

/** Validate one record payload read from a line; returns the normalized record or undefined. */
function parseRecord(payload: unknown): GroupSelectionRecord | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const object = payload as Record<string, unknown>
  for (const key of Object.keys(object)) {
    if (key !== 'mode' && key !== 'active') return undefined
  }
  const mode = object['mode']
  if (mode !== 'all' && mode !== 'none' && mode !== 'custom') return undefined
  const activeValue = object['active']
  let active: readonly string[] = []
  if (activeValue !== undefined) {
    if (!Array.isArray(activeValue)) return undefined
    const names: string[] = []
    for (const item of activeValue) {
      if (typeof item !== 'string') return undefined
      names.push(item)
    }
    active = names
  }
  if (mode !== 'custom' && active.length > 0) return undefined
  return normalizeSelectionRecord({ mode, active })
}

/** Parse one group state file text entirely; any malformed fragment is corrupt. */
export function parseGroupStateFile(text: string): GroupStateParse {
  const { lines } = splitLines(text)
  const entries: GroupStateEntry[] = []
  const seen = new Set<string>()
  let headerIndex = -1
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    if (headerIndex < 0) {
      if (trimmed !== 'groups:' && trimmed !== 'groups: {}') return corrupt()
      headerIndex = index
      continue
    }
    if (!/^\s/.test(line)) return corrupt()
    const key = parseQuotedKey(trimmed)
    if (key === undefined) return corrupt()
    const rest = trimmed.slice(key.end).trimStart()
    if (!rest.startsWith(':')) return corrupt()
    const payloadText = rest.slice(1).trim()
    if (payloadText === '') return corrupt()
    let payload: unknown
    try {
      payload = JSON.parse(payloadText)
    } catch {
      return corrupt()
    }
    const record = parseRecord(payload)
    if (record === undefined) return corrupt()
    if (seen.has(key.key)) return duplicate(key.key)
    seen.add(key.key)
    entries.push({ key: key.key, record, lineIndex: index })
  }
  return { ok: true, document: { entries, lines, headerIndex } }
}

/** Render one record as canonical one-line JSON (active only for custom). */
export function renderGroupSelectionRecord(record: GroupSelectionRecord): string {
  const normalized = normalizeSelectionRecord(record)
  return normalized.mode === 'custom'
    ? JSON.stringify({ mode: 'custom', active: normalized.active })
    : JSON.stringify({ mode: normalized.mode })
}

/** Render one complete entry line (two-space indent, JSON-quoted key). */
export function renderGroupStateEntry(key: string, record: GroupSelectionRecord): string {
  return `  ${JSON.stringify(key)}: ${renderGroupSelectionRecord(record)}`
}

/** Join body lines back with a trailing newline; an empty file stays empty. */
function joinLines(lines: readonly string[]): string {
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/** Upsert one group entry line without touching other lines; refuses corrupt files. */
export function upsertGroupStateFile(text: string, key: string, record: GroupSelectionRecord): GroupStateEdit {
  const parsed = parseGroupStateFile(text)
  if (!parsed.ok) return parsed
  const document = parsed.document
  const normalized = normalizeSelectionRecord(record)
  const existing = document.entries.find((entry) => entry.key === key)
  if (existing !== undefined) {
    if (existing.record.mode === normalized.mode
      && existing.record.active.length === normalized.active.length
      && existing.record.active.every((name, position) => name === normalized.active[position])) {
      return { ok: true, text, changed: false }
    }
    const lines = [...document.lines]
    lines[existing.lineIndex] = renderGroupStateEntry(key, normalized)
    return { ok: true, text: joinLines(lines), changed: true }
  }
  const lines = [...document.lines]
  if (document.headerIndex < 0) lines.push('groups:')
  lines.push(renderGroupStateEntry(key, normalized))
  return { ok: true, text: joinLines(lines), changed: true }
}

/** Delete one group entry line; refuses corrupt files and reports absent keys as unchanged. */
export function deleteGroupStateFile(text: string, key: string): GroupStateEdit {
  const parsed = parseGroupStateFile(text)
  if (!parsed.ok) return parsed
  const document = parsed.document
  const existing = document.entries.find((entry) => entry.key === key)
  if (existing === undefined) return { ok: true, text, changed: false }
  const lines = [...document.lines]
  lines.splice(existing.lineIndex, 1)
  return { ok: true, text: joinLines(lines), changed: true }
}
