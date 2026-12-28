/**
 * 列表行的纯派生与视图辅助（chunk 内部模块，无 JSX）。
 *
 * 行派生只做视图级投影：每 agent 一行，诊断计数直接取 `/agents` 集合每行
 * 服务端给出的 `diagnostics` 计数（#275 / #279），客户端不再扫描 findings。
 */
import { layerRankOf } from '../../../control/client-contract/query.ts'
import type { AgentResource, AgentRow } from '../../../control/index.ts'
import type { ChunkTranslator } from '../../../dsh/client/chunk-contracts.ts'

/** Agent 资源的冻结形状：`/agents` 集合每行（不含正文）。 */
export type AgentDefinition = AgentResource

/** 把 `/agents` 集合派生成一行一 agent 的列表行（计数原样取服务端 diagnostics）。 */
export function deriveRows(agents: readonly AgentResource[]): AgentRow[] {
  return agents.map((agent) => ({
    agent,
    diagnostics: agent.diagnostics,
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
