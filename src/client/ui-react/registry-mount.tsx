/**
 * Registry chunk 挂载缝（票 59）。
 *
 * - loadRegistryChunk() 懒加载 lib/client.registry.js；两个 registry 视图共用
 *   同一个 chunk，宿主对同一 chunk 的并发加载自带去重（importChunk 的
 *   pendingArrival），所以这里不另建缓存。
 * - 加载中 / 失败带明确文案，失败态 role=alert 且带「重试」——重试重新走一次
 *   require.async，不白屏。
 * - chunk 视图只收纯数据（既含 `refreshKey` 刷新信号）、聚焦目标与 on* 回调；
 *   本挂载器不把 client / service 对象递进去。
 * - 样式归属：页面样式仍由主 bundle 的 data-plugin 标记注入；挂载器与 chunk
 *   都不建 style 元素，宿主 claimStyles/removeOwnedStyles 不会摘掉页面样式。
 */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useAbortableLoad } from './abortable-load.ts'
import { useTranslator } from './translator-runtime.tsx'
import { loadRegistryChunk } from '../../dsh/client/chunk-loader.ts'
import { nsClass } from '../ui-core/class-names.ts'

import type { RegistryViewProps } from '../../dsh/client/chunk-contracts.ts'
import type { ReactNode } from 'react'

export type RegistryViewKind = 'models' | 'prompts'

export interface RegistryMountProps extends Omit<RegistryViewProps, 't'> {
  readonly view: RegistryViewKind
}

/**
 * 加载态文案（票 #101）：两个页各有一对「加载中 / 加载失败」键。
 *
 * 不用「表 + `t(table[view].loading)`」：那是动态键，提取器看不到值（#87 Q8）。
 * 页名也不再拼进模板串——`t(`${label}加载中…`)` 同样是动态键。
 */
function loadingCopy(t: RegistryViewProps['t'], view: RegistryViewKind): string {
  switch (view) {
    case 'models':
      return t('registry.mount.models.loading')
    case 'prompts':
      return t('registry.mount.prompts.loading')
  }
}

function failedCopy(t: RegistryViewProps['t'], view: RegistryViewKind, message: string): string {
  switch (view) {
    case 'models':
      return t('registry.mount.models.failed', { message })
    case 'prompts':
      return t('registry.mount.prompts.failed', { message })
  }
}

export function RegistryMount(props: RegistryMountProps): ReactNode {
  // chunk 懒加载与失败重试走共享状态机（票 26 / 簇 G）。
  const chunk = useAbortableLoad(loadRegistryChunk)
  const { t } = useTranslator()

  if (chunk.status === 'loading') {
    return <div className="list-chunk-status">{loadingCopy(t, props.view)}</div>
  }
  if (chunk.status === 'error') {
    return (
      <div className="list-chunk-status list-chunk-status-error" role="alert">
        <p>{failedCopy(t, props.view, chunk.error)}</p>
        <Button variant="outline" size="sm" onClick={chunk.retry}>{t('shell.retry')}</Button>
      </div>
    )
  }
  // chunk 契约的返回类型是 unknown（chunk 侧不依赖 React 类型）；这里与列表挂载器同样收窄成组件签名。
  const View = (props.view === 'models'
    ? chunk.value.ModelRegistryView
    : chunk.value.PromptRegistryView) as (viewProps: RegistryViewProps) => ReactNode
  return (
    <div className={nsClass('registry-mount')}>
      <View
        // 译者座位随 props 下传到 chunk（票 #100）：chunk 拿不到 ctx.locale。
        t={t}
        refreshKey={props.refreshKey}
        focus={props.focus ?? null}
        onFocusConsumed={props.onFocusConsumed}
        onRequestFocus={props.onRequestFocus}
        onRegistryWrite={props.onRegistryWrite}
        registryWriteBusy={props.registryWriteBusy}
        onChainReport={props.onChainReport}
        onRegistryView={props.onRegistryView}
        onGroupAvailability={props.onGroupAvailability}
        onPromptLineage={props.onPromptLineage}
        onAgentList={props.onAgentList}
        onPreviewRequest={props.onPreviewRequest}
      />
    </div>
  )
}
