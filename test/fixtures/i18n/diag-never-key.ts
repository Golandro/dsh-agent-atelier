/**
 * 编译探针：**明确不键化**的 code 给了键也要报错（ADR-0010 后果一节）。
 *
 * 三条依据：
 * - `io-error` 承载任意 OS 错误串，没有稳定骨架；
 * - `unparseable-frontmatter` 是 `problems.join('; ')` 的拼接；
 * - `invalid-content` 同源；`unparseable-registry` 也是 `syntax.join('; ')`。
 *
 * 闭集把它们记作 `never`，所以任何键都落不进联合。期望：各报 `TS2322`。
 */
import type { AgentDiagnostic, AliasDiagnostic } from '../../../src/contract/types.ts'
import type { WriteRejection, WriteResult } from '../../../src/control/write-kernel/write-contract.ts'

export const ioErrorKeyed: WriteResult = {
  ok: false,
  file: '/tmp/f',
  code: 'io-error',
  message: 'EACCES: permission denied',
  messageKey: 'diagnostic.write.ioError.failed',
}

export const joinedProblems: AgentDiagnostic = {
  path: '/tmp/a',
  code: 'unparseable-frontmatter',
  message: 'a; b',
  providerId: 'p',
  messageKey: 'diagnostic.agent.unparseableFrontmatter',
}

export const invalidContentKeyed: WriteResult = {
  ok: false,
  file: '/tmp/f',
  code: 'invalid-content',
  message: 'a; b',
  messageKey: 'diagnostic.write.invalidContent.joined',
}

export const rejectionKeyed: WriteRejection = {
  code: 'unparseable-frontmatter',
  message: 'a; b',
  editIndex: 0,
  messageKey: 'diagnostic.write.unparseableFrontmatter',
}

/** 语法层是 `syntax.join('; ')` 的拼接，所以任何键都落不进闭集。 */
export const aliasSyntaxKeyed: AliasDiagnostic = {
  path: '/tmp/r.yaml',
  code: 'unparseable-registry',
  message: 'a; b',
  messageKey: 'diagnostic.alias.unparseableRegistry.notKeyNorBlock',
}
