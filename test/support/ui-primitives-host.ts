/**
 * Vitest-only bridge to the real host `ui-primitives` browser bundle.
 *
 * 源码经 bare / `/client` 子路径 import 宿主原语（宿主模块加载器归一为同一条目）。
 * 测试里不能用 Vite 的 source plane（源码依赖 clsx 等未安装的 devDependencies，且
 * 会与宿主服务/渲染器形成第二份实例）；这里复用修好的宿主桩
 * `test/support/client-host.ts`，在 jsdom 中真实物化 `ui-primitives` 后按名转出。
 * 这不是替身 stub：导出的每个组件都是宿主 `lib/client.js` 真实物化的模块属性。
 */
import { hostRequire, installSlotBenchRuntime } from './client-host.ts'

await installSlotBenchRuntime()

const primitives = hostRequire('@deepseek-ai/dsh-client-ui-primitives/client') as Record<string, unknown>

export const Button = primitives.Button
export const Tag = primitives.Tag
export const Pill = primitives.Pill
export const SegmentedControl = primitives.SegmentedControl
export const SegmentedTabs = primitives.SegmentedTabs
export const Input = primitives.Input
export const Checkbox = primitives.Checkbox
export const Switch = primitives.Switch
export const PathLabel = primitives.PathLabel
export const IconRefreshOutlineRegular = primitives.IconRefreshOutlineRegular
export const IconCloseOutlineRegular = primitives.IconCloseOutlineRegular
export const IconChevronDownOutlineRegular = primitives.IconChevronDownOutlineRegular
export const IconChevronUpOutlineRegular = primitives.IconChevronUpOutlineRegular
export const IconChevronRightOutlineRegular = primitives.IconChevronRightOutlineRegular
export const IconCheckOutlineRegular = primitives.IconCheckOutlineRegular
export const IconSearchOutlineRegular = primitives.IconSearchOutlineRegular
