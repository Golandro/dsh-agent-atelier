/**
 * `agentAtelier.views` 的页签来源快照（票 #155）。
 *
 * 把条目账本（`entriesOfSlot`）、条目标签 thunk 与 locale 订阅汇成一个
 * `getSnapshot` / `subscribe` 源：条目增删或语言变化时缓存失效并通知订阅者；
 * 无变化时同一快照引用稳定（供 `useSyncExternalStore` 比对）。
 *
 * 宿主 `resolveSlotLabel` 是 ui-slots 的运行期导出，本仓 dsh/client 层运行期不
 * import 宿主包；这里按等价语义本地解析 label（thunk 或字符串），条目未给 label
 * 时回退到条目 id。第三方条目只按元数据进入页签，未知 id 不参与任何分支判断。
 */
import type {} from './slot-contracts.ts'
import type { AtelierLocaleFace } from '../../client/index.ts'
import type { AtelierView, AtelierViewsSnapshot } from './slot-contracts.ts'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'

/** 视图条目槽 key；与 `SlotMap` 的声明一致。 */
export const ATELIER_VIEWS_SLOT = 'agentAtelier.views' as const

/** 快照源需要的最小 slots 面（宿主 `SlotRegistry` 的结构切片）。 */
export interface ViewsSlotsSource {
  /** 当前槽内每个 id 的胜出条目（已按 priority / order 排序）。 */
  entriesOfSlot(key: typeof ATELIER_VIEWS_SLOT): readonly StoredEntry[]
  /** 订阅槽的注册变化；返回取消订阅函数。 */
  subscribe(key: typeof ATELIER_VIEWS_SLOT, listener: () => void): () => void
}

/** 快照源需要的最小 locale 面。 */
export type ViewsLocaleSource = Pick<AtelierLocaleFace, 'subscribe'>

/** 页签来源快照源：可被 `useSyncExternalStore` 消费，并可显式卸载清理。 */
export interface ViewsSnapshotSource {
  /** 读取当前快照（无变化时返回同一引用）。 */
  getSnapshot(): AtelierViewsSnapshot
  /** 订阅快照失效通知；返回取消订阅函数。 */
  subscribe(listener: () => void): () => void
  /** 释放对 slots 与 locale 的订阅并清空监听者。 */
  dispose(): void
}

/**
 * 解析条目 label：thunk 每次读取当前语言；字符串原样；缺席回退条目 id。
 * @param label - 条目注册时给的 label。
 * @param id - 条目 id（回退值）。
 * @returns 展示用标签。
 */
function resolveLabel(label: string | (() => string) | undefined, id: string): string {
  const resolved = typeof label === 'function' ? label() : label
  return resolved === undefined ? id : resolved
}

/**
 * 从条目账本投影视图列表。
 * @param slots - 提供 `entriesOfSlot` 的 slots 面。
 * @returns 冻结的视图快照。
 */
function readViews(slots: ViewsSlotsSource): AtelierViewsSnapshot {
  const views: AtelierView[] = []
  for (const entry of slots.entriesOfSlot(ATELIER_VIEWS_SLOT)) {
    const id = entry.options.id
    if (id === undefined || id === '') continue
    views.push({ id, label: resolveLabel(entry.options.label, id) })
  }
  return Object.freeze({ views: Object.freeze(views) })
}

/**
 * 创建页签来源快照源并订阅 slots / locale。
 * @param slots - 宿主 slots 服务的最小面。
 * @param locale - 宿主 locale 服务的最小面。
 * @returns 快照源；调用方负责在卸载时调用 `dispose()`。
 */
export function createViewsSnapshotSource(
  slots: ViewsSlotsSource,
  locale: ViewsLocaleSource,
): ViewsSnapshotSource {
  let cached: AtelierViewsSnapshot | undefined
  const listeners = new Set<() => void>()
  const invalidate = (): void => {
    cached = undefined
    for (const listener of [...listeners]) listener()
  }
  const disposeSlots = slots.subscribe(ATELIER_VIEWS_SLOT, invalidate)
  const disposeLocale = locale.subscribe(invalidate)
  return {
    getSnapshot(): AtelierViewsSnapshot {
      if (cached === undefined) cached = readViews(slots)
      return cached
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose(): void {
      disposeSlots()
      disposeLocale()
      listeners.clear()
    },
  }
}
