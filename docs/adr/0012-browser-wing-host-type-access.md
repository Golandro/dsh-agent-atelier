# 0012 — 浏览器翼的宿主类型接入与 `ui-primitives` 运行期例外

状态：**2026-12-18 落定**（来源：规格 [#151](https://github.com/Golandro/dsh-agent-atelier/issues/151)、决策集 [#150](https://github.com/Golandro/dsh-agent-atelier/issues/150)；实施票 #152 落守卫、测试宿主桩、依赖与 slot 契约类型，行为迁移与样式收口由 #153–#157 分票落地，术语表、概念地图与运行时契约的文档收口由 #158 完成）。本文修订 [ADR-0004](0004-runtime-cordis-service-base.md) 的「仅 cordis 可运行期 import」边界与 [ADR-0008](0008-domain-package-layout.md) 的「client 翼只经 `src/dsh/client/` 的面接触宿主」一条；只记决策摘要与指针，符号真相在 `src/`，现行文档入口见 [docs/README.md](../README.md)。

## 背景

- 浏览器翼此前对宿主包一刀切：任何 `@deepseek-ai/*` import（包括 type-only）都被 import 矩阵拒绝。结果是宿主 slot 的形状靠连接器里的结构镜像复述，宿主升级时镜像不会报错，只会悄悄对不上；测试宿主桩也拿不到宿主原语，只能用空桩顶替。
- ADR-0004 把边界定为「除 cordis 外的宿主包不可运行期 import」，ADR-0008 规定 client 翼只经 `src/dsh/client/` 暴露的面接触宿主。两条都没有区分「编译期取类型」与「运行期取实现」。

## 决策

### 1. 浏览器翼放开 type-only 的宿主包 import

浏览器翼五层——界面翼（`src/client/`）、连接器（`src/dsh/client/`）与 list / registry / editor 三个 chunk 子层——允许 type-only import 任意 `@deepseek-ai/*`。目的只有一个：编译期拿到宿主的真实声明，不再维护第二份 slot 形状镜像。type-only import 在转译期整条擦除，产物不因此多出任何运行期依赖。

### 2. 运行期只对宿主平台模块 `ui-primitives` 开例外

- 允许运行期 import 的只有一个包：`@deepseek-ai/dsh-client-ui-primitives`（bare 与 `/client` 子路径两种写法，宿主加载器把它们归一到同一个模块表条目）。
- 允许出现的层：界面翼主 bundle 源与 list / registry 两个 chunk。editor chunk 是 react-free 的 IIFE 产物，没有 require 通道，不放开；连接器（`src/dsh/client/`）只做注册，同样只准 type-only。**修订（#173，2026-12-20）**：editor chunk 随单入口 Vite 构建改为 CJS 发布 chunk（可由 Vite 拆出共享 chunk），仍保持 react-free 自绘、不引入 React 或宿主原语，运行期例外仍不放开；其余边界不变。
- 其余 `@deepseek-ai/*` 的运行期 import 在浏览器翼全部层仍然禁止。
- 依据：宿主把该包列为共享平台模块并以 `immediately` 方式加载，由宿主模块加载器直接解析，本包的运行期解析不经过自己的依赖图，也不依赖 `dsh.client.inject`。
- 宿主翼（`src/dsh/host/`）与各领域包不变：ADR-0004 的 cordis-only 边界继续约束它们。

### 3. 平台 external 清单只有一个来源

供 import 矩阵、chunk 构建、构建产物测试三方共用的平台 external 清单是 `scripts/platform-runtime.mjs` 导出的那一份：React 运行时面（`react` 与 automatic JSX 转换合成的 `react/jsx-runtime`）加上述宿主平台模块。任何一方都不抄第二份，否则会出现「守卫说允许、产物却把它内联」或反过来的漂移。构建产物测试的期望集合按源码的实际 import 推导，源码开始运行期 import 宿主原语时，断言自动要求产物把它留成 external require。**修订（#173，2026-12-20）**：供 import 矩阵与客户端 Vite 构建共用的平台 external 清单仍是 `scripts/platform-runtime.mjs` 的 `PLATFORM_EXTERNALS`；React 运行时面来自 `scripts/jsx-runtime.ts` 的 `REACT_EXTERNALS`（`react` 与 `react/jsx-runtime`），加上述宿主平台模块 `ui-primitives`。旧手写 chunk 构建与构建产物测试 `test/client-build.test.ts` 已随 #174 删除，当前没有构建单测，产物形状与源映射验收留待独立编辑器无头单测（#167/#169）；不再是三方共用。

### 4. 守卫先于代码

边界先写进矩阵与它的 self-test，再写代码（沿用 ADR-0008 的做法）。矩阵对每一层分别判定 type-only 与运行期两种 import；self-test 用合成源码断言「放行什么、拒绝什么」两面都有牙。

### 5. 类型接入的方式

- 分层接入，不建独立的类型检查岛。浏览器翼需要的宿主类型直接从已安装宿主包的**发布声明**取。
- 新内部 slot 契约模块 `src/dsh/client/slot-contracts.ts` 是本插件 slot 声明的唯一落点：以宿主 slot 表为唯一真相做声明合并，合并出面板内部的条目槽与全局座位上的两个数据钩子；契约只供本包内部使用，不进 `package.json` 的 `exports`。
- 两个数据钩子的快照类型用本仓的结构化切片声明，不转述宿主真实声明。已知互斥：宿主 `ui-workspace` 或 `ui-session` 的真实类型声明一旦与本契约进入同一个编译单元，就会因同名成员类型不同而报错——因此浏览器翼禁止 import 这两个包的类型。
- 连接器的两座注册（侧栏行与中央面板）已在实施票 #153 改用宿主真实声明（`main` 取 `ui-layout`、`sidebar.panellist` 取 `ui-sidebar`、`slots` 服务面取 `ui-renderer` 的 `SlotRegistry`）；本 ADR 只定类型来源与落点。

## 依赖面核对

| 面 | 结论 |
| --- | --- |
| `ui-primitives` | 宿主平台模块。运行期由宿主加载器解析，不进 `dsh.client.inject`；与 React 运行时面同等对待，只进 `devDependencies`（供类型与测试），不进 `peerDependencies`。 |
| `ui-sidebar` | 只为取 `sidebar.panellist` 的真实声明，type-only 消费：只进 `devDependencies`。 |
| `shortcuts`、`product-analytics` | 上一行那份真实声明的传递类型依赖，不装则被 `skipLibCheck` 静默吞掉；维护者选择补齐。同为 type-only：只进 `devDependencies`。 |
| 版本 | 三者与既有宿主包同钉一个精确版本，受 pin 守卫约束；升版时按升版 SOP 同时改 `package.json`、`pnpm-workspace.yaml` 与锁文件。 |

分层口径：运行期经本包依赖图消费的宿主包（`dsh.client.inject` 等待的客户端服务）进 `peerDependencies`；仅 type-only 消费的包与宿主平台模块只进 `devDependencies`。

## Considered Options

- **维持一刀切**：守卫简单，但类型镜像继续在宿主升级时静默漂移，且测试拿不到真实原语；否决。
- **浏览器翼整体放开运行期 import**：会把界面翼绑死到宿主实现，且宿主包不在本包依赖图内，运行期解析不可靠；否决——只对一个由宿主自己物化的平台模块开例外。
- **建独立的类型检查岛**：多一套 tsconfig 与命令，且与主程序的真实编译条件不一致；否决——分层接入，约束写在矩阵与契约模块里。
- **扩充测试宿主桩的空桩清单**：空桩是加载器桩按键错误的补丁，不是原语缺失；否决——照宿主的包内 chunk 键修正桩，删除空桩。

## Consequences

- import 矩阵、self-test 与守卫报告同步改写；平台清单三方同源。**修订（#173，2026-12-20）**：构建产物测试已删除，平台清单现为矩阵与客户端 Vite 构建两方同源（`PLATFORM_EXTERNALS`）。
- 测试宿主桩按宿主的「模块 id 加包内 chunk 文件名」登记 factory，宿主原语在 jsdom 下真实物化，后续把控件换成宿主原语的用例可以直接渲染。
- 浏览器翼禁止 import 宿主 `ui-workspace` 与 `ui-session` 的真实类型，这是一条长期约束：违反时编译期报错，不会被矩阵单独拦截。
- 依赖仍钉同一个精确版本；同大版本内保持非破坏兼容，小版本漂移用适配层或结构化声明处理（沿用规格 #151 的版本策略）。
- 术语表、概念地图与运行时契约的文档收口由 #158 完成，现行入口见 [GLOSSARY](../../GLOSSARY.md)、[client README](../client/README.md) 与 [dsh README](../dsh/README.md)。
