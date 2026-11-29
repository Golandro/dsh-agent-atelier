/**
 * 编译探针：**不在闭集里的键**必须编译期报错（票 #98 验收第 1 条）。
 *
 * 三条错各自独立：
 * 1. `agent` 族 1:1 的键拼错（`invalidAgentNames`）；
 * 2. `alias` 族 1:N 的键**漏 slot**（只写到 `diagnostic.alias.invalidRegistry`）；
 * 3. 一个根本没声明过的族（`diagnostic.nope.x`）。
 *
 * 期望：三条各报 `TS2322`（对象字面量赋给声明了键域的类型）。
 */
import type { AgentDiagnostic, AliasDiagnostic } from '../../../src/contract/types.ts'

export const typoInCode: AgentDiagnostic = {
  path: '/tmp/a',
  code: 'invalid-agent-name',
  message: 'm',
  providerId: 'p',
  messageKey: 'diagnostic.agent.invalidAgentNames',
}

export const missingSlot: AliasDiagnostic = {
  path: '/tmp/r.yaml',
  code: 'invalid-registry',
  message: 'm',
  messageKey: 'diagnostic.alias.invalidRegistry',
}

export const unknownFamily: AgentDiagnostic = {
  path: '/tmp/a',
  code: 'invalid-agent-name',
  message: 'm',
  providerId: 'p',
  messageKey: 'diagnostic.nope.whatever',
}
