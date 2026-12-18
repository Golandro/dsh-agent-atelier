/**
 * 编译探针：无占位符的键却给了参数。
 * 期望：TS2345。
 */
import { testT } from '../../support/i18n.ts'

export const text = testT('panel.title', { message: 'boom' })
