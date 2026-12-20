/**
 * 编译探针：英文缺键必须当场炸。
 * 期望：TS1360（"Property 'panel.title' is missing … but required in type Record<AtelierKey, string>"）。
 */
import type { AtelierKey } from '../../../src/client/locales/index.ts'

export const en = {
  'panel.tabs.label': 'Agent Atelier views',
} as const satisfies Record<AtelierKey, string>
