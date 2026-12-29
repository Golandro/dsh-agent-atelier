/**
 * Public entry of the control document subpackage (#300).
 *
 * Server-side deep module (matrix layer `control/document`, not
 * `browserSafe`): owns the single block split/composition implementation, the
 * document types and parent-detail DTO, stored-document composition, the
 * same-source detail read/retry rule, and the v1 single-slot chunk helpers.
 * Runtime dependencies stay inside this layer plus `catalog/index.ts` and the
 * `contract/index.ts` slot constant; shared read-resource DTOs are type-only
 * imports from `client-contract/read-resources.ts` and the parent control
 * barrel is never imported or re-exported.
 */
export { assembleAgentDocument, composeAgentDocument } from './compose.ts'
export { chunkPayloadOf, chunksPayloadOf } from './chunks.ts'
export {
  agentDocumentSourceMismatch,
  composeStoredAgentDocument,
  readAgentDetail,
} from './detail.ts'
export { DocumentContractError } from './errors.ts'
export {
  applyFrontmatterField,
  serializeFrontmatterArray,
  serializeFrontmatterScalar,
} from './frontmatter-edit.ts'
export {
  findStrictAgentDefinition,
  requireStrictAgentDefinition,
  strictAgentResourceNotFoundMessage,
} from './identity.ts'

export type {
  AgentDetailReadContext,
  AgentDocumentFileSource,
  AgentDocumentSourceMismatch,
  AgentResourceReadInputs,
} from './detail.ts'
export type { AgentDocumentIdentity } from './identity.ts'
export type { FrontmatterFieldRefusal, FrontmatterFieldResult } from './frontmatter-edit.ts'
export type {
  AgentDetailPayload,
  BlockId,
  ComposedAgentDocument,
  ComposedBlock,
  DocumentEdit,
  DocumentEditBase,
  DocumentEditKind,
  DocumentFraming,
  DocumentFramingBase,
  DocumentFramingKind,
  FencedDocumentFraming,
  FrontmatterFieldValue,
  PlainDocumentFraming,
  SetBlockTextEdit,
  SetFrontmatterFieldEdit,
} from './types.ts'
