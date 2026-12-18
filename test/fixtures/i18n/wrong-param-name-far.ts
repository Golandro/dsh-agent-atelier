/**
 * 编译探针：占位符参数名写成毫不相近的名字（typo 情形见 wrong-param-name.ts）。
 *
 * 期望：`TS2353`（"Object literal may only specify known properties"）。与 typo 的
 * `TS2561` 是同一族的两种提示：TS 只有在能猜出「你大概想写哪个」时才用 2561，
 * 所以两条探针合起来才覆盖「参数名错」这件事。
 */
import { testT } from '../../support/i18n.ts'

export const text = testT('panel.refresh.failed', { totally: 'boom' })
