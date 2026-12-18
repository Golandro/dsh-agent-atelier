/** 面板首帧的工作空间范围推导；读宿主 hook 快照结构与 sessionStorage，不碰 React 或宿主。 */
import {
  deriveChoice,
  listStatusOf,
  readRemembered,
  writeRemembered,
} from './workspace-scope.ts'

import type {
  DerivedChoice,
  ScopeNotice,
  SessionListLike,
  WorkspaceListLike,
} from './workspace-scope.ts'

/**
 * 记住的工作空间已不存在：本次范围是被迫重选的，头部说明一次。
 *
 * 票 #108：模块级 `Object.freeze` 常量也要能键化——它在本模块加载期就算出来了，
 * 那时没有任何座位。所以这里只带 `textKey`，翻译留到渲染点（`panel-header`）。
 */
export const STALE_SCOPE_NOTICE: ScopeNotice = Object.freeze({
  severity: 'info',
  text: '上次的工作空间已不存在，已重新选择',
  textKey: 'scopeNotice.staleRemembered',
})

/** 首帧推导的输入：两个宿主 hook 快照 + 记住选择用的存储面（均允许缺席）。 */
export interface ScopeBootstrapInput {
  readonly workspaces: WorkspaceListLike | undefined
  readonly sessions: SessionListLike | undefined
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined
}

/** 首帧的范围推导：记忆的选择 → 当前会话 → 最近活跃 → 用户全局。 */
export function bootstrapScopeChoice(input: ScopeBootstrapInput): DerivedChoice {
  const list = input.workspaces
  const derived = deriveChoice({
    items: Array.isArray(list?.items) ? list.items : [],
    sessions: input.sessions,
    remembered: readRemembered(input.storage),
    // 列表还没就绪时 items 只是空占位，不能据此把记住的工作区判成失效。
    listsReady: listStatusOf(list) === 'ready',
  })
  // 记住的工作区已经没了：把这次被迫重选的结果记下来，别每次打开都提示一遍。
  if (derived.staleRemembered !== undefined) writeRemembered(input.storage, derived.choice)
  return derived
}
