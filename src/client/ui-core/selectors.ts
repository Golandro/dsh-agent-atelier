/**
 * 宿主快照选择器的稳定纯函数（#151 评审收口）。
 *
 * 选择器引用稳定，避免 `useSyncExternalStore` 选择钩子在每次渲染时换函数引用；
 * 页面壳与工作区页共用同一份实现。
 */
import type { AtelierView, AtelierViewsSnapshot } from '../../dsh/client/slot-contracts.ts'

/** 取整份快照的稳定选择函数（避免每次渲染换选择器引用）。 */
export function selectSnapshot<T>(snapshot: T): T {
  return snapshot
}

/** 取视图快照的稳定选择函数（避免每次渲染换选择器引用）。 */
export function selectViews(snapshot: AtelierViewsSnapshot): readonly AtelierView[] {
  return snapshot.views
}
