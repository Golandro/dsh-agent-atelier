/**
 * 编译探针：带占位符的键漏传参数。
 * 期望：TS2345（该键不属于无参族）。
 */
import { testT } from '../../support/i18n.ts'

export const text = testT('panel.refresh.failed')
