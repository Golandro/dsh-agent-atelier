/** 面板壳：唯一 HTTP client 与快照状态机；工作区业务流程在 page.tsx。 */
import { useEffect, useState } from 'react'

import { createHttpControlClient } from '../../control/http-client.ts'
import { PAGE_ROOT_CLASS } from '../ui-core/class-names.ts'
import { STALE_SCOPE_NOTICE, bootstrapScopeChoice } from '../ui-core/scope-bootstrap.ts'
import { cwdOf } from '../ui-core/workspace-scope.ts'
import { useAbortableLoad } from '../ui-react/abortable-load.ts'
import { createTransText } from '../ui-react/trans-text.tsx'
import { AgentsWorkspace } from './page.tsx'
import * as pageStyles from './styles.css'

import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import type { ScopeSource } from '../ui-core/workspace-scope.ts'
import type { ReactNode } from 'react'

/** 测试锚点：壳各态共用的 DOM 查询入口。 */
const PAGE_TEST_ID = 'agent-atelier-page'

/**
 * 页面壳：唯一 client 实例 + 快照状态机（loading / error / 重试），域规则全在页面组件。
 *
 * 票 #95：`t` 由宿主渲染器的 `locale:` 座位注入（`main` 条目的注册声明了
 * 命名空间），壳把它原样交给工作区；壳自己只用两条引导态文案。
 */
export interface AgentControlPageProps {
  /** 工作空间范围的宿主读面（票 37）。 */
  readonly scope: ScopeSource
  /** 译者座位（票 #95）：引导态文案从这里取。 */
  readonly t: AtelierT<AtelierKey, AtelierDict>
}

export function AgentControlPage({ scope, t }: AgentControlPageProps): ReactNode {
  // useState 惰性初始化：整个面板生命周期共用一个 HTTP 客户端实例。
  const [client] = useState(createHttpControlClient)
  // 首帧就要知道范围：先在壳里推导一次，首次快照直接带 cwd，避免先闪一次用户全局。
  const [boot] = useState(() => bootstrapScopeChoice(scope))
  const initialChoice = boot.choice
  // 宿主重建 head / 插件重挂载时补一次（CSS 模块导出幂等的 ensure）。
  useEffect(() => { pageStyles.ensure?.() }, [])

  // 快照状态机与三处懒加载共用（票 26 / 簇 G）：挂载即读一次，重试重跑同一个 loader。
  const page = useAbortableLoad(
    (signal) => client.snapshot({ signal, cwd: cwdOf(initialChoice) }),
    [client, initialChoice],
  )

  const T = createTransText(t)

  // 就绪后整个舞台交给工作区：作用域根仍由壳持有（token / 前缀样式 / 拖拽 closest）。
  if (page.status === 'ready') {
    return (
      <div className={PAGE_ROOT_CLASS} data-testid={PAGE_TEST_ID}>
        <AgentsWorkspace
          client={client}
          initialSnapshot={page.value}
          initialChoice={initialChoice}
          initialNotice={boot.staleRemembered === undefined ? undefined : STALE_SCOPE_NOTICE}
          scope={scope}
          t={t}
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
          <button type="button" className="btn btn-sm" onClick={page.retry}>{t('shell.retry')}</button>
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
