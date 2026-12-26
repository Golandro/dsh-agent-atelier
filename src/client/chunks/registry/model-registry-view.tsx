/**
 * 模型关联 chunk 入口（票 63 / #196 / #217 从 model-links.tsx 拆出）。
 *
 * 只做分支渲染：状态、effect、投影读取、写通道与聚焦解析都在
 * use-model-registry-view.ts；列表布局与详情壳在 models-page-view.tsx /
 * model-detail-pane.tsx 的纯 props 视图里。
 */
import { ModelsPageView } from './models-page-view.tsx'
import { ModelsStatus } from './models-status.tsx'
import { useModelRegistryView } from './use-model-registry-view.ts'

import type { ReactNode } from 'react'
import type { RegistryViewProps } from '../../../dsh/client/chunk-contracts.ts'

/** chunk 入口：UI 状态在这里，数据来自服务端 RegistryView 投影。 */
export function ModelRegistryView(props: RegistryViewProps): ReactNode {
  const controller = useModelRegistryView(props)
  switch (controller.kind) {
    case 'unwired':
      return <ModelsStatus t={props.t} message={props.t('registry.view.unwired')} />
    case 'error':
      return (
        <ModelsStatus
          t={props.t}
          alert
          message={props.t('registry.view.failed', { message: controller.message })}
          onRetry={controller.onRetry}
        />
      )
    case 'loading':
      return <ModelsStatus t={props.t} message={props.t('registry.view.loading')} />
    case 'ready':
      return <ModelsPageView {...controller.page} />
  }
}
