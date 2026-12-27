/**
 * 跨页聚焦通道（票 60）：页面持有的目标 + 目的地路由；纯函数，无 React。
 *
 * 三种目标（模型 / 别名 / 智能体）走同一条通道：
 *   request(focus, destination?) → 页面按 kind 选目的页签并挂起目标 →
 *   目的页定位（滚动 / 高亮，必要时切到合并空间）→ onFocusConsumed 清空。
 *
 * 默认目的地：model → prompts（模型页跳提示词页）、alias → models（别名跳
 * 模型关联页）、agent → agents（使用者跳智能体列表）。模型目标显式给
 * destination = 'models' 时落在模型关联页（新建模型后的聚焦等）。
 *
 * 「目标不在当前空间时回退合并空间」由目的页执行：空间段控归模型关联页
 * （票 63），壳层只保证 source（请求层）随目标传递，不替页内选空间。目标
 * 尚未进入快照（刚写入、回读未到）时不丢弃目标——目的页等数据到达再消费。
 */
import type { PanelFocus, RegistryDestination } from '../../dsh/client/chunk-contracts.ts'
import type { PanelTab } from './panel-types.ts'

export type { PanelFocus, PanelFocusKind, RegistryDestination } from '../../dsh/client/chunk-contracts.ts'

/** 目标默认落的页签；模型的显式 destination 可改落模型关联页。 */
export function panelTabOfFocus(focus: PanelFocus, destination?: RegistryDestination): PanelTab {
  if (focus.kind === 'agent') return 'agents'
  return destination ?? (focus.kind === 'model' ? 'prompts' : 'models')
}

/**
 * 智能体目标是否在当前快照里；不在就返回 null（页签照切成智能体列表，但
 * 不改选中——不假装列表里有这个 agent）。模型 / 别名目标不在这里解析：
 * 目的页按自己的 space 与行模型定位。
 */
export function focusedAgentName(
  focus: PanelFocus,
  agents: readonly { readonly agentName: string }[],
): string | null {
  if (focus.kind !== 'agent') return null
  return agents.some((agent) => agent.agentName === focus.name) ? focus.name : null
}

/** 已挂起、等待目的页消费的一次跳转（页面持有）。 */
export interface FocusPending {
  readonly destination: PanelTab
  readonly focus: PanelFocus
}

/** 一次跳转请求的纯结果：目标页签 + 待目标页数据就绪后消费的目标。 */
export interface FocusOutcome {
  readonly tab: PanelTab
  /** 交给目的页在自身主数据就绪后定位 / 选中并消费的目标。 */
  readonly pending: FocusPending | null
}

/**
 * 跨页跳转的唯一纯入口：页面拿到结果后只做两件事——切页签、挂起目标。
 * 智能体目标同样等 `/agents` 就绪后再解析与选中（不在壳层凭旧快照假装命中），
 * 找不到时只切页签、不选中。
 */
export function routeFocusRequest(
  focus: PanelFocus,
  destination: RegistryDestination | undefined,
): FocusOutcome {
  const tab = panelTabOfFocus(focus, destination)
  if (tab === 'agents' || tab === 'models' || tab === 'prompts') {
    return { tab, pending: { destination: tab, focus } }
  }
  return { tab, pending: null }
}
