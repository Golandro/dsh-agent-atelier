/**
 * 编译探针：键打错，报错位置在调用方。
 * 期望：TS2345。
 */
import { testT } from '../../support/i18n.ts'

export const text = testT('panel.NOT_A_KEY')
