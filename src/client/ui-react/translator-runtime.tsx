/**
 * 全局译者运行时（票 #153）。
 *
 * 三层译者：
 * - `t`：翻译键服务，由宿主 `ctx.locale` 的 `bind` 提供（本模块只经可注入的
 *   `AtelierLocaleFace` 结构镜像读它，不直接依赖宿主包）；
 * - `TransText`：平台无关实现（`trans-text.tsx` 的 `createTransText(t)`），基于 `t`
 *   提供参数、语义元素与未注册键诊断；
 * - `T`：本运行时对 `TransText` 的封装，由连接器在 `apply` 时统一安装。
 *
 * 运行时订阅 locale face 的 `getSnapshot()` / `subscribe()`，按 locale revision
 * 生成新的 `t` 引用并重新 `createTransText(t)` 得到新的 `T`（同一 revision 内引用
 * 稳定）。主 bundle 组件经 `useTranslator()` 取当前 `t` 与 `T`，不保留显式 `t`
 * props 通道；独立 chunk 仍由挂载器经 `ChunkTranslator` 接收 `t`。全局只有一个由
 * 连接器管理的运行时：新的安装先释放旧订阅，卸载清理订阅。
 */
import { useSyncExternalStore } from 'react'
import { atelierTranslator } from '../locales/index.ts'
import { createTransText } from './trans-text.tsx'

import type {
  AtelierDict,
  AtelierKey,
  AtelierLocaleFace,
  AtelierT,
} from '../locales/index.ts'
import type { BoundTransText } from './trans-text.tsx'

/** 本仓命名空间绑定的译者座位类型。 */
export type AtelierTranslator = AtelierT<AtelierKey, AtelierDict>

/** 一次 locale revision 对应的运行时快照：`t` 与被 `T` 封装的绑定组件。 */
export interface TranslatorRuntimeSnapshot {
  /** 产生这份快照的 locale revision。 */
  readonly revision: number
  /** 当前译者的翻译键服务（每个 revision 换新引用）。 */
  readonly t: AtelierTranslator
  /** 当前 `t` 上 `createTransText` 封装的 `T`（每个 revision 换新引用）。 */
  readonly T: BoundTransText
}

let snapshot: TranslatorRuntimeSnapshot | undefined
let releaseLocale: (() => void) | undefined
let installation = 0
const listeners = new Set<() => void>()

/**
 * 从 locale face 派生当前 revision 的 `t` 引用。
 *
 * 宿主的 `bind` 按命名空间返回稳定函数（读活动语言发生在调用时）；这里像宿主渲染器
 * 一样经 `atelierTranslator(locale)` 取绑定座位，并在每次 revision 包一层新引用，
 * 使 `React.memo` / `createTransText(t)` 靠身份换型与重渲染。
 */
function deriveTranslator(locale: AtelierLocaleFace): AtelierTranslator {
  const translate = atelierTranslator(locale) as unknown as (key: string, params?: Record<string, string>) => string
  return ((key: string, params?: Record<string, string>) => {
    if (params === undefined) return translate(key)
    return translate(key, params)
  }) as AtelierTranslator
}

function buildSnapshot(locale: AtelierLocaleFace, revision: number): TranslatorRuntimeSnapshot {
  const t = deriveTranslator(locale)
  return Object.freeze({ revision, t, T: createTransText(t) })
}

function getSnapshot(): TranslatorRuntimeSnapshot {
  if (snapshot === undefined) {
    throw new Error(
      'Agent Atelier translator runtime is not installed; the connector apply() installs it, ' +
      'or tests/embedding install the same runtime through installTranslatorRuntime(locale).',
    )
  }
  return snapshot
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function notify(): void {
  for (const listener of [...listeners]) listener()
}

/**
 * 安装全局译者运行时（连接器 `apply` 调用；测试 / 嵌入传入可注入的 locale face）。
 *
 * 安装时读取初始 revision 并订阅 locale face；revision 变化时换新的 `t` / `T` 并
 * 通知已挂载组件。再次安装会先释放上一份 locale 订阅（全局只有一个运行时）。
 *
 * @param locale - 状态服务（`ctx.locale` 或测试 / 嵌入的 locale face）。
 * @returns 卸载函数：释放 locale 订阅并清空运行时；过期卸载函数是空操作。
 */
export function installTranslatorRuntime(locale: AtelierLocaleFace): () => void {
  releaseLocale?.()
  releaseLocale = undefined
  snapshot = undefined
  const token = ++installation
  let revision = locale.getSnapshot().revision
  snapshot = buildSnapshot(locale, revision)
  const release = locale.subscribe(() => {
    if (token !== installation) return
    const next = locale.getSnapshot().revision
    if (next === revision) return
    revision = next
    snapshot = buildSnapshot(locale, revision)
    notify()
  })
  releaseLocale = release
  return () => {
    if (token !== installation) return
    installation += 1
    release()
    releaseLocale = undefined
    snapshot = undefined
  }
}

/**
 * 主 bundle 组件读取全局译者的 hook：返回当前 revision 的 `t` 与 `T`。
 *
 * 订阅运行时快照（uSES；server render 也读同一快照）；locale 切换导致组件重渲染并
 * 换新引用。组件不接收显式 `t` props。
 *
 * @returns 当前运行时快照（含 `t` / `T` / `revision`）。
 */
export function useTranslator(): TranslatorRuntimeSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
