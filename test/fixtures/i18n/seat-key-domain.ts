/**
 * 编译探针：声明了 locale，但组件里用了别的命名空间的键。
 * 期望：TS2345。
 */
import type { ClientSlots } from '../../../src/dsh/client/index.ts'

declare const slots: ClientSlots

export const dispose = slots.register(
  { name: 'main', key: 'agent-atelier', locale: 'agentAtelier' },
  (props) => props.t('other.NOT_A_KEY'),
)
