/**
 * 模型条目详情的 UI helper（票 66 / 67 / #196 / #216）：引用 / 可达展示、删除门禁、
 * 新增校验与写结果词表。无 React、无 IO。行与组事实直接来自服务端 RegistryView
 * DTO，提示词 / 层 / 声明事实来自服务端 PromptLineageView 投影；删除 / 新增只
 * 产出 RegistryEdit，真正落盘仍走页面的单一写通道（票 62）。
 */
import { diagnosticText } from '../../../control/client-contract/diagnostic-text.ts'
import type {
  AliasRegistryLayerSource,
  GroupAvailabilitySkipped,
  GroupAvailabilityWriteReport,
  ModelRow,
  PromptLineageView,
  RegistryEdit,
  RegistrySpace,
  WriteRejection,
  WriteReport,
} from '../../../control/index.ts'
import type { RegistryTranslator, RegistryWriteOutcome } from '../../../dsh/client/chunk-contracts.ts'
import { layerSourceOfSpace, registryLayerLabel } from './registry-model.ts'

/** 指向条目的生效别名（含内置指针）。 */
export type ModelAliasRef = ModelRow['aliases'][number]
/** 同线路的其它生效别名。 */
export type ModelFanInRef = ModelRow['fanIn'][number]

/** 同一线路里不重复计入「指向本条目的别名」的那些别名。 */
export function fanInOthersOf(row: ModelRow): readonly ModelFanInRef[] {
  return row.fanIn.filter((alias) => !row.aliases.some((pointer) => pointer.alias === alias.alias))
}

/**
 * 生效的系统提示词：读服务端继承投影的赢家条目；投影缺席时不从快照推导。
 */
export function modelPromptOf(view: PromptLineageView | null, row: ModelRow): string | undefined {
  if (view === null) return undefined
  return view.models.find((entry) => entry.name === row.name)?.sysPrompt
}



/* ── 删除门禁 ─────────────────────────────────────────────────────── */

export type ModelDeleteBlock = 'read-only' | 'covered' | 'referenced'

/**
 * 删除门禁（票 66 范围 5）：
 * - 内置 / 合成只读，不提供删除；
 * - 被更高层覆盖的声明不提供删除（服务端编辑只会改生效声明那一层）；
 * - 有引用且有更低层同名声明：允许，注明「由下层接管」；
 * - 有引用且没有下层：拒绝，改列引用；
 * - 无引用：允许，二次确认。
 */
export interface ModelDeleteGate {
  readonly allowed: boolean
  readonly block?: ModelDeleteBlock | undefined
  readonly reason?: string | undefined
  /** 指向本条目的生效别名；拒绝 / 接管时都给 UI 展示。 */
  readonly refs: readonly ModelAliasRef[]
  /** 删除后接管的下一条声明（由服务端行模型给出）。 */
  readonly takeover?: ModelRow['layer']['takeover']
  /** 删除会改写的层文件。 */
  readonly file?: string | undefined
  /** 允许删除时始终要求确认；确认面板同时显示接管 / 引用信息。 */
  readonly needsConfirm: boolean
}

export function deleteGateOf(t: RegistryTranslator, row: ModelRow): ModelDeleteGate {
  const refs = row.aliases
  const takeover = row.layer.takeover
  const file = row.effective.path ?? row.path
  const base = {
    refs,
    ...(takeover === undefined ? {} : { takeover }),
    ...(file === undefined ? {} : { file }),
  }
  if (row.readOnly) {
    return {
      ...base,
      allowed: false,
      block: 'read-only',
      reason: row.synthesized ? t('registry.delete.reason.synthesized') : t('registry.delete.reason.builtIn'),
      needsConfirm: false,
    }
  }
  if (!row.effectiveDeclaration) {
    return {
      ...base,
      allowed: false,
      block: 'covered',
      reason: t('registry.delete.reason.covered', { layer: registryLayerLabel(t, row.effective.source) }),
      needsConfirm: false,
    }
  }
  if (refs.length > 0 && takeover === undefined) {
    return {
      ...base,
      allowed: false,
      block: 'referenced',
      reason: t('registry.delete.reason.referenced', { count: String(refs.length) }),
      needsConfirm: false,
    }
  }
  return { ...base, allowed: true, needsConfirm: true }
}

/** 删除一笔：目标由宿主按生效声明解析。 */
export function deleteModelEditOf(row: ModelRow): RegistryEdit {
  return { kind: 'deleteModel', modelName: row.name }
}

/** 单条 available 开关的一笔。 */
export function setAvailableEditOf(row: ModelRow, available: boolean): RegistryEdit {
  return { kind: 'setAvailable', modelName: row.name, available }
}

/* ── 新增模型条目 ────────────────────────────────────────────────── */

/** addModel 的层来源；合并视图落工作区（无项目根时禁写）。 */
export type AddModelLayerSource = AliasRegistryLayerSource

/** 表单草稿；空表单的默认值。 */
export interface AddModelDraft {
  readonly name: string
  readonly provider: string
  readonly model: string
  readonly sysPrompt: string
  readonly available: boolean
}

export const EMPTY_ADD_MODEL_DRAFT: AddModelDraft = {
  name: '',
  provider: '',
  model: '',
  sysPrompt: '',
  available: true,
}

/**
 * registry 条目名的字符集，与服务端 src/control/write-kernel/registry-edit.ts 的 NAME_RE 一致；
 * 服务端仍是最终裁决，这里只做即时提示，避免一次无谓往返。
 */
export const MODEL_ENTRY_NAME_RE = /^[A-Za-z0-9_.-]+$/

export interface AddModelTarget {
  readonly source: AddModelLayerSource
  readonly label: string
  readonly path?: string | undefined
}

export type AddModelProblemField = 'space' | 'name' | 'provider' | 'model'

export interface AddModelProblem {
  readonly field: AddModelProblemField
  readonly message: string
}

export interface AddModelCheck {
  readonly target?: AddModelTarget | undefined
  readonly problems: readonly AddModelProblem[]
  readonly canSubmit: boolean
}

/**
 * 当前空间对应的写入层：合并 / 工作区 => 工作区层；用户 => 用户层。
 * 层路径与项目根可用性消费服务端继承投影（layers / scope），不读快照。
 */
export function addModelTargetOf(
  t: RegistryTranslator,
  lineage: PromptLineageView | null,
  space: RegistrySpace,
): { readonly target?: AddModelTarget; readonly problem?: AddModelProblem } {
  if (lineage === null) {
    return { problem: { field: 'space', message: t('registry.add.problem.lineageUnavailable') } }
  }
  if (space === 'merged' && lineage.scope.projectRoot === null) {
    return {
      problem: { field: 'space', message: t('registry.add.problem.noProjectRootMerged') },
    }
  }
  if (space === 'project' && lineage.scope.projectRoot === null) {
    return { problem: { field: 'space', message: t('registry.add.problem.noProjectRoot') } }
  }
  const source: AliasRegistryLayerSource = layerSourceOfSpace(space)
  const layer = lineage.layers.find((candidate) => candidate.source === source)
  return {
    target: {
      source,
      label: registryLayerLabel(t, source),
      ...(layer?.path === undefined ? {} : { path: layer.path }),
    },
  }
}

/** 目标层是否已声明同名模型：从服务端继承投影的声明栈取层事实。 */
function layerDeclaresModelOf(
  lineage: PromptLineageView,
  source: AddModelLayerSource,
  modelName: string,
): boolean {
  return lineage.models.some((model) =>
    model.declarations.some((declaration) =>
      declaration.source === source && declaration.declaration.modelName === modelName))
}

/** 表单的即时校验；写回前构造 RegistryEdit 仍以服务端校验为准。 */
export function addModelCheckOf(
  t: RegistryTranslator,
  lineage: PromptLineageView | null,
  space: RegistrySpace,
  draft: AddModelDraft,
): AddModelCheck {
  const resolution = addModelTargetOf(t, lineage, space)
  const problems: AddModelProblem[] = resolution.problem === undefined ? [] : [resolution.problem]
  const target = resolution.target
  const name = draft.name.trim()

  if (name === '') problems.push({ field: 'name', message: t('registry.add.problem.nameRequired') })
  else if (!MODEL_ENTRY_NAME_RE.test(name)) {
    problems.push({ field: 'name', message: t('registry.add.problem.nameCharset') })
  } else if (
    lineage !== null
    && target !== undefined
    && layerDeclaresModelOf(lineage, target.source, name)
  ) {
    // 层标签是整句的一部分（原来就是 `target.label + 整句`），所以 {layer} 进占位符：
    // 中文逐字不变，英文读作 "project · .dsh already has a model entry named “fast”."。
    problems.push({ field: 'name', message: t('registry.add.problem.duplicate', { layer: target.label, name }) })
  }

  if (draft.provider.trim() === '') problems.push({ field: 'provider', message: t('registry.add.problem.providerRequired') })
  if (draft.model.trim() === '') problems.push({ field: 'model', message: t('registry.add.problem.modelRequired') })

  return {
    ...(target === undefined ? {} : { target }),
    problems,
    canSubmit: problems.length === 0,
  }
}

/** 草稿 → addModel 编辑；sysPrompt 为空表示不声明。 */
export function buildAddModelEdit(target: AddModelTarget, draft: AddModelDraft): RegistryEdit {
  const sysPrompt = draft.sysPrompt.trim() === '' ? undefined : draft.sysPrompt
  return {
    kind: 'addModel',
    modelName: draft.name.trim(),
    provider: draft.provider.trim(),
    model: draft.model.trim(),
    ...(sysPrompt === undefined ? {} : { sysPrompt }),
    available: draft.available,
    source: target.source,
  }
}

/* ── 写结果词表 ──────────────────────────────────────────────────── */

/**
 * 模型详情 / 新增表单 / 整组开关共用的写入状态；IO 由页面层持有。
 * `error` 可携带服务端 `edit-rejected` 的拒绝数据或写阶段失败报告，渲染点在
 * 现有错误样式里补出逐条诊断，不把它们藏在单行 message 里。
 */
export type ModelWriteUi =
  | { readonly status: 'idle' }
  | { readonly status: 'writing'; readonly label: string }
  | { readonly status: 'done'; readonly outcome: RegistryWriteOutcome }
  | { readonly status: 'done-group'; readonly report: GroupAvailabilityWriteReport }
  | {
      readonly status: 'error'
      readonly message: string
      readonly rejections?: readonly WriteRejection[] | undefined
      readonly report?: WriteReport | undefined
    }

export interface ModelWriteLine {
  readonly tone: 'ok' | 'warn' | 'err'
  readonly text: string
}

export function writeHeadlineOf(t: RegistryTranslator, outcome: RegistryWriteOutcome): string {
  switch (outcome.status) {
    case 'busy':
      return t('registry.write.headline.busy')
    case 'failed':
      return t('registry.write.headline.failed')
    case 'partial':
      return t('registry.write.headline.partial', { count: String(outcome.changedCount) })
    case 'ok':
      return t('registry.write.headline.ok', { count: String(outcome.changedCount) })
  }
}

export function writeToneOf(outcome: RegistryWriteOutcome): 'ok' | 'warn' | 'err' {
  if (outcome.status === 'failed' || outcome.reloadError !== undefined) return 'err'
  if (outcome.status === 'partial' || outcome.status === 'busy') return 'warn'
  return 'ok'
}

/** 整组可用性写报告的标题：幂等零写直接说已是目标状态，否则复用共享的已写入笔数。 */
export function groupWriteHeadlineOf(t: RegistryTranslator, report: GroupAvailabilityWriteReport): string {
  if (report.unchanged === true) return t('registry.group.write.headlineUnchanged')
  return t('registry.write.headline.ok', { count: String(report.results.filter((row) => row.ok).length) })
}

/** 只读成员被跳过的原因词（闭集走 switch，键是字面量）。 */
function groupSkippedReasonOf(t: RegistryTranslator, reason: GroupAvailabilitySkipped['reason']): string {
  switch (reason) {
    case 'built-in':
      return t('registry.group.write.reason.builtIn')
    case 'missing-path':
      return t('registry.group.write.reason.missingPath')
  }
}

/** 整组写报告（#269）的反馈行：结果行 + `skipped` 结构化成员名与原因 + unchanged。 */
export function groupWriteLinesOf(t: RegistryTranslator, report: GroupAvailabilityWriteReport): readonly ModelWriteLine[] {
  const noFile = t('registry.write.rowNoFile')
  const lines: ModelWriteLine[] = []
  for (const row of report.results) {
    if (row.ok) lines.push({ tone: 'ok', text: t('registry.write.rowOk', { file: row.file ?? noFile }) })
    else {
      lines.push({ tone: 'err', text: t('registry.write.rowFailed', { code: row.code, message: diagnosticText(t, row, row.message) }) })
    }
  }
  for (const skipped of report.skipped) {
    lines.push({
      tone: 'warn',
      text: t('registry.group.write.skipped', { name: skipped.name, reason: groupSkippedReasonOf(t, skipped.reason) }),
    })
  }
  return lines
}

/** 整组写报告的反馈语气：全成功（含幂等 unchanged）为 ok，含失败行为 err。 */
export function groupWriteToneOf(report: GroupAvailabilityWriteReport): 'ok' | 'warn' | 'err' {
  return report.results.some((row) => !row.ok) ? 'err' : 'ok'
}

/** 计划拒绝逐条诊断（服务端 `edit-rejected` 数据），键缺失时退回宿主原文。 */
export function rejectionLinesOf(t: RegistryTranslator, rejections: readonly WriteRejection[]): readonly ModelWriteLine[] {
  return rejections.map((rejection) => ({
    tone: 'err' as const,
    text: diagnosticText(t, rejection, rejection.message),
  }))
}

/** 写阶段失败报告的失败行（服务端非 2xx 带回的报告），只列未成功的行。 */
export function reportFailureLinesOf(t: RegistryTranslator, report: WriteReport): readonly ModelWriteLine[] {
  return report.results
    .filter((row) => !row.ok)
    .map((row) => ({
      tone: 'err' as const,
      text: t('registry.write.rowFailed', { code: row.code, message: diagnosticText(t, row, row.message) }),
    }))
}

/** 成功行、失败行与回读结果各占一行；宿主消息原样展示。 */
export function writeLinesOf(t: RegistryTranslator, outcome: RegistryWriteOutcome): readonly ModelWriteLine[] {
  // 宿主没返回文件时的兜底；嵌套 t() 会被键提取器吞掉，先取到局部变量。
  const noFile = t('registry.write.rowNoFile')
  const lines: ModelWriteLine[] = []
  for (const row of outcome.rows) {
    if (row.ok) lines.push({ tone: 'ok', text: t('registry.write.rowOk', { file: row.file ?? noFile }) })
    else {
      lines.push({ tone: 'err', text: t('registry.write.rowFailed', { code: row.code, message: diagnosticText(t, row, row.message) }) })
    }
  }
  if (outcome.status === 'busy') {
    lines.push({ tone: 'warn', text: t('registry.write.busy') })
  }
  if (outcome.status === 'failed' && outcome.rows.length === 0) {
    lines.push({ tone: 'err', text: t('registry.write.noRows') })
  }
  if (outcome.reloadError !== undefined) {
    lines.push({ tone: 'warn', text: t('registry.write.reloadFailed', { error: outcome.reloadError }) })
  } else if (outcome.changedCount > 0 && outcome.status !== 'busy') {
    lines.push({ tone: 'ok', text: t('registry.write.reloaded') })
  }
  return lines
}
