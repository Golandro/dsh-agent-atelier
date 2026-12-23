/**
 * DSH 客户端连接器的 slots 注册面。泛页面实现归 src/client/；本模块只把
 * 宿主上下文接到 client 公共入口，并保留原有的入口 re-export。
 *
 * 票 #153：两座注册（`sidebar.panellist` 行 + `main` 面板）的类型取宿主真实声明
 * （`main` 取 ui-layout，`sidebar.panellist` 取 ui-sidebar），不再维护本地 slot 形状
 * 结构镜像；`main` 不再声明 `locale:` 座位（不合并 `LocaleNamespaceMap`），主 bundle
 * 组件改由 `apply` 安装的全局译者运行时取文案。
 *
 * 票 #154：工作空间 / 会话数据链迁到宿主标准 hooks（`PropsRuntime<'main'>` 的
 * `useWorkspaces` / `useSessions`）；`main` 注册不再经 `inject` 注入 scope，连接器
 * 也不再读取宿主客户端服务（`ctx.get` 面随之移除）。
 *
 * 票 #155：`main` 声明唯一 child slot `agentAtelier.views`；四个内置条目在 `apply`
 * 时同步注册为轻量 React 入口，页签来源（条目账本 + 标签 thunk + slots / locale 订阅）
 * 汇入快照源，经注册面 `inject` 的 `useViews` 暴露给 `AgentControlPage`。
 *
 * 票 #211：`main` 注入面的 `controlClient` 座位由页面直接消费（类型为冻结端口
 * `ControlClient`）；本地 `$mount` 失败时 `resolveClientControl` 折回 REST，
 * 页面仍可挂载自救。
 */
import { useSyncExternalStore } from 'react'
import {
  ATELIER_VIEW_COMPONENTS,
  AgentControlIcon,
  AgentControlPage,
  atelierTranslator,
  installTranslatorRuntime,
  registerAtelierLocales,
} from '../../client/index.ts'
import { createViewsSnapshotSource } from './views-source.ts'
import { resolveClientControl } from './control-client.ts'
import { ATELIER_VIEW_IDS } from './slot-contracts.ts'

import type { AtelierMainInjected, AtelierViewId, AtelierViewsSnapshot } from './slot-contracts.ts'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { AtelierDict, AtelierKey, AtelierLocaleFace, AtelierT } from '../../client/index.ts'
import type { ViewsSnapshotSource } from './views-source.ts'
import type { ClientConfig } from './control-client.ts'

export { AgentControlIcon, AgentControlPage }
export type { AgentControlPageProps, AtelierMainInjected } from '../../client/index.ts'
export type { ClientConfig } from './control-client.ts'

/** 侧栏行 id 与对应 `main` 面板键：同一字符串，两个座。 */
const PANEL_ID = 'agent-atelier'

/** 内置条目的页签标签：按 id 的 typed map，字面量键让 ui-copy 提取器可见。 */
const PANEL_TAB_LABELS: Readonly<Record<AtelierViewId, (t: AtelierT<AtelierKey, AtelierDict>) => string>> = {
  agents: (t) => t('panel.tab.agents'),
  models: (t) => t('panel.tab.models'),
  prompts: (t) => t('panel.tab.prompts'),
  history: (t) => t('panel.tab.history'),
}

/** 本插件 `apply` 收到的客户端上下文。 */
export interface ClientContext {
  /** 宿主 slots 注册服务（注册、等待声明与页签来源需要的账本 / 订阅面，类型取宿主 `SlotRegistry`）。 */
  readonly slots: Pick<SlotRegistry, 'inject' | 'register' | 'entriesOfSlot' | 'subscribe'>
  /** 宿主字典服务（#90 探针一：`inject` 等待服务，与到达顺序无关）。 */
  readonly locale: AtelierLocaleFace
  /** 注册随上下文销毁的资源（cordis 的 effect）。 */
  effect(register: () => (() => void | Promise<void>) | void, label?: string): void
  /** 窄可选服务读取面（#200）：只用于探测 `remote`，不写进 `inject`。 */
  get(name: string): unknown
}

/** 本入口等待的 cordis 客户端服务。 */
export const inject = ['slots', 'locale'] as const

/**
 * 把页签来源快照源包成注册面 `inject` 的 `useViews` 选择钩子。
 * @param source - 视图快照源（getSnapshot / subscribe）。
 * @returns `AtelierMainInjected['useViews']`。
 */
function createUseViews(source: ViewsSnapshotSource): AtelierMainInjected['useViews'] {
  return function useViews<T>(selector: (snapshot: AtelierViewsSnapshot) => T): T {
    const snapshot = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
    return selector(snapshot)
  }
}

/** 注册「智能体工坊」面板：左栏一行 + 该行选中的中央 `main` 面板 + 四个视图条目。 */
export async function apply(ctx: ClientContext, config: ClientConfig = {}): Promise<void> {
  const pendingResolution = resolveClientControl({
    remote: ctx.get('remote'),
    search: typeof globalThis.location === 'undefined' ? undefined : globalThis.location.search,
    config,
  })
  const resolution = pendingResolution instanceof Promise
    ? await pendingResolution
    : pendingResolution
  const mountDispose = resolution.mountDispose
  if (mountDispose !== undefined) {
    ctx.effect(() => mountDispose, 'agent-atelier: rpc endpoint mount')
  }
  // 字典与全局译者运行时在首帧渲染前安装；effect 负责卸载（清理订阅，重挂载不泄漏）。
  ctx.effect(() => {
    const disposers = registerAtelierLocales(ctx.locale)
    const uninstallTranslator = installTranslatorRuntime(ctx.locale)
    return () => {
      uninstallTranslator()
      for (const dispose of disposers) dispose()
    }
  }, 'agent-atelier: locale')
  const t = atelierTranslator(ctx.locale)

  // 页签来源：条目账本 + label thunk + slots / locale 订阅汇成一个快照源。
  const viewsSource = createViewsSnapshotSource(ctx.slots, ctx.locale)
  ctx.effect(() => () => { viewsSource.dispose() }, 'agent-atelier: views source')
  const injected: AtelierMainInjected = {
    useViews: createUseViews(viewsSource),
    controlClient: resolution.client,
  }

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 5,
        // 侧栏行的文案不走 locale 座位：宿主自己解析列表标签（ui-sidebar 的
        // resolveSlotLabel），所以这里给一个 thunk，宿主在语言变化时重读。
        label: () => t('panel.title'),
      },
      AgentControlIcon,
    ),
  )
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        children: { 'agentAtelier.views': { kind: 'list', scope: 'root' } },
        inject: (): AtelierMainInjected => injected,
      },
      AgentControlPage,
    ))
  ctx.slots.inject('agentAtelier.views', () => {
    // 内置条目从唯一 id 常量派生：id 取常量，order 按位次（10 起、步长 10），
    // label 由 id 的 typed map 取得、组件由 ATELIER_VIEW_COMPONENTS 取得，
    // 不再维护第二份 id / order 清单。
    const disposers = ATELIER_VIEW_IDS.map((id, index) =>
      ctx.slots.register(
        {
          name: 'agentAtelier.views',
          id,
          order: (index + 1) * 10,
          label: () => PANEL_TAB_LABELS[id](t),
        },
        ATELIER_VIEW_COMPONENTS[id],
      ),
    )
    return () => {
      for (const dispose of disposers) dispose()
    }
  })
}
