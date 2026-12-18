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

import type { SessionListLike, WorkspaceListLike } from '../src/client/index.ts'
import type {
  GlobalStandardProps,
  LocaleNamespaceMap,
  PropsRuntime,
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
})

describe('内置条目 id', () => {
  it('四个内置视图的 id 与顺序', () => {
    expect(ATELIER_VIEW_IDS).toEqual(['agents', 'models', 'prompts', 'history'])
  })
})
