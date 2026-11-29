/**
 * 编译探针：占位符参数名写错。
 * 期望：TS2353。
 */
import { testT } from '../../support/i18n.ts'

export const text = testT('panel.refresh.failed', { mesage: 'boom' })
