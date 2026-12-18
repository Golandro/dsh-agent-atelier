/**
 * list chunk 私有的极薄适配器：旧层标签 / 诊断徽标 token → 宿主 `Tag` 的 tone。
 *
 * 两个发布 chunk 不能互相 import（跨 chunk 共享只发生在各自 chunk 内部），
 * 所以 registry chunk 有自己的一份同口径映射。
 */
import type { TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LayerTag } from './rows.ts'

/** 旧层标签（workspace / user / bundled）与诊断徽标（err / warn）的 tone 映射。 */
export function toneOf(tag: LayerTag | 'err' | 'warn'): TagTone {
  switch (tag) {
    case 'workspace':
      return 'info'
    case 'user':
      return 'neutral'
    case 'bundled':
      return 'outline'
    case 'err':
      return 'danger'
    case 'warn':
      return 'warning'
  }
}
