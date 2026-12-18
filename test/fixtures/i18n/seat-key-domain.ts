/**
 * 编译探针：声明了宿主真实存在的 locale 命名空间，但组件里用了别的命名空间的键。
 * 期望：TS2345（键域由宿主 LocaleNamespaceMap 约束）。
 */
import type { ClientContext } from '../../../src/dsh/client/index.ts'

declare const slots: ClientContext['slots']

export const dispose = slots.register(
  { name: 'main', key: 'agent-atelier', locale: 'sidebar' },
  (props) => props.t('panel.title'),
)
