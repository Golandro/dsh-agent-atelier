/**
 * 浏览器产物的**平台 external 清单**：唯一来源（#151 §8，Q19-2）。
 *
 * 三个消费方读同一份，谁也不抄第二份：
 *   - `scripts/checklist/matrix.mjs`：矩阵放行哪些运行期模块（`hostRuntime`）；
 *   - `scripts/build-chunks.mjs`：chunk 构建把哪些说明符保持 external；
 *   - `test/client-build.test.ts`：产物里的非相对 require 必须落在清单内。
 *
 * 清单 = React 运行时面（`scripts/jsx-runtime.mjs`，automatic JSX 的口径）+ 宿主
 * 平台模块 `ui-primitives`。后者是浏览器翼唯一允许运行期 import 的宿主包：宿主把
 * 它列进 `PLATFORM_MODULES`、以 `immediately: true` 加载，模块加载器把 bare 与
 * `/client` 子路径归一到同一个模块表条目，所以运行期解析不依赖 `dsh.client.inject`。
 */
import { REACT_EXTERNALS } from './jsx-runtime.mjs'

/** 宿主平台模块 `ui-primitives` 的两个说明符写法；矩阵与构建必须同认。 */
export const PRIMITIVES_EXTERNALS = [
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-primitives/client',
]

/** 浏览器产物全部由宿主平台注入的运行时模块，打包时保持 external。 */
export const PLATFORM_EXTERNALS = [...REACT_EXTERNALS, ...PRIMITIVES_EXTERNALS]
