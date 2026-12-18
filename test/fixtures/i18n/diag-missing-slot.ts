/**
 * 编译探针：**1:N 族漏写 slot** 与「写了不存在的 slot」各自报错（验收第 2 条）。
 *
 * 这条与 `diag-unknown-key.ts` 的分工：那边证明「错键报错」，这边专门钉住
 * **1:N 族的 slot 是强制的**——因为闭集里根本没有无 slot 的 `invalidRegistry`。
 *
 * 期望：两条各报 `TS2322`。
 */
import type { AliasDiagnostic, AliasFinding } from '../../../src/contract/types.ts'

/** slot 拼错：`unknownKey` 存在，`unknownKeys` 不存在。 */
export const wrongSlot: AliasDiagnostic = {
  path: '/tmp/r.yaml',
  code: 'invalid-registry',
  message: 'm',
  messageKey: 'diagnostic.alias.invalidRegistry.unknownKeys',
}

/** finding 族的 1:2 同样必须带 slot。 */
export const findingMissingSlot: AliasFinding = {
  severity: 'hint',
  code: 'unknown-alias',
  message: 'm',
  messageKey: 'diagnostic.finding.unknownAlias',
}
