/**
 * 编译探针（正向对照）：宿主真实注入的 `t` 座位必须能赋给组件声明的座位类型。
 *
 * 宿主渲染器合成的是 `TranslateNS<N>`，形状是 `(key: string, params?: Record<string,
 * unknown>) => string` —— 一份**无参级安全**的宽签名。本仓的 `AtelierT` 更窄
 * （按键切两个重载、参数名按字典收）。宽赋窄要过逆变检查，所以这条对照是
 * 「座位能当 prop 用」这件事的证明，不是修辞。
 */
import type { AtelierT } from '../../../src/contract/index.ts'
import type { AtelierDict, AtelierKey } from '../../../src/client/locales/index.ts'

/** 宿主 `Translate` 的形状（结构镜像，不 import 宿主包）。 */
type HostSeat = (key: string, params?: Record<string, unknown>) => string

declare const hostSeat: HostSeat

export const asDeclaredSeat: AtelierT<AtelierKey, AtelierDict> = hostSeat
