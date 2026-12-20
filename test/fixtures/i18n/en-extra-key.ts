/**
 * 编译探针：英文多键必须当场炸。
 * 期望：TS2353（"Object literal may only specify known properties"）。
 */
import type { AtelierKey } from '../../../src/client/locales/index.ts'

export const en = {
  'panel.title': 'Agent Atelier',
  'panel.NOT_A_KEY': 'nope',
} as const satisfies Record<AtelierKey, string>
