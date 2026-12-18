/**
 * #151 §2：slot 契约模块的契约。类型部分是编译期断言——vitest 不做类型检查，真正的
 * 判定在 `pnpm run typecheck`；这里把它们写成可执行的调用形状，而不是再抄一份类型。
 *
 * 期望来自规格，不来自实现：
 * - `agentAtelier.views` 是 `kind: 'list'`、`scope: 'root'` 的 child slot，owner 只给
 *   `activeViewId`（#151 §3 运行时契约表）；
 * - 两个标准钩子合并在宿主的全局座位上，快照形状与本仓现有的范围推导读的切片一致；
 * - 四个内置条目 id 及顺序：agents、models、prompts、history。
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import { ATELIER_VIEW_IDS } from '../src/dsh/client/slot-contracts.ts'

import type { AgentControlPageProps, SessionListLike, WorkspaceListLike } from '../src/client/index.ts'
import type {
  AtelierMainInjected,
  AtelierView,
  AtelierViewsSnapshot,
} from '../src/dsh/client/slot-contracts.ts'
import type {
  GlobalStandardProps,
  LocaleNamespaceMap,
  PropsRuntime,
  PropsRenderSlots,
  ScopeOf,
  SlotMap,
} from '@deepseek-ai/dsh-client-ui-slots/client'

/** 只在类型层调用两个钩子：运行期不执行，选择器入参由钩子的快照类型推出。 */
const selectScope = (standard: GlobalStandardProps) => ({
  items: standard.useWorkspaces((snapshot) => snapshot.items),
  byId: standard.useSessions((snapshot) => snapshot.byId),
})

describe('slot 契约（编译期）', () => {
  it('agentAtelier.views 是 root 作用域的 list slot', () => {
    expectTypeOf<SlotMap['agentAtelier.views']['kind']>().toEqualTypeOf<'list'>()
    expectTypeOf<ScopeOf<'agentAtelier.views'>>().toEqualTypeOf<'root'>()
  })

  it('条目组件从 owner 拿到 activeViewId', () => {
    expectTypeOf<PropsRuntime<'agentAtelier.views'>['activeViewId']>().toEqualTypeOf<string>()
  })

  it('全局座位上有 useWorkspaces / useSessions，选择器返回范围推导读的快照切片', () => {
    expectTypeOf(selectScope).returns.toEqualTypeOf<{
      items: WorkspaceListLike['items']
      byId: SessionListLike['byId']
    }>()
  })

  it('本仓不合并 LocaleNamespaceMap（agentAtelier 不是宿主 locale 命名空间）', () => {
    expectTypeOf<'agentAtelier' extends keyof LocaleNamespaceMap ? true : false>().toEqualTypeOf<false>()
  })

  it('页签来源快照与注入面：useViews 是按快照投影的选择钩子', () => {
    expectTypeOf<AtelierViewsSnapshot['views']>().toEqualTypeOf<readonly AtelierView[]>()
    expectTypeOf<AtelierMainInjected['useViews']>().toEqualTypeOf<
      <T>(selector: (snapshot: AtelierViewsSnapshot) => T) => T
    >()
  })

  it('AgentControlPageProps 显式组合 main 数据钩子、子槽渲染面与注入面', () => {
    expectTypeOf<AgentControlPageProps['useViews']>().toEqualTypeOf<AtelierMainInjected['useViews']>()
    expectTypeOf<AgentControlPageProps['renderSlot']>()
      .toEqualTypeOf<PropsRenderSlots<'agentAtelier.views'>['renderSlot']>()
    expectTypeOf<AgentControlPageProps['useWorkspaces']>()
      .toEqualTypeOf<GlobalStandardProps['useWorkspaces']>()
    expectTypeOf<AgentControlPageProps['useSessions']>()
      .toEqualTypeOf<GlobalStandardProps['useSessions']>()
  })
})

describe('内置条目 id', () => {
  it('四个内置视图的 id 与顺序', () => {
    expect(ATELIER_VIEW_IDS).toEqual(['agents', 'models', 'prompts', 'history'])
  })
})
