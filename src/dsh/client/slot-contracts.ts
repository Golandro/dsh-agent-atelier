/**
 * 本插件的 slot 契约（#151 §2，Q6 / Q10 / Q16）：唯一类型声明落点。
 *
 * 宿主 `@deepseek-ai/dsh-client-ui-slots/client` 的 `SlotMap` 与标准钩子座位是唯一
 * 真相，这里只做 `declare module` 合并，不再复述第二份 slot 形状：
 *
 * - `SlotMap` 合并 `agentAtelier.views`——面板内部的四视图条目槽，由 `main` 面板声明为
 *   child slot。条目组件经 `PropsRuntime<'agentAtelier.views'>` 拿到 owner 的 `activeViewId`。
 * - `GlobalStandardProps` 合并 `useWorkspaces` / `useSessions`。宿主的真实声明由
 *   `ui-workspace` / `ui-session` 给出，但那两包的 d.ts 一旦与本模块进入同一个 program
 *   就会因成员类型不同报 TS2717——所以本仓只按范围推导实际读取的字段做结构化声明，
 *   浏览器翼**不得** import 真实的 `ui-workspace/client` 或 `ui-session/client`。
 *
 * 契约只供本包内部使用，不进 `package.json` 的 `exports`。
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

import type { SessionListLike, WorkspaceListLike } from '../../client/index.ts'
import type { ReadTokenCapableControlClient } from '../../control/index.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'

/** 面板内部条目槽的 owner props：面板壳每次渲染都传当前视图 id。 */
export interface AtelierViewsOwner {
  readonly activeViewId: string
}

/** 视图条目的页签元数据：由条目槽账本投影而来（id 按条目元数据、标签按当前语言解析）。 */
export interface AtelierView {
  /** 条目 id（list 槽的 `options.id`）；第三方条目按同一契约进入页签。 */
  readonly id: string
  /** 当前语言下的页签名（label thunk 解析结果；条目未提供 label 时回退 id）。 */
  readonly label: string
}

/** 页签来源快照：条目增删、顺序变化或 locale 切换后重新投影。 */
export interface AtelierViewsSnapshot {
  /** 按条目账本顺序（priority / order）排列的全部视图。 */
  readonly views: readonly AtelierView[]
}

/**
 * `main` 注册面 `inject` 的返回面（#151 B-2）：把视图快照选择钩子作为 props
 * 交给 `AgentControlPage`。宿主不会从注册选项反推这个面，组件 props 必须显式写出。
 */
export interface AtelierMainInjected {
  /**
   * 订阅页签来源快照并按 `selector` 投影；条目增删或语言变化时驱动组件重渲染。
   * @param selector - 快照到组件所需值的纯投影。
   * @returns 当前投影结果。
   */
  readonly useViews: <T>(selector: (snapshot: AtelierViewsSnapshot) => T) => T
  /**
   * 连接器按能力探测与调试口选出的控制客户端（#200）：RPC 主面就绪时走 RPC，
   * 否则落 REST；页面层目前仍保留自己的客户端创建，后续可改为消费此座位。
   */
  readonly controlClient?: ReadTokenCapableControlClient | undefined
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** 四个内置视图与第三方视图共用的条目槽；全部条目常驻，按 `activeViewId` 切 `hidden`。 */
    'agentAtelier.views': {
      kind: 'list'
      scope: 'root'
      owner: AtelierViewsOwner
    }
  }

  interface GlobalStandardProps {
    /** 宿主工作空间列表快照上的选择器钩子。 */
    useWorkspaces: SnapshotSelectorHook<WorkspaceListLike>
    /** 宿主会话列表快照上的选择器钩子。 */
    useSessions: SnapshotSelectorHook<SessionListLike>
  }
}

/** 四个内置条目的 id；数组顺序即页签顺序。 */
export const ATELIER_VIEW_IDS = ['agents', 'models', 'prompts', 'history'] as const

/** 内置条目 id 的类型。 */
export type AtelierViewId = (typeof ATELIER_VIEW_IDS)[number]
