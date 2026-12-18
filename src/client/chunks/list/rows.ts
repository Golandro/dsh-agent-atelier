/**
 * 列表行的纯派生与视图辅助（chunk 内部模块，无 JSX）。
 *
 * 行派生只做视图级聚合：每 agent 一行，诊断计数从 `snapshot.findings`
 * 里能归到该 agent 的条目按严重度统计；域事实（agent / finding 本体）
 * 全部来自 11 的 ControlSnapshot，这里不重算任何域逻辑。
 *
 * 11 冻结求值器的 AgentRow 只有 errors / hints 两档，原型的 error / hint
 * 语义直接落进去；原型 Finding 的 warning 档在冻结形状里不存在，不臆测。
 */
import { layerRankOf } from '../../../control/index.ts'
import type { AgentRow, ControlSnapshot } from '../../../control/index.ts'
import type { ChunkTranslator } from '../../../dsh/client/chunk-contracts.ts'

/** Agent 定义的冻结形状：从 ControlSnapshot 投影出来，不直接依赖 src/contract。 */
export type AgentDefinition = ControlSnapshot['agents'][number]

/** agent-scan 诊断的码值（同上，从冻结形状投影）。 */
type ScanDiagnosticCode = ControlSnapshot['agentDiagnostics'][number]['code']

/**
 * 「仍可用的标记」码集合：发现模块（src/catalog/discovery.ts）把
 * unexpected-id / no-model-order 归为 ADVISORY_CODES——只标记不隐藏；
 * 其余码会让 agent 不可见（或受信根内的硬错误），计为 error。
 * AgentDiagnostic 没有 severity 字段，这里按发现模块自己的分类落档，
 * 与跨层 AliasFinding 自带的 severity 字段汇成同一套计数。
 */
const ADVISORY_SCAN_CODES: ReadonlySet<ScanDiagnosticCode> = new Set<ScanDiagnosticCode>([
  'unexpected-id',
  'no-model-order',
])

/** 把 ControlSnapshot 派生成一行一 agent 的列表行（诊断计数以 agentName 归属）。 */
export function deriveRows(snapshot: ControlSnapshot): AgentRow[] {
  const errors = new Map<string, number>()
  const hints = new Map<string, number>()
  const bump = (counts: Map<string, number>, agentName: string): void => {
    counts.set(agentName, (counts.get(agentName) ?? 0) + 1)
  }
  for (const entry of snapshot.findings) {
    if (entry.origin === 'cross-layer') {
      // cross-layer 的 AliasFinding 自带 severity 与 agentName，按字段直接计。
      const { finding } = entry
      if (finding.agentName !== undefined) bump(finding.severity === 'error' ? errors : hints, finding.agentName)
    } else if (entry.origin === 'agent-scan') {
      const { diagnostic } = entry
      if (diagnostic.agentName !== undefined) {
        bump(ADVISORY_SCAN_CODES.has(diagnostic.code) ? hints : errors, diagnostic.agentName)
      }
    }
    // registry-layer 的 AliasDiagnostic 只针对 layer 文件、没有 agentName，
    // 无法归属到任何 agent 行，跳过（它在快照的其他呈现面单独展示）。
  }
  return snapshot.agents.map((agent) => ({
    agent,
    errors: errors.get(agent.agentName) ?? 0,
    hints: hints.get(agent.agentName) ?? 0,
  }))
}

/* ── 层标签 / 视图辅助（展示词沿用原型 model.ts）────────────────── */

/** UI 展示的层标签：project-* 归 workspace，user-* 归 user（D2：同名 workspace 胜）。 */
export type LayerTag = 'workspace' | 'user' | 'bundled'

export function layerTag(source: AgentDefinition['source']): LayerTag {
  if (source === 'bundled') return 'bundled'
  return source.startsWith('project') ? 'workspace' : 'user'
}

/**
 * 层的完整展示词（tag 的 title 与行的 aria-label 用）。
 *
 * 票 #101：助手**收座位、返回译文**（与 #100 的三个展示词助手同一形状，`t` 放
 * 第一个参数）。返回键再由调用方 `t(helper(x))` 是动态键，提取器看不到值
 * （#87 Q8 禁止），所以座位走参数。
 *
 * 这条也是守卫的已知盲区（简报 §11 / 票 #107）：调用方把它当 `h()` 子节点用，
 * 守卫在函数调用处就停了，看不见这里的字面量。
 */
export function layerLabel(t: ChunkTranslator, source: AgentDefinition['source']): string {
  switch (source) {
    case 'project-dsh':
      return t('list.layer.projectDsh')
    case 'project-agents':
      return t('list.layer.projectAgents')
    case 'user-dsh':
      return t('list.layer.userDsh')
    case 'user-agents':
      return t('list.layer.userAgents')
    case 'bundled':
      return t('list.layer.bundled')
  }
}

/**
 * 层短标签的展示词（行首 tag 的文本）。CSS 类名仍用 {@link layerTag} 的返回值，
 * 两者在这里分开：类名是稳定标识，文本随语言变。
 */
export function layerTagLabel(t: ChunkTranslator, source: AgentDefinition['source']): string {
  switch (layerTag(source)) {
    case 'workspace':
      return t('list.layerTag.workspace')
    case 'user':
      return t('list.layerTag.user')
    case 'bundled':
      return t('list.layerTag.bundled')
  }
}

/** 层排序秩，取冻结求值器自己的 layer 轴（簇 F）；表在 contract，chunk 不另存一份。 */
export function layerRank(source: AgentDefinition['source']): number {
  return layerRankOf(source)
}

/** 显示名：冻结 AgentDefinition.name 已回退到 agentName，无需再兜底。 */
export function displayName(agent: AgentDefinition): string {
  return agent.name
}

/** 模型链长度：别名序 + raw 兜底数组（与冻结求值器的 models 轴同口径）。 */
export function modelCount(agent: AgentDefinition): number {
  return (agent.modelOrder?.length ?? 0) + (agent.model?.length ?? 0)
}
