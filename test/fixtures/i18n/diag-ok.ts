/**
 * 编译探针（正向对照）：诊断键闭集的**合法**用法，必须零错误。
 *
 * 这条对照证明三件事同时成立：
 * 1. 闭集里的键都能写（不是把所有输入都拒掉）；
 * 2. 1:N 族**带** slot 时合法；
 * 3. 八处消息类型**不传** `messageKey` 时照常构造——缺省行为与今天一致。
 *
 * 期望：零错误。
 */
import type { AgentDiagnostic, AliasDiagnostic, AliasFinding } from '../../../src/contract/types.ts'
import type { PromptSegmentDiagnostic } from '../../../src/contract/prompt-preview.ts'
import type { PromptPreviewDegradation, PromptPreviewMissing } from '../../../src/contract/prompt-preview-route.ts'
import type { WriteRejection, WriteResult } from '../../../src/control/write-kernel/write-contract.ts'

/** 1:1 族：code 机械推出键，不带 slot。 */
export const agentDiagnostic: AgentDiagnostic = {
  path: '/tmp/a',
  code: 'invalid-agent-name',
  message: 'raw english message stays',
  providerId: 'p',
  messageKey: 'diagnostic.agent.invalidAgentName',
  params: { name: 'Bad Name' },
}

/** 1:N 族：必须带 slot，且 params 原样透传。 */
export const aliasDiagnostic: AliasDiagnostic = {
  path: '/tmp/r.yaml',
  code: 'invalid-registry',
  message: 'raw',
  messageKey: 'diagnostic.alias.invalidRegistry.modelDeclaredTwice',
  params: { modelName: 'ds-chat', line: 12 },
}

export const aliasFinding: AliasFinding = {
  severity: 'hint',
  code: 'unknown-alias',
  message: 'raw',
  messageKey: 'diagnostic.finding.unknownAlias.notInRegistry',
  params: { agentName: 'helper', alias: 'fast' },
}

export const segmentDiagnostic: PromptSegmentDiagnostic = {
  code: 'alias-mismatch',
  name: 'atelier:persona',
  message: 'raw',
  messageKey: 'diagnostic.segment.aliasMismatch',
  params: { host: 'a', plan: 'b' },
}

export const writeRejection: WriteRejection = {
  code: 'unknown-agent',
  message: 'raw',
  editIndex: 0,
  messageKey: 'diagnostic.write.unknownAgent.agentMismatch',
  params: { expected: 'a', actual: 'b' },
}

export const writeFailure: WriteResult = {
  ok: false,
  file: '/tmp/r.yaml',
  code: 'invalid-edit',
  message: 'raw',
  messageKey: 'diagnostic.write.invalidEdit.aliasTargetUnknown',
  params: { target: 'nope' },
}

export const previewMissing: PromptPreviewMissing = {
  item: 'live-agent',
  reason: 'raw',
  messageKey: 'diagnostic.preview.missing.noLiveSession',
  params: { agentName: 'helper' },
}

export const previewDegraded: PromptPreviewDegradation = {
  tier: 'static',
  reason: 'raw',
  missing: [],
  messageKey: 'diagnostic.preview.missing.noSystemPromptService',
}

/** 缺省行为对照：八个类型都不传新字段时照常构造。 */
export const withoutKeys: readonly (AgentDiagnostic | AliasDiagnostic | AliasFinding | PromptSegmentDiagnostic | WriteRejection | WriteResult | PromptPreviewMissing | PromptPreviewDegradation)[] = [
  { path: '/tmp/a', code: 'reserved-id', message: 'm', providerId: 'p' },
  { path: '/tmp/r.yaml', code: 'unparseable-registry', message: 'm' },
  { severity: 'error', code: 'raw-model-escape', message: 'm' },
  { code: 'missing-from-assembly', name: 'n', message: 'm' },
  { code: 'invalid-field', message: 'm', editIndex: 1 },
  { ok: false, file: '/tmp/f', code: 'conflict', message: 'm' },
  { item: 'session', reason: 'm' },
  { tier: 'empty', reason: 'm', missing: [] },
]
