/**
 * DSH 客户端连接器的 slots 注册面。泛页面实现归 src/client/；本模块只把
 * 宿主上下文接到 client 公共入口，并保留原有的入口 re-export。
 *
 * 票 #153：两座注册（`sidebar.panellist` 行 + `main` 面板）的类型取宿主真实声明
 * （`main` 取 ui-layout，`sidebar.panellist` 取 ui-sidebar），不再维护本地 slot 形状
 * 结构镜像；`main` 不再声明 `locale:` 座位（不合并 `LocaleNamespaceMap`），主 bundle
 * 组件改由 `apply` 安装的全局译者运行时取文案。
 */
import {
  AgentControlIcon,
  AgentControlPage,
  atelierTranslator,
  installTranslatorRuntime,
  registerAtelierLocales,
} from '../../client/index.ts'
import { createAgentControlScope } from './agent-control-scope.ts'

import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { AtelierLocaleFace, ScopeSource } from '../../client/index.ts'

export { AgentControlIcon, AgentControlPage }
export type { AgentControlPageProps } from '../../client/index.ts'

/** 侧栏行 id 与对应 `main` 面板键：同一字符串，两个座。 */
const PANEL_ID = 'agent-atelier'

/** 本插件 `apply` 收到的客户端上下文。 */
export interface ClientContext {
  /** 宿主 slots 注册服务（只取连接器用到的注入等待与注册两面，类型取宿主 `SlotRegistry`）。 */
  readonly slots: Pick<SlotRegistry, 'inject' | 'register'>
  /** 宿主字典服务（#90 探针一：`inject` 等待服务，与到达顺序无关）。 */
  readonly locale: AtelierLocaleFace
  /** 注册随上下文销毁的资源（cordis 的 effect）。 */
  effect(register: () => (() => void) | void, label?: string): void
  /** 读取已挂载的客户端服务（惰性，因为挂载顺序不保证）。 */
  get(name: string): unknown
}

/** 本入口等待的 cordis 客户端服务。 */
export const inject = ['slots', 'locale'] as const

/** 注册「智能体工坊」面板：左栏一行 + 该行选中的中央 `main` 面板。 */
export function apply(ctx: ClientContext): void {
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
  const scope = createAgentControlScope((name) => ctx.get(name))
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
        inject: (): { readonly scope: ScopeSource } => ({ scope }),
      },
      AgentControlPage,
    ))
}
