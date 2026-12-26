/**
 * 模型关联页的状态提示纯视图（票 #217 从 model-links.tsx 拆出）。
 */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'

import type { ReactNode } from 'react'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'

interface ModelsStatusProps {
  readonly t: RegistryTranslator
  readonly message: string
  readonly alert?: boolean | undefined
  readonly onRetry?: (() => void) | undefined
}

export function ModelsStatus(props: ModelsStatusProps): ReactNode {
  return (
    <section
      className="models-page detail-closed"
      data-registry-view="models"
      aria-label={props.t('registry.page.models')}
    >
      <div
        className={props.alert === true ? 'list-chunk-status list-chunk-status-error' : 'list-chunk-status'}
        role={props.alert === true ? 'alert' : 'status'}
      >
        <p>{props.message}</p>
        {props.onRetry === undefined
          ? null
          : <Button variant="outline" size="sm" onClick={props.onRetry}>{props.t('shell.retry')}</Button>}
      </div>
    </section>
  )
}
