/**
 * registry chunk 私有的极薄适配器：旧 `tag-*` 类名 / 预览 tone → 宿主 `Tag` 的 tone。
 *
 * chunk 之间不能共享代码（list chunk 有自己的一份）；registry 内所有页共享这一处。
 */
import type { TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** 旧 tag 类名与预览的短 tone 共用一套映射；未知 token 退回宿主默认 outline。 */
export function toneOf(token: string): TagTone {
  switch (token) {
    case 'tag-ok':
    case 'ok':
      return 'success'
    case 'tag-warn':
    case 'warn':
      return 'warning'
    case 'tag-err':
    case 'err':
      return 'danger'
    case 'tag-dim':
    case 'dim':
      return 'quiet'
    case 'tag-bundled':
      return 'outline'
    case 'tag-scope':
      return 'neutral'
    case 'tag-workspace':
      return 'info'
    case 'tag-user':
      return 'neutral'
    default:
      return 'outline'
  }
}
