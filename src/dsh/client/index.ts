/**
 * DSH 客户端连接器的 slots 注册面。泛页面实现归 src/client/；本模块只把
 * 宿主上下文接到 client 公共入口，并保留原有的入口 re-export。
 *
 * 票 #95：注册面把「译者座位」建模进来。宿主的真实 `register` 用
 * `ComposedProps` 把 `locale:` 座位合成到组件 props 上；这里不复刻整个
 * `ComposedProps`（那要 import 宿主包），而是镜像出本仓用到的两份份额：
 * 目标 slot 的 owner props 与本命名空间的 `t`。不建模的话，
 * `component: (props: never) => unknown` 会让「声明了 `locale:` 座位但组件
 * 收不到 `t`」照样编译通过（#92 Q2）。
 */
import {
  ATELIER_NS,
  AgentControlIcon,
  AgentControlPage,
  atelierTranslator,
  registerAtelierLocales,
} from '../../client/index.ts'
import { createAgentControlScope } from './agent-control-scope.ts'

import type {
  AtelierDict,
  AtelierKey,
  AtelierLocaleFace,
  AtelierT,
  PropsLocale,
  ScopeSource,
} from '../../client/index.ts'

export { AgentControlIcon, AgentControlPage }
export type { AgentControlPageProps } from '../../client/index.ts'

/** 侧栏行 id 与对应 `main` 面板键：同一字符串，两个座。 */
const PANEL_ID = 'agent-atelier'

/**
 * 本仓命名空间 → 键 union 与字典。只有一张表，键真相仍在中文字典
 * （`keyof typeof zh`），这里只是把它接到注册面的座位推导上。
 */
interface AtelierLocaleNamespaces {
  readonly agentAtelier: { readonly keys: AtelierKey; readonly dict: AtelierDict }
}

/** 注册面能声明的命名空间；写错名字在这里就是编译错误。 */
export type LocaleNamespace = keyof AtelierLocaleNamespaces & string

/**
 * 座位推导：声明了命名空间就得到该命名空间的 `t`，没声明就没有 `t`。
 * 这正是「不声明 `locale` 却解构 `t`」在注册点报错的机制。
 */
type LocaleSeat<N> = N extends LocaleNamespace
  ? PropsLocale<AtelierLocaleNamespaces[N]['keys'], AtelierLocaleNamespaces[N]['dict']>
  : object

/** 每个目标 slot 的 owner props（宿主 SlotMap 的 owner 份额，结构镜像）。 */
interface SlotOwnerProps {
  /** `sidebar.panellist`：侧栏行图标，宿主传尺寸与选中态。 */
  'sidebar.panellist': { readonly size: number; readonly active: boolean }
  /** `main`：中央面板，宿主不传任何 owner props。 */
  main: Record<never, never>
}

/** 注册面认识的目标 slot。 */
export type SlotName = keyof SlotOwnerProps & string

/** 一个 slot 的注册选项：`list` 形态带 id / order / label，`keyed` 形态带 key。 */
export type RegistrationOptions<K extends SlotName, N> = {
  readonly name: K
  /** 本条目文案所属的字典命名空间；声明它就把 `t` 座位加进组件 props。 */
  readonly locale?: N
} & (K extends 'sidebar.panellist'
  ? {
      readonly id: string
      readonly order?: number | undefined
      readonly label?: string | (() => string) | undefined
    }
  : {
      readonly key: string
    })

/**
 * 组件收到的合成 props：owner 份额 + 注册方业务面 + 座位（声明了才有）。
 *
 * 导出是为了让类型测试能在**注册面自己的类型**上断言「不声明 locale 却解构
 * t」与「声明了 locale 但键域写错」这两类错误，而不是在别处复制一份等价形状。
 */
export type ComposedRegistrationProps<K extends SlotName, I extends object, N> =
  SlotOwnerProps[K] & I & LocaleSeat<N>

/** 注册面的 slots 形状（导出供类型测试在真签名上断言座位推导）。 */
export interface ClientSlots {
  inject(name: string, register: () => () => void): void
  /**
   * 注册一个条目。
   *
   * 两处细节缺一不可，否则「组件要 `t` 但注册没声明座位」会静默通过：
   *
   * 1. `register` 写成**函数类型的属性**而不是方法签名——方法签名的参数是
   *    双变的（`strictFunctionTypes` 不作用于方法），属性写法才让参数位置
   *    逆变。
   * 2. 组件参数包一层 `NoInfer`——不包的话推断会从组件的 props 反推 `I`，
   *    把组件要的 `t` 直接塞进合成 props，于是「没声明座位」也能推出来。
   *    座位只能来自注册选项。
   */
  register: <
    K extends SlotName,
    I extends object = Record<never, never>,
    N extends LocaleNamespace | undefined = undefined,
  >(
    options: RegistrationOptions<K, N> & { readonly inject?: () => I },
    component: (props: NoInfer<ComposedRegistrationProps<K, I, N>>) => unknown,
  ) => () => void
}

/** 本插件 `apply` 收到的客户端上下文。 */
export interface ClientContext {
  readonly slots: ClientSlots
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
  // 字典必须在任何声明了 locale 座位的条目首次渲染前注册好；effect 负责卸载。
  ctx.effect(() => {
    const disposers = registerAtelierLocales(ctx.locale)
    return () => { for (const dispose of disposers) dispose() }
  }, 'agent-atelier: dictionaries')
  const t: AtelierT<AtelierKey, AtelierDict> = atelierTranslator(ctx.locale)
  const scope = createAgentControlScope((name) => ctx.get(name))
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 5,
        // 侧栏行的文案不走 t 座位：宿主自己解析列表标签（ui-sidebar 的
        // resolveSlotLabel），所以这里给一个 thunk，宿主在语言变化时重读。
        // 声明 locale 反而会合成一个没人用的 t，故不声明。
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
        locale: ATELIER_NS,
        inject: (): { readonly scope: ScopeSource } => ({ scope }),
      },
      AgentControlPage,
    ))
}
