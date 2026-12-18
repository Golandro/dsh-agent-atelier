/**
 * 测试侧宿主工作空间 hook 替身（票 #154）：给纯 props 组件的 `useWorkspaces` 入参。
 * 真实宿主用 `SnapshotSelectorHook` 暴露 `useWorkspaces`；组件测试只关心它返回的
 * 快照切片，不需要宿主渲染器。
 */
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkspaceListLike } from '../../src/client/ui-core/workspace-scope.ts'

/** 把一份结构切片包成宿主同形的快照选择函数；`undefined` 表示列表不可用。 */
export function workspacesHook(snapshot: WorkspaceListLike | undefined): SnapshotSelectorHook<WorkspaceListLike> {
  return <S,>(selector: (value: WorkspaceListLike) => S): S => selector(snapshot as WorkspaceListLike)
}

/** 列表不可用：hook 选择器读到的快照缺席。 */
export const UNAVAILABLE_WORKSPACES: SnapshotSelectorHook<WorkspaceListLike> = workspacesHook(undefined)

