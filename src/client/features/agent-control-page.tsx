/** 面板壳：座位优先、缺席回退 HTTP 的单一 client 实例与快照状态机；工作区业务流程在 page.tsx。 */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEffect, useState } from 'react'

import { createHttpControlClient } from '../../control/client-contract/http-client.ts'
import { PAGE_ROOT_CLASS } from '../ui-core/class-names.ts'
import { STALE_SCOPE_NOTICE, bootstrapScopeChoice } from '../ui-core/scope-bootstrap.ts'
import { selectSnapshot, selectViews } from '../ui-core/selectors.ts'
import { readStateValue } from '../ui-core/state-request.ts'
import { cwdOf } from '../ui-core/workspace-scope.ts'
import { useAbortableLoad } from '../ui-react/abortable-load.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { AgentsWorkspace } from './page.tsx'
import * as pageStyles from './styles.css'

import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AtelierMainInjected, AtelierViewsOwner } from '../../dsh/client/slot-contracts.ts'
import type {} from '../../dsh/client/slot-contracts.ts'
import type { ControlClient } from '../../control/index.ts'
import type { ReactNode } from 'react'

/** 测试锚点：壳各态共用的 DOM 查询入口。 */
const PAGE_TEST_ID = 'agent-atelier-page'

/** `sessionStorage`，隐私模式下可能抛错：拿不到就不记住。 */
function sessionStorageOf(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage
  } catch {
    return undefined
  }
}

/**
 * 页面壳：座位优先、缺席回退 HTTP 的单一 client 实例 + 快照状态机（loading / error / 重试），
 * 域规则全在页面组件。
 *
 * 票 #153：文案经连接器安装的全局译者运行时取（`useTranslator`）；不再接收
 * 宿主 locale 座位合成的 `t`，也不向工作区透传 `t`。
 *
 * 票 #154：工作空间 / 会话范围改由宿主 `main` 座位的标准 hooks 提供（`PropsRuntime<'main'>`），
 * 在顶层无条件调用；首帧用 hook 快照 + sessionStorage 同步推导 `initialChoice`，
 * 首次快照直接带 cwd。不再经连接器 `inject` 的 `scope` 读服务，也不订阅自建链。
 *
 * 票 #155：`main` 注册声明 `agentAtelier.views` 子槽；本壳声明 `PropsRenderSlots<'agentAtelier.views'>`
 * 与注册面注入的 `AtelierMainInjected`，顶层调用 `useViews` 取页签元数据，把
 * `renderSlot('agentAtelier.views', { activeViewId })` 包成 `renderViews` 回调交给页面。
 *
 * 票 #211：连接器选出的 `props.controlClient` 座位是首选客户端；只有座位缺席
 * （`undefined`）时才惰性创建 `createHttpControlClient()` 回退实例。座位引用在
 * 整个挂载生命周期内稳定，不响应运行期换座位（换客户端须重挂载）。
 */
export type AgentControlPageProps = Pick<PropsRuntime<'main'>, 'useWorkspaces' | 'useSessions'>
  & PropsRenderSlots<'agentAtelier.views'>
  & AtelierMainInjected

export function AgentControlPage(props: AgentControlPageProps): ReactNode {
  const { t, T } = useTranslator()
  // 宿主全局座位上的两个数据钩子：顶层无条件调用（票 #154）。
  const workspaces = props.useWorkspaces(selectSnapshot)
  const sessions = props.useSessions(selectSnapshot)
  // 页签来源：注册面 inject 提供的视图快照选择钩子（顶层无条件调用）。
  const views = props.useViews(selectViews)
  // useState 惰性初始化：整个面板生命周期共用一个存储面与一个客户端实例。
  const [storage] = useState(sessionStorageOf)
  const [client] = useState<ControlClient>(() => props.controlClient ?? createHttpControlClient())
  // 首帧就要知道范围：用 hook 快照 + 记忆同步推导一次，首次快照直接带 cwd，避免先闪一次用户全局。
  const [boot] = useState(() => bootstrapScopeChoice({ workspaces, sessions, storage }))
  const initialChoice = boot.choice
  // 宿主重建 head / 插件重挂载时补一次（CSS 模块导出幂等的 ensure）。
  useEffect(() => { pageStyles.ensure?.() }, [])

  // 壳只读 `/state` 最小状态（#274 / #279）：启动一次，重试重跑同一个 loader。
  const page = useAbortableLoad(
    (signal) => readStateValue(client, { cwd: cwdOf(initialChoice), signal }),
    [client, initialChoice],
  )

  // 就绪后整个舞台交给工作区：作用域根仍由壳持有（token / 前缀样式 / 拖拽 closest）。
  if (page.status === 'ready') {
    return (
      <div className={PAGE_ROOT_CLASS} data-testid={PAGE_TEST_ID}>
        <AgentsWorkspace
          client={client}
          initialState={page.value}
          initialChoice={initialChoice}
          initialNotice={boot.staleRemembered === undefined ? undefined : STALE_SCOPE_NOTICE}
          useWorkspaces={props.useWorkspaces}
          storage={storage}
          views={views}
          renderViews={(owner: AtelierViewsOwner) => props.renderSlot('agentAtelier.views', owner)}
        />
      </div>
    )
  }
  // 引导态复用 list-chunk-status 的居中样式（加载中 / 失败 + 重试）。
  if (page.status === 'error') {
    return (
      <div className={PAGE_ROOT_CLASS} data-testid={PAGE_TEST_ID}>
        <div className="list-chunk-status" role="alert">
          <T k="shell.snapshot.failed" as="p" params={{ message: page.error }} />
          <Button variant="outline" size="sm" onClick={page.retry}>{t('shell.retry')}</Button>
        </div>
      </div>
    )
  }
  return (
    <div className={PAGE_ROOT_CLASS} data-testid={PAGE_TEST_ID}>
      <div className="list-chunk-status"><T k="shell.loading" as="p" /></div>
    </div>
  )
}
