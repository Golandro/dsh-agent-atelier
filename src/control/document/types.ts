/**
 * Document content and edit shapes of the control domain (the content types
 * split out of the parent control types in #300; the edit family joined them
 * in #302):
 *
 * - the composed document an editor reads, with byte-exact raw blocks and
 *   framing bytes (D14);
 * - the edits the editor produces (block text and frontmatter field edits);
 * - the parent-detail DTO that combines a resource metadata projection with
 *   the editor document view.
 *
 * Direct type dependency is one-way: this module only type-references the
 * shared read-resource DTOs (document -> client-contract/read-resources), and
 * the shared DTO module does not directly import this module. The #302
 * type-contract split removes the old parent `types.ts` back edge, so the
 * control type-inclusive import graph is acyclic (enforced by the matrix).
 */
import type { AgentOrigin, AgentSource, FrontmatterField } from '../../contract/index.ts'
import type { AgentResource } from '../client-contract/read-resources.ts'

/** The two editable parts of a v1 document (single file, no clips — Q1 ruling). */
export type BlockId = 'frontmatter' | 'prose'

/** One editable part of a composed document. */
export interface ComposedBlock {
  readonly id: BlockId
  /** Same vocabulary as `id` today; a wider kind arrives with clips (ticket 14). */
  readonly kind: BlockId
  /** The file this block is written back to; v1 composes single files, so it is the document path. */
  readonly file: string
  /**
   * Raw text of the block. Byte-exact round-trip is the write path's source of
   * truth (D14): the frontmatter block keeps the newline before the closing
   * fence, and the prose block is the raw body — not the trimmed `body` the
   * frozen `AgentDefinition` carries.
   */
  readonly text: string
}

/** How the frontmatter block is framed in the file's raw bytes. */
export type DocumentFramingKind = 'plain' | 'fenced'

/** Shared base of the two framings: the discriminant. */
export interface DocumentFramingBase {
  readonly kind: DocumentFramingKind
}

/** A plain document with no fences. */
export interface PlainDocumentFraming extends DocumentFramingBase {
  readonly kind: 'plain'
}

/** A fenced document; the raw fence bytes are kept so reassembly is byte-exact (CRLF included). */
export interface FencedDocumentFraming extends DocumentFramingBase {
  readonly kind: 'fenced'
  readonly opening: string
  readonly closing: string
}

/** How the frontmatter block is framed in the file's raw bytes. */
export type DocumentFraming = PlainDocumentFraming | FencedDocumentFraming

/** One agent document as the editor reads it. */
export interface ComposedAgentDocument {
  readonly agentName: string
  /** Absolute path of the document file. */
  readonly path: string
  readonly source: AgentSource
  readonly origin: AgentOrigin
  readonly providerId: string
  /** Raw text between the fences; `''` for a plain document or an empty block. */
  readonly frontmatterText: string
  /** Raw body after the closing fence (the whole text for a plain document). */
  readonly bodyText: string
  /** The file as it was when composed; commit refuses to overwrite a different disk state. */
  readonly baseText: string
  readonly framing: DocumentFraming
  readonly blocks: readonly ComposedBlock[]
}

/**
 * `GET /agent-atelier/agents/<provider>/<origin>/<name>` answer (migrated
 * here from the shared read-resource module in #300). The scope echo keeps the
 * same structural shape as the parent `ControlScope` without importing the
 * parent types module (one-way type dependency).
 */
export interface AgentDetailPayload extends AgentResource {
  readonly cwd: string | null
  readonly scope: { readonly cwd: string | null; readonly projectRoot: string | null }
  /** Raw document framing (fence bytes or plain) for byte-exact editor reassembly. */
  readonly framing: DocumentFraming
  /** Raw editable blocks (frontmatter / prose) in file order, byte-exact. */
  readonly blocks: readonly ComposedBlock[]
}

/** Value of one field edit: a scalar, a list, or a removal. */
export type FrontmatterFieldValue = string | readonly string[] | undefined

/** Discriminant of every document edit. */
export type DocumentEditKind = 'setBlockText' | 'setFrontmatterField'

/** Shared base of every document edit: the target agent and the discriminant. */
export interface DocumentEditBase {
  readonly kind: DocumentEditKind
  readonly agentName: string
}

/** Replace one block's raw text. */
export interface SetBlockTextEdit extends DocumentEditBase {
  readonly kind: 'setBlockText'
  readonly blockId: BlockId
  readonly text: string
}

/** Set or remove one frontmatter field. */
export interface SetFrontmatterFieldEdit extends DocumentEditBase {
  readonly kind: 'setFrontmatterField'
  readonly field: FrontmatterField
  readonly value: FrontmatterFieldValue
}

/** One edit to a composed document. */
export type DocumentEdit = SetBlockTextEdit | SetFrontmatterFieldEdit
