# Client 核心接口参考

状态：**现行专题（2026-12-17）**。本页是「核心 API reference」的 client 域页：按外置覆盖清单的 Tier A → Tier B 顺序覆盖 client 域符号，并补充三个 client 域导出 class 与 `dsh/client` 接线恢复条目（C1–C5）；条目写法见 [docs/README.md](../README.md) 的「reference 条目模板」。**签名与字段类型以源码为准，本页只写契约与行为**，不复制签名、不写教程、不写 `path:line` 锚点；反引号里的源码路径必须真实存在。

> 权威顺序：类型与字段形状以 [src/client/locales/zh.ts](../../src/client/locales/zh.ts)、[src/client/ui-core/workspace-scope.ts](../../src/client/ui-core/workspace-scope.ts)、[src/client/chunks/registry/registry-model.ts](../../src/client/chunks/registry/registry-model.ts) 与 [src/dsh/client/chunk-contracts.ts](../../src/dsh/client/chunk-contracts.ts) 等源码为准；工作空间范围语义以 [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md) 为准；提示词预览数据来源以 [ADR-0009](../adr/0009-prompt-preview-data-source.md) 为准；诊断跨 wire 键化以 [ADR-0010](../adr/0010-diagnostic-wire-keys.md) 为准；文档组织约定见 [ADR-0011](../adr/0011-document-organization-and-reader-split.md)；i18n 概念与判据见 [i18n.md](./i18n.md)。

## AtelierKey

### 1. 一句话职责

`AtelierKey` 是界面文案键的单一联合类型，回答「UI 可以写哪些翻译键」；不负责键的运行时注册，也不保存译文。

### 2. 定义 / 入口

- **定义**：`src/client/locales/index.ts`，由默认导出的 `zh` 字典推导（`keyof typeof zh`）。
- **域内 barrel**：`src/client/locales/index.ts` 定义并再导出。
- **公共出口**：`src/client/index.ts` 导出类型 `AtelierKey`。
- **消费方**：`src/contract/locale.ts` 的 `AtelierT` / `Placeholders` / `NoParamKeys` / `WithParamKeys` 以它参数化；`src/dsh/client/chunk-contracts.ts` 的译者座位类型由它组合。

### 3. 行为契约

- 键的唯一真相是 `zh` 对象的键：无生成文件，无第二份键清单。
- 键形必须通过宿主 `LOCALE_KEY` 的形状约束 `/^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/`；命名约定为 UI 键 `<area>.<subject>.<role>`，诊断键 `diagnostic.<family>.<camelCode>[.<slot>]`，界面状态提示键 `scopeNotice.<camelCode>`（后者不是 wire 诊断，没有 diagnostic code）。
- 占位符写在译文模板的 `{name}` 里；`src/contract/locale.ts` 从中提取参数名，并按「无参键 / 带参键」把翻译函数拆成两族，带参键必须给全该键的占位符。
- `AtelierKey` 同时约束英文字典与 `AtelierT` 的调用面；`AtelierT` 的泛型参数是键联合与字典类型，不是任意字符串。

### 4. 不变量与状态 / 生命周期

- 键集合随中文字典静态固定；新增、改名或删除键必须同时改中英字典与调用点。
- 编译期类型是唯一「键是否合法」的判据；运行期键查找由宿主 `t` 负责。
- 具体键数与对照以 `node scripts/check.mjs --keys` 和 `test/i18n.test.ts` 的交叉核对为准，不在此写死。

### 5. 错误与失败语义

- 类型层：写出未定义键、漏传或多传占位符参数、传错参数名都会在类型检查报错（由 `test/i18n-types.test.ts` 钉住）。
- 运行期：`AtelierKey` 本身无运行时错误；宿主 `t` 查不到键时按宿主契约返回键名本身，由 `createTransText` 一侧合成 `UnregisteredTranslationKeyError` 并决定记录或抛出。

### 6. 扩展点

- 追加界面键：只改 `src/client/locales/zh.ts`，`AtelierKey` 自动更新；同步补 `src/client/locales/en.ts`，不要新建平行键表。
- 新增诊断键：键要落在诊断键闭集 `src/contract/diagnostics.ts` 的范围内，再在 zh/en 补译；服务端只发射键名与参数。
- 新增命名空间或字典族须扩展 `src/dsh/client/index.ts` 的注册面类型并走 `registerAtelierLocales`，不要绕过 `ATELIER_NS` 单独注册。

### 7. 示例或测试指针

- 调用方：`src/client/ui-react/trans-text.tsx`（展示原语）、`src/client/locales/index.ts`（注册/座位）、`src/dsh/client/chunk-contracts.ts`（chunk 译者座位）。
- 测试：`test/i18n.test.ts`（键集与占位符对账）、`test/i18n-types.test.ts`（类型层错键与参数断言）、`test/host-client-t-seat.test.tsx`、`test/chunk-i18n.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0010 诊断跨 wire 键化](../adr/0010-diagnostic-wire-keys.md)、[ADR-0011 文档组织与读者划分](../adr/0011-document-organization-and-reader-split.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## AtelierDict

### 1. 一句话职责

`AtelierDict` 是中文字典 `zh` 的精确字面量类型，保存每个键的模板字面量值，供占位符提取与译者座位类型使用；不是宽化的 `Record<AtelierKey, string>`。

### 2. 定义 / 入口

- **定义**：`src/client/locales/index.ts`，`typeof zh`。
- **公共出口**：由 `src/client/index.ts` 导出。
- **消费方**：`src/contract/locale.ts` 的 `AtelierT`、`NoParamKeys`、`WithParamKeys`、`Placeholders`；`src/dsh/client/index.ts` 的 `AtelierLocaleFace` 结构镜像与全局译者运行时。

### 3. 行为契约

- 必须保持 `as const` 的精确类型：一旦宽化成 `Record<AtelierKey, string>`，`Placeholders` 就读不到 `{name}` 模板，所有键会退化成「无参键」一族。
- `Placeholders<S>` 递归提取一个模板里的占位符名；`NoParamKeys` 与 `WithParamKeys` 按提取结果把 `AtelierKey` 分成两族，`AtelierT` 的两个调用签名分别只接受对应族。
- 英文字典 `en` 以 `Record<AtelierKey, string>` 约束平衡；字典类型不参与运行期，`zh` 值本身以 `as const` 冻结。

### 4. 不变量与状态 / 生命周期

- 类型层只读、无运行期状态；改字典必须保持键值与占位符形状一致。
- `zh` 与 `en` 同代注册到宿主 locale 服务：`apply` 的 `ctx.effect` 同时登记两份并返回 disposer。

### 5. 错误与失败语义

- 缺键（`en` 少一个 `zh` 的键）报 `TS1360`，多键报 `TS2353`；占位符缺失或多余由测试断言兜底。
- 运行期没有额外校验层；宿主查不到键仍返回键名，由展示原语一侧报告。

### 6. 扩展点

- 新键先加到 `zh`，`AtelierKey` 与 `AtelierDict` 同步派生；随后补 `en`，保持占位符集合一致。
- 不允许在别处手写第二份字典、或通过类型断言把 `AtelierDict` 替换成宽字符串映射。

### 7. 示例或测试指针

- `test/i18n.test.ts`（键集/占位符/英文非逐字副本）、`test/i18n-types.test.ts`（错键与参数类型）、`test/host-client-t-seat.test.tsx`（宿主座位注入渲染）。
- 调用方：`src/client/locales/en.ts` 的 `satisfies` 约束、`src/client/ui-react/trans-text.tsx` 的 `Translator` 类型。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [src/contract/AGENTS.md](../../src/contract/AGENTS.md)、[ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## AtelierLocaleFace

### 1. 一句话职责

`AtelierLocaleFace` 是主 bundle 对宿主 `ctx.locale` 服务的**结构镜像**：只保留本仓用到的三参单语注册、`bind` 与 revision 可观测面（`getSnapshot()` / `subscribe()`）；它不复制宿主字典实现，也不运行期 import 宿主包。

### 2. 定义 / 入口

- **定义**：`src/client/locales/index.ts`（`AtelierLocaleFace` 与 `AtelierLocaleSnapshot`），由 `src/client/index.ts` 导出类型。
- **实现方**：宿主 `ctx.locale`（`LocaleRuntime`）结构满足它；测试 / 嵌入传入自己的 locale face。
- **消费方**：`src/dsh/client/index.ts` 的 `ClientContext.locale`、`registerAtelierLocales`、`atelierTranslator` 与 `src/client/ui-react/translator-runtime.tsx` 的 `installTranslatorRuntime`。

### 3. 行为契约

- `register(namespace, locale, dict)`：单语三参注册，返回注销函数；中英两份字典分别注册到同一 `ATELIER_NS`。
- `bind(namespace)`：返回读取活动语言的 `AtelierT`；宿主实现按命名空间返回稳定引用，读语言发生在调用时。
- `getSnapshot()`：返回带单调 `revision` 的快照切片（同一 revision 内引用稳定）；`subscribe(listener)` 在活动语言或字典变化时通知，返回取消订阅函数。
- 运行时只在 revision 变化时重新派生 `t` 引用并重新封装 `T`，不依赖 `bind` 自身是否换引用。

### 4. 不变量与状态 / 生命周期

- 该类型只是结构镜像，不进运行期产物；宿主 `ctx.locale` 与测试假 face 都按同一形状实现。
- 运行时在 `apply` 中安装并由 `ctx.effect` 卸载：卸载释放订阅，插件重挂载不叠加订阅。
- 不合并宿主 `LocaleNamespaceMap`：本仓注册条目的组件不再从 locale 座位取 `t`。

### 5. 错误与失败语义

- locale face 缺失或宿主服务未就绪由宿主 `inject` 的依赖等待决定是否调用 `apply`；镜像本身不提供错误 Union。
- 运行时未安装而生成了依赖译者的组件渲染会显式抛错，提醒先由连接器安装或测试 / 嵌入安装同一运行时；不存在隐式回退字典。

### 6. 扩展点

- 若宿主 locale 观测面改形（如 revision 字段改名），同步修改本镜像与 `test/dsh-client-apply.test.ts` 的假 face；不要运行期 import 宿主 locale 包。
- 新增需要观察的语言状态先判断是否属于主 bundle；chunk 仍只经 `ChunkTranslator` 收当前 `t`。

### 7. 示例或测试指针

- 行为测试：`test/dsh-client-apply.test.ts`（假 locale face 驱动 `apply` 安装 / 清理与 revision 更新）、`test/translator-runtime.test.tsx`（同一 revision 稳定、revision 变化换引用）。
- 宿主契约测试：`test/host-client-t-seat.test.tsx` 保留为宿主渲染器 locale 座位契约。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[ADR-0012](../adr/0012-browser-wing-host-type-access.md)、[GLOSSARY](../../GLOSSARY.md)

## registryLayerLabel

### 1. 一句话职责

`registryLayerLabel` 把 registry 条目的机器来源 `RegistrySource` 翻成当前语言的层标签；不计算层关系，也不用于搜索 haystack。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/registry-model.ts`（registry 私有件，模块导出）。
- **消费方**：`src/client/chunks/registry/model-links.ts` 的 `rowAriaLabel`，以及模型行/详情与提示词页的行展示。
- **出口边界**：不进入 `src/client/index.ts` 公共入口，跨 chunk 不可用。

### 3. 行为契约

- 接收译者座位作为第一个参数与 `RegistrySource`，返回**译文**，不是键名。
- 三种来源映射固定：`project-dsh` → `registry.layer.projectDsh`、`user-dsh` → `registry.layer.userDsh`、其余（built-in）→ `registry.layer.builtIn`；中文示例为 `project · .dsh` / `user · ~/.dsh` / `built-in`，英文为 `Project · .dsh` / `User · ~/.dsh` / `Built-in`。
- 必须用 `switch` + 字面量键（或等价可提取形状），不能返回键名再让调用方写 `t(helper(x))`，否则键提取器看不到值。
- 搜索 haystack 用机器值 `source` 原值，不随语言变化；层标签只用于展示。

### 4. 不变量与状态 / 生命周期

- 纯函数，无状态、无缓存；语言切换由宿主铸造新的 `t` 座位触发重新渲染。
- 机器来源值不翻译；同一来源在行、详情与读屏名中的展示词保持一致。

### 5. 错误与失败语义

- 类型层把来源限制为闭集；实现上其余值落到 builtIn 分支，不抛错。
- 无 abort、无 IO。

### 6. 扩展点

- 新增 `RegistrySource` 成员时，同步扩展 `registryLayerLabel`、`sourceTagClass` 与 zh/en 字典键；不要在组件里硬编码展示词。
- 层标签只负责展示，不能反过来修改 `ControlSnapshot` 或 registry 数据。

### 7. 示例或测试指针

- `test/registry-model.test.ts`（层标签/行模型）、`test/registry-model-page.test.ts`（页面行与层标签）、`test/registry-i18n-batch3.test.ts`（文案座位）。
- 调用方：`src/client/chunks/registry/model-links.ts`、`src/client/chunks/registry/model-rows.tsx`、`src/client/chunks/registry/model-detail.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [i18n 索引](./i18n.md)、[ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## createTransText

### 1. 一句话职责

`createTransText` 是平台无关的 `TransText` 实现：把译者 `t` 预置成一个绑定组件，用于把「键 → 文本 + 一个语义元素」直接写成 JSX；主 bundle 的全局 `T` 由运行时在每个 locale revision 上重新封装它。它不是通用 HTML 包装器，也不引入 context 或订阅。

### 2. 定义 / 入口

- **定义**：`src/client/ui-react/trans-text.tsx`；同文件导出 `TransText`、`TransTextTag`、`TransTextOptions`、`BoundTransText` 与 `UnregisteredTranslationKeyError`；全局封装在 `src/client/ui-react/translator-runtime.tsx`。
- **出口边界**：ui-react 域内原语；主 bundle 消费方经 `translator-runtime.tsx` 的 `useTranslator()` 取全局 `T`，ui-react 内可由运行时直接 `createTransText(t)`；chunks 不可直接 import（TSX 规范与 import 矩阵）。

### 3. 行为契约

- `createTransText(t, options?)` 返回预绑定组件；`as` 只开放 `span`、`p`、`div`、`b`、`th`、`h4`、`h5`、`summary`，缺省 `span`，每个分支穷举渲染，不开放任意标签。
- 只开放展示属性 `className`、`id`、`role`、`title`、`dir`、`aria-hidden`；不接收 `children`，事件、布局与业务态留给调用点或更高层组件。
- 键必须属于 `AtelierKey`；带参键的 `params` 由字典占位符推导并要求恰好覆盖，无参键禁止传 `params`。
- `TransText(t, props)` 是平台无关实现函数（给定译者 `t` 渲染一个语义元素）；`createTransText(t, options?)` 的绑定形态把它封装成 `T`，把 `t` 闭包在工厂里，调用点只写 `<T k="..." />`。不保留显式 `t` props 组件通道，主 bundle 组件统一经全局运行时取 `T`。
- 缺省 `strict: false`；未注册键的处理语义见第 5 条。

### 4. 不变量与状态 / 生命周期

- 绑定按 `t` 引用缓存于 `WeakMap`，且 `loose` / `strict` 两种变体分别缓存：同一 `t` + 同一 `strict` 返回同一组件类型，普通重渲染不 remount。
- 全局运行时的 `useTranslator()` 在 locale revision 变化时产生新的 `t` 引用并重新调用 `createTransText(t)`（宿主渲染器的 locale 座位路径同样按 revision 换引用）；新 `t` 得到新绑定组件，叶子文本随之换语言；绑定组件本身不持有语言状态、不订阅 locale。主 bundle 组件不保留显式 `t` props 通道；chunk 仍走 `ChunkTranslator`。
- `warnedKeys` 是模块级 `Set`，跨座位对同一个键只报告一次。

### 5. 错误与失败语义

- 宿主 `t` 对未注册键不抛错，而是返回键名本身；`translate` 以 `text === k` 判定未注册，并合成英文 `UnregisteredTranslationKeyError`。
- 默认模式只 `console.error(error)` 一次并继续渲染键名，避免生产面板因一处漏注册整树卸载；`strict: true` 直接抛出该错误，供测试或错误边界使用。
- 解包用 `isUnregisteredTranslationKeyError`，同时认 `instanceof` 与 `code === 'translation-key-unregistered'`（跨模块副本时后者仍有效）。
- 错误不进入翻译字典；`params` 原样保存供诊断。

### 6. 扩展点

- 新增标签必须实测有调用点，并同步扩展 `TransTextTag` 与渲染分支；新增展示属性要显式放行，不能改成任意 `HTMLAttributes`。
- 未注册键的诊断策略由 `TransTextOptions` 与调用点决定；需要错误边界的场景用 `strict`。
- 业务状态、事件和响应式变体不属于本原语，放在调用点或 `Label` 一类组件。

### 7. 示例或测试指针

- 测试：`test/trans-text.test.tsx`（语义元素、展示属性、带参键、绑定缓存、未注册键一次报告与 strict 抛出）、`test/i18n-types.test.ts`（类型层错键/参数）、`test/host-client-t-seat.test.tsx`。
- 调用方：`src/client/ui-react/translator-runtime.tsx` 封装 `T`，`src/client/features/` 与 `src/client/ui-react/` 组件经全局运行时取文案；chunk 侧不 import 本模块。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[TSX 写法规范](./tsx.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## installTranslatorRuntime

### 1. 一句话职责

`installTranslatorRuntime` 安装本插件的全局译者运行时：把一个可注入的 locale face 接成主 bundle 的 `t` / `T` 来源，按 locale revision 生成新的 `t` 引用并重新封装 `T`；连接器在 `apply` 调用它并在卸载时释放订阅。它不接收组件 props，也不负责 chunk 的 `ChunkTranslator`。

### 2. 定义 / 入口

- **定义**：`src/client/ui-react/translator-runtime.tsx`；经 `src/client/index.ts` 公共入口导出，连接器 `src/dsh/client/index.ts` 的 `apply` 消费。
- **参数与返回**：参数是 `AtelierLocaleFace` 结构镜像（`bind` / `register` / `getSnapshot` / `subscribe`）；返回卸载函数，释放 locale 订阅并清空运行时。
- **配套 API**：同模块的 `useTranslator()` 供主 bundle 组件取当前 `{ revision, t, T }`（内部 API，不在公共入口导出）；`T` 由 `createTransText(t)` 封装。

### 3. 行为契约

- 安装时读取 `locale.getSnapshot().revision` 与 `bind(ATELIER_NS)`，生成 `t` 与 `T` 快照并订阅 `locale.subscribe`；revision 变化时换新的 `t` / `T` 引用并通知已挂载组件。同一 revision 内引用稳定，不因普通重渲染换型。
- 全局只有一个运行时：再次安装先释放上一份 locale 订阅并清空旧快照；旧安装返回的 disposer 是过期空操作，不影响新安装。
- 卸载清理订阅并清空快照；之后 `useTranslator()` 会明确抛错（未安装运行时），不静默返回空文案。
- 测试 / 嵌入可传入可注入 locale face 安装同一运行时（见 `test/support/i18n.ts` 的 `withTranslator`）。

### 4. 不变量与状态 / 生命周期

- 订阅数不随组件挂载增长：运行时只在安装时订阅一次 locale face，组件经 `useSyncExternalStore` 订阅运行时快照。
- 安装 / 卸载令牌（installation 计数）保证过期 dispose 不影响后一次安装；stale locale 回调不覆盖新快照。

### 5. 错误与失败语义

- 未安装运行时被 `useTranslator()` 读取时抛出明确错误，提醒连接器 `apply` 或测试安装缺失；不做内置兜底字典。
- locale `bind` / `register` 的宿主异常原样冒泡，不吞；`getSnapshot().revision` 未推进时回调不重建快照。

### 6. 扩展点

- 新增主 bundle 文案仍走 `useTranslator()` 的 `t` / `T`；独立 chunk 不回引本运行时，继续经挂载器的 `ChunkTranslator` 收当前 `t`。
- 不把宿主 locale 服务类型直接写进运行时；需要扩展 face 时改 `AtelierLocaleFace` 结构镜像并同步测试替身。

### 7. 示例或测试指针

- 测试：`test/translator-runtime.test.tsx`（安装 / 换 revision / 清理 / 重装不泄漏）、`test/dsh-client-apply.test.ts`（随 `apply` 安装与卸载清理）、`test/host-client-t-seat.test.tsx`（宿主渲染器 locale 座位）、`test/trans-text.test.tsx`（`T` 的绑定缓存）。
- 调用方：`src/dsh/client/index.ts` 的 `apply`；主 bundle 组件经 `useTranslator()` 消费。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0012](../adr/0012-browser-wing-host-type-access.md)、[GLOSSARY](../../GLOSSARY.md)


## zh

### 1. 一句话职责

`zh` 是中文界面字典值：既是界面中文文案的模板，也是键联合 `AtelierKey` 与字典类型 `AtelierDict` 的唯一来源；它不负责注册。

### 2. 定义 / 入口

- **定义**：`src/client/locales/zh.ts`，默认导出的 `as const` 扁平键值对象。
- **公共出口**：经 `src/client/locales/index.ts` 再导出，并由 `src/client/index.ts` 导出。
- **注册入口**：`src/client/locales/index.ts` 的 `registerAtelierLocales` 以三参形态 `register(ATELIER_NS, 'zh', zh)` 注册；`src/dsh/client/index.ts` 的 `apply` 在 `ctx.effect` 中调用并回收 disposer。

### 3. 行为契约

- 中文是源语言；键形受宿主 `LOCALE_KEY` 约束，键名遵循 `<area>.<subject>.<role>`，诊断键另有 `diagnostic.<family>.<camelCode>[.<slot>]` 形，界面提示键 `scopeNotice.*` 与诊断并列但不是 wire 诊断。
- 模板里的 `{name}` 占位符是参数契约的一部分，与 `en` 保持同一占位符集合。
- 注册命名空间固定为 `ATELIER_NS = 'agentAtelier'`；`atelierTranslator(locale)` 绑定该命名空间得到 `t` 座位。
- 键数与逐键平衡由 `node scripts/check.mjs --keys` 与 `test/i18n.test.ts` 核对，不在文档中写死数量。

### 4. 不变量与状态 / 生命周期

- 键集静态固定；`zh` 是唯一键真相，`AtelierKey` 与 `AtelierDict` 从中派生，无生成文件、无第二份清单。
- 值是只读常量；运行期由宿主 locale 服务持有注册项；`apply` 的 effect 负责中英两份字典一起卸载。
- 宿主语言切换不会修改字典，只铸造新的 `t` 座位。

### 5. 错误与失败语义

- 编译期：`en` 少键/多键、键名不合形、占位符不一致由 `satisfies` 与 `test/i18n.test.ts` 暴露。
- 运行期：宿主 `t` 查不到键时返回键名本身，由 `createTransText` 的未注册键路径报告；`zh` 自身不抛错、无错误 Union。
- `locale.register` 失败按宿主异常冒泡，`apply` 不吞掉注册失败。

### 6. 扩展点

- 新增文案：在 `zh` 追加键与中文模板（保持占位符写法），再在 `en` 补对应条目；不要改键名而不改调用点。
- 新增诊断键：先在 `src/contract/diagnostics.ts` 的诊断键闭集落键，再补字典；服务端只发键与参数。
- 字典注册只走 `registerAtelierLocales`；不要另注册命名空间或用未经翻译的字符串绕过。

### 7. 示例或测试指针

- 测试：`test/i18n.test.ts`、`test/i18n-types.test.ts`、`test/i18n-panel.test.ts`、`test/chunk-i18n.test.ts`、`test/registry-i18n-batch3.test.ts`、`test/registry-i18n-batch4.test.ts`。
- 调用方：`src/client/locales/index.ts`（`AtelierKey` / `AtelierDict` 与注册）、`src/client/locales/en.ts`（键类型来源）、`src/dsh/client/index.ts`（注册）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[ADR-0011](../adr/0011-document-organization-and-reader-split.md)、[GLOSSARY](../../GLOSSARY.md)

## layerRelationLabel

### 1. 一句话职责

`layerRelationLabel` 把 `LayerRelation` 中的机器事实翻成当前语言的层关系展示词；它不计算遮蔽、覆盖或被覆盖关系。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/registry-model.ts`；`LayerRelation` / `LayerRelationKind` 在同文件定义。
- **消费方**：`src/client/chunks/registry/model-links.ts` 的 `rowAriaLabel`、模型行/详情与别名详情的层关系展示。
- **出口边界**：registry chunk 私有件，不在 `src/client/index.ts` 公共入口。

### 3. 行为契约

- 输入是译者座位与 `LayerRelation`（`kind` 为闭集 `none` / `shadows` / `covers` / `covered`，另带 `count` 等机器字段），返回译文。
- `shadows` → `t('registry.relation.shadows', { count: String(count) })`（如「遮蔽 1」/「Shadows 1」）；`covers` → `registry.relation.covers`（如「覆盖 1」/「Covers 1」）；`covered` → `registry.relation.covered`（如「被覆盖」/「Overridden」）；`none` 返回空字符串 `''`。
- 调用方用空字符串判定「无同名冲突」：`rowAriaLabel` 在关系为空时选 `registry.row.ariaLabel`，否则选带关系位的 `registry.row.ariaLabelRelation`。
- 数据只放机器事实：`LayerRelation` 中不保存中文或展示词；展示词只由本助手通过 `switch` + 字面量键翻译，禁止用常量表 + `t(TABLE[k])` 的动态键。
- 关系语义由 `registry-model.ts` 构造：merged 行是 `shadows`（`count` 为被遮蔽低层数，`takeover` 指向接管的首个低层）；project 行是 `covers`（`covered` 列低层，`takeover`）；user 行是 `covered`（`coveredBy` 是高层赢家）；无同名冲突为 `none` 且 `count` 为 0。

### 4. 不变量与状态 / 生命周期

- 纯函数，无状态；`count` 作为运行时值以字符串参数传入。
- 展示语言随 `t` 切换；机器事实与 `source` 原值不变。
- 符号、键名与字典值一一对应，键必须存在于 zh/en。

### 5. 错误与失败语义

- 闭集 `kind` 由类型约束；`none` 返回 `''` 是约定的「无关系」信号而非错误。
- 无异常、无 IO、无 abort；不返回 `undefined`。

### 6. 扩展点

- 新增 `LayerRelationKind` 时同步扩展本 switch、字典键、`rowAriaLabel` 的选择条件与 `relationTagClass`。
- 新关系数据先在 `LayerRelation` 落机器字段，再在展示助手翻译，不要把展示文本塞回数据。

### 7. 示例或测试指针

- 测试：`test/registry-model.test.ts`（层关系构造与词条）、`test/registry-model-page.test.ts`（行展示）、`test/registry-i18n-batch3.test.ts`。
- 调用方：`src/client/chunks/registry/model-links.ts`、`src/client/chunks/registry/model-detail.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## en

### 1. 一句话职责

`en` 是英文界面字典，与 `zh` 逐键对应，提供英文环境下的文案模板；它不拥有键定义，键的定义归 `zh`。

### 2. 定义 / 入口

- **定义**：`src/client/locales/en.ts`，默认导出并声明为 `as const satisfies Record<AtelierKey, string>`。
- **公共出口**：经 `src/client/locales/index.ts`、`src/client/index.ts` 导出。
- **注册入口**：`registerAtelierLocales` 以三参形态注册到 `ATELIER_NS`（`zh` 与 `en` 各一次）。

### 3. 行为契约

- 必须覆盖 `AtelierKey` 的每个键：少键报 `TS1360`，多键报 `TS2353`；每条英文译文与中文译文不能逐字相同（`test/i18n.test.ts` 断言）。
- 占位符集合必须与 `zh` 完全一致；英文写法承担数量中性表达（宿主占位符没有复数机制），不能靠改占位符名实现。
- 键形、命名空间与注册方式同 `zh`；字典是静态常量，经由 `registerAtelierLocales` 的释放器随 `apply` 的 `ctx.effect` 卸载。
- 键数与逐键对照只以源码、`node scripts/check.mjs --keys` 与测试为准，不在文档写死。

### 4. 不变量与状态 / 生命周期

- 中英双语平衡在编译期由 `satisfies Record<AtelierKey, string>` 保证（宿主两参 typed 注册在本仓结构镜像路线上不可用，故走三参注册）。
- 字典常驻，语言切换只换宿主铸造的 `t` 座位；`en` 自身无状态。

### 5. 错误与失败语义

- 类型层错误即编译失败；测试层再检查占位符集合、非逐字副本与键形。
- 运行期若宿主 `t` 查不到键，返回键名本身，由 `createTransText` 的未注册键路径处理；`en` 不抛错。

### 6. 扩展点

- 与 `zh` 同一改动内成对新增/改名键；翻译时保留 `{name}` 占位符原样。
- 不翻译机器码、wire 字段与来源原值；诊断键译文只作展示，键名由契约闭集定义。

### 7. 示例或测试指针

- 测试：`test/i18n.test.ts`（平衡/占位符/非逐字副本）、`test/i18n-types.test.ts`、`test/chunk-i18n.test.ts`、`test/registry-i18n-batch4.test.ts`。
- 调用方：`src/dsh/client/index.ts` 的 `apply`（注册）、`test/support/i18n.ts` 的 `testTEn`（渲染测试座位）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## USER_CHOICE

### 1. 一句话职责

`USER_CHOICE` 是「用户全局（无项目层）」选择的唯一冻结实例，让范围选择可以按引用/值比较并作为存储值复用；它不是 UI 组件，也不做推导。

### 2. 定义 / 入口

- **定义**：`src/client/ui-core/workspace-scope.ts`，`Object.freeze({ kind: 'user' })`；类型为 `UserChoice`，与 `WorkspaceScopedChoice` 组成 `WorkspaceChoice`。
- **伴随常量**：`REMEMBERED_USER = 'user'`（存储值）、`SCOPE_STORAGE_KEY = 'dsh-agent-atelier/workspace-scope/v1'`。
- **消费方**：`src/client/ui-core/scope-bootstrap.ts`、`src/client/ui-react/workspace-select.tsx`、`src/client/features/page.tsx`；`deriveChoice` 在显式记住「用户」、当前会话 cwd 未匹配、无工作区时返回它。

### 3. 行为契约

- 唯一字段 `kind: 'user'`；对象冻结，不应被修改或重新构造等价实例作为身份。
- `choiceKey(USER_CHOICE)` 返回 `REMEMBERED_USER`（`'user'`）；`cwdOf(USER_CHOICE)` 返回 `undefined`，控制客户端以「未指定 cwd」表达用户全局。
- `deriveChoice` 返回 `USER_CHOICE` 的路径：记住值为 `'user'`（reason `remembered`）、当前会话 cwd 没匹配到已注册工作区（reason `fallback`）、没有任何工作区（reason `fallback`）。
- 用户主动选择「用户全局」不产生 `ScopeNotice`；这是用户决定，不是异常。

### 4. 不变量与状态 / 生命周期

- 冻结单例，生命周期与模块一致；`scope-bootstrap` 与选择器只读引用。
- 存储里与用户全局对应的是字符串 `'user'`，不是 JSON 对象；改语义需换 `SCOPE_STORAGE_KEY` 版本。

### 5. 错误与失败语义

- 无抛出、无异步；坏存储值或缺失工作区由 `deriveChoice` 归一成 `USER_CHOICE`（带 `reason` 与可选 `staleRemembered`）。
- 不需要 abort 语义。

### 6. 扩展点

- 新增选择种类须扩展 `WorkspaceChoice`、`choiceKey`、`cwdOf`、`deriveChoice` 与 `scopeNoticeOf`；不要修改 `USER_CHOICE` 对象。
- 新调用点复用本常量，不自行写 `{ kind: 'user' }` 字面量作身份比较。

### 7. 示例或测试指针

- 测试：`test/workspace-scope.test.ts`（推导优先级、fallback、存储与提示）、`test/panel-shell.test.ts`（工作区选择器）。
- 调用方：`src/client/ui-core/scope-bootstrap.ts`、`src/client/ui-react/workspace-select.tsx`、`src/client/features/page.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## buildRegistryRows

### 1. 一句话职责

`buildRegistryRows` 把宿主已解析的 `ControlSnapshot`、空间与类别投影成 registry 列表行（别名行或模型行）；不重跑层合并、不调用链解析、不触 IO 与 React。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/registry-model.ts`；内部按 `kind` 分派到 `buildAliasRows` / `buildModelRows`，配套查询求值器 `evaluateRegistryQuery` 同文件导出。
- **消费方**：`src/client/chunks/registry/model-links.ts` 的 `registryListOf` / `modelsRowsOf` 与 `resolveFocusTarget`，页面组件经这些纯函数消费。
- **出口边界**：registry chunk 私有件，不在 client 公共入口；只跨包 type-only 引用 `src/control/index.ts`。

### 3. 行为契约

- 输入为 `ControlSnapshot`、`RegistrySpace`（`merged` / `project` / `user`）、`RegistryKind`（`alias` / `model`）与可选 `RegistryBuildOptions`；行 key 固定为 `kind:space:name`（`rowKey`），切换空间不会误命中。
- `merged` 行来自 `snapshot.aliases` / `snapshot.models`（含 built-in / synthesized）；`project` / `user` 行来自 `snapshot.registryLayers` 对应层的原始声明；该层缺失时返回空数组，找不到同名生效条目或层声明的条目跳过。
- 层空间展示的 `provider` / `model` / `declaredAvailable` 等是原始声明；`available`、`effective` 与关联面（`aliases`、`fanIn`、`reach`、`health`）按合并生效面求值，因此被覆盖的 user 行声明与生效值可以不同。
- `options.healthByRoute` 只做 route → `RegistryHealth`（`active` / `degraded` / `disabled`）的纯数据透传；缺省时行上无 `health` 字段，UI 用 `healthLabel` 渲染为「未判定」，不按 `available` 猜测。
- 模型行的 `declaredAvailable`：merged 行通过 `declaredAvailableOf` 取最高优先级层的声明；built-in / synthesized 没有层声明时读作 `undefined`，绝不用生效值顶替。`group` 为 `modelGroup ?? modelName`；`groupFolded` 只在生效行上为真（声明 true 但生效 `available` 为 false）。`readOnly` 由 `isReadOnlyModelEntry(effective)`（`src/control/model-entry.ts`：`built-in` 或无 `path`）给出；`hasIssues` 为 `declaredAvailable === false || !effective.available`。
- 别名行的 `pool` 按声明顺序求值：第一个存在且可用的 target 为 `selected`，之后可用的是 `not-reached`，不存在的是 `unknown-model`，存在但不可用的是 `disabled`；`dangling` 表示池为空或含不存在目标，`disabled` 表示没有选中且至少一个被跳过，`hasIssues` 由二者合并；`users` 来自 `agent.modelOrder` 命中该别名的 agent，`fanIn` 为同路线的其它生效别名（排 built-in 与自身）。
- `evaluateRegistryQuery` 是列表唯一的查询求值器：先过滤后排序，文本在已转小写的 haystack 上匹配（名称、target/路线、path、user/agent/别名、来源原值、fan-in 等），`onlyIssues` 只留 `hasIssues` 行，排序轴 `name` / `refs` / `layer` 缺省 `name`、方向缺省升序，同轴 tie-break 按 name 再 key（`zh-CN` 比较）；不修改输入数组。

### 4. 不变量与状态 / 生命周期

- 纯投影：同一输入快照、空间、类别与选项得到相同行；不修改快照，不缓存跨调用结果。
- 模块边界由 `test/registry-model.test.ts` 钉住：无 React、无 IO、无宿主 import；不从 `registryLayers` 自行推导合并结果。
- 行上的机器事实不随语言变化；搜索用 `source` 原值，不把译文塞进 haystack。

### 5. 错误与失败语义

- 不返回错误 Union、不抛错：缺层返回 `[]`，缺生效条目/引用跳过，缺健康值省略字段。
- 不调用链解析或文件系统；写操作、选中状态与 UI 交互不在本函数职责内。

### 6. 扩展点

- 健康字段的接线点保留在 `RegistryBuildOptions.healthByRoute`；新读面字段须先在 control 契约落类型，再在投影层消费，不在 UI 内联重算。
- 新增空间或类别须同步 `RegistrySpace` / `RegistryKind`、两个行构造分支、`rowKey` 与列表求值器；新展示词走 `registryLayerLabel` 等助手，不写入行数据。
- 列表过滤与排序只调用 `evaluateRegistryQuery`，禁止在组件中另写一份。

### 7. 示例或测试指针

- 测试：`test/registry-model.test.ts`（行构造、层关系、查询求值、模块边界）、`test/registry-model-page.test.ts`、`test/registry-chunk.test.ts`。
- 调用方：`src/client/chunks/registry/model-links.ts`、`src/client/chunks/registry/index.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [control 核心接口参考](./control.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0007](../adr/0007-workspace-scope-soft-fallback.md)、[GLOSSARY](../../GLOSSARY.md)

## INITIAL_PREVIEW_PANEL_STATE

### 1. 一句话职责

`INITIAL_PREVIEW_PANEL_STATE` 是系统提示词预览面板的初始受控状态（未选 agent、请求 idle、没有折叠的组）；它不是 reducer，状态变化由同文件纯函数给出。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/prompt-preview-model.ts`；类型 `PromptPreviewPanelState` 与请求状态 `PreviewRequestState` 在同文件。
- **消费方**：`src/client/chunks/registry/prompts.tsx` 的 `useState` 初值，以及 `PromptPreviewPanel` 的受控 props。
- **出口边界**：registry chunk 私有件，不在公共入口。

### 3. 行为契约

- 状态三部分：`agent` 为 `null` 或选中的 agent 名；`request` 为 `status: 'idle'`、`loading`（带 agent）、`ready`（带 agent 与 `PromptPreviewView`）或 `error`（带 agent 与 message）；`collapsed` 为 `Partial<Record<PromptSourceId, boolean>>`，真值表示折叠，键缺席读作展开。
- 初值：`agent: null`、`request: { status: 'idle' }`、`collapsed: {}`。
- 同文件纯状态助手：`previewAgentNames` 取快照 agent 名并按 `zh-CN` 排序；`previewStateWithAgent` 换 agent 时把请求重置为 `idle`；`previewStateLoading` 在 `!wired` 或 `agent === null` 时原样返回状态；`previewStateSettled` 在到达时 agent 已被换掉就丢弃陈旧回答，成功进 `ready`，`isAbortError` 回到 `idle`，其余错误写入 `errorMessage` 并进 `error`。
- `toggledPreviewGroup` 折叠时置 `true`，展开时删键（不保留 `false` 噪音）；`isPreviewCollapsed` 只认显式 `true`。

### 4. 不变量与状态 / 生命周期

- 状态对象按不可变值使用，所有助手返回新对象；不存在「旧回答覆盖新 agent」的路径（由 `previewStateSettled` 的 agent 校验保证）。
- 状态由 `prompts.tsx` 持有；chunk 入口负责触发请求与回调，`PromptPreviewPanel` 只读状态，不自行改状态。
- 预览不自动重载；没有轮询或快照订阅导致的状态变化。

### 5. 错误与失败语义

- 失败不抛出：错误被数据化为 `{ status: 'error', agent, message }`；abort 不进入错误态，而是回到 `idle`。
- 未接入读面（`wired: false`）或未选 agent 时，`previewStateLoading` 不改变状态；面板只显示禁用与说明。

### 6. 扩展点

- 新增请求状态或状态字段时同步所有纯助手、`PromptPreviewPanel` 渲染分支与测试；来源 id 以契约 `PromptSourceId` 为准。
- 视图层不得直接改 `PREVIEW` 请求状态或在组件内重建状态机；状态迁移只放在该模型模块。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-ui/preview-model.test.ts`（状态迁移、陈旧回答、abort）、`test/prompt-preview-ui/preview-panel.test.ts`、`test/prompt-preview-ui/preview-seam.test.ts`。
- 调用方：`src/client/chunks/registry/prompts.tsx`、`src/client/chunks/registry/prompt-preview.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [prompt-preview 专题](./prompt-preview.md)、[ADR-0009](../adr/0009-prompt-preview-data-source.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## PromptPreviewPanel

### 1. 一句话职责

`PromptPreviewPanel` 是系统提示词预览的受控 React 视图：按传入状态渲染档位横幅、新鲜度条、副作用声明、来源分组、诊断与笔记；不发起请求、不跑装配，也不重跑层合并。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/prompt-preview.tsx`（`PromptPreviewPanel`、`PromptPreviewPanelProps`）。
- **挂载位置**：嵌在 `src/client/chunks/registry/prompts.tsx` 页面顶部（不新增页签）；由 `RegistryMount` 挂载 registry chunk。
- **出口边界**：registry chunk 私有件；类型只从 `src/dsh/client/chunk-contracts.ts` 引用，不 import `src/assembly/`，不调用 `buildPromptSegments`。

### 3. 行为契约

- Props 为 `t`、`state`（`PromptPreviewPanelState`）、`agents`（页面已排序的 agent 名）、`wired`、可选 `onAgent` / `onRequest` / `onToggleGroup`；受控视图，只渲染状态并回调，没有 `useEffect`、IO、轮询或订阅，可在 SSR / 组件测试直接渲染。
- 首部：标题、段数徽标（只在 `full` 与 `plan-failed` 档显示，其它降级档显示「本次未装配」）、说明与段内块数据源说明；没有 agent 时不渲染选择器并说明；读取按钮在 `!wired`、请求中或未选 agent 时禁用，点击才经 `onRequest` 发请求。
- 请求态：未接入读面显示 `registry.preview.unwired`；`idle` 显示提示；`loading` 用 `role="status"`；`error` 用 `role="alert"` 展示错误原文并给重试按钮；`ready` 才取 `view`。
- 档位口径：`degraded` 缺席为 `full`，否则取契约 `PromptPreviewTier`（含 `plan-failed`）；`full` 用 `tag-ok`，`static` / `plan-failed` 用 `tag-warn`，其余用 `tag-err`（chunk 私有 `toneOf` 把它们映射成宿主 `Tag` 的 tone）。`static` 档额外展示「非宿主装配结果」标签、本仓 `plan` 与生效 `staticConfig`；`missing` 与链解析报告按数据有无展示。
- 来源组显示条件：`full` / `plan-failed` 或 `promptSegmentCount(view.segments) > 0` 才摆来源组；其它降级档不摆空组；`full` 即使 0 段也摆 7 个来源组。组标题含圈号、来源标题、段数与注册者；折叠由 `state.collapsed` 与 `onToggleGroup` 驱动，空组保留并显示空说明。
- 段：多块（`previewPartsOf` 判定 `expandable`）用 `details` 展开，单块或空显示整段 `<pre>`；标注（改写、可见/不可见的遮蔽、层、规划别名、runtime context / tool 标签）来自模型；不可归因段单独一组；诊断信号与 notes 逐条列出。
- 新鲜度条总是渲染：无 `view` 时值写「尚未读取」，`mtime` 恒显示「不可用」及说明，明确「不自动重载」；`scanId` 是每请求自增序号，不写成「数据代次」。
- 副作用块常驻声明「预览会真实执行装配链」，并原样列出 `view.sideEffects`；区块带 `data-preview-*` 定位属性（如 `data-preview-panel`、`data-preview-tier`、`data-preview-freshness`、`data-preview-request`、`data-preview-source`）。
- 样式沿主 bundle 的 `.agent-atelier-page` 作用域；chunk 不自行注入平行样式体系。

### 4. 不变量与状态 / 生命周期

- 视图纯受控：不持有状态、不自动重载、不因快照变化自行发请求；旧 agent 的回答由 `previewStateSettled` 丢弃，组件只按 `state.request` 渲染。
- 来源组的顺序由投影方给出的 `PromptSegmentsView` 决定，视图不重排、不补造空组。
- 读面给出的原文（段文本、sideEffects、notes、missing 原因）原样透传，不在 UI 改写；只有键在场时走翻译。

### 5. 错误与失败语义

- 错误在受控状态中数据化为 `error` 状态（`role="alert"` + 重试）；abort 不进错误态（在模型中回到 `idle`）。
- 未接入读面、无 agent、空视图都有对应只读／空态说明，不假装可用；不抛出 DOM 或 IO 异常。
- `degraded` 数据缺失或某个块为空时按条件不渲染该块，不编造内容。

### 6. 扩展点

- 新档位/新文案先在契约 `PromptPreviewTier`、`prompt-preview-model.ts` 的 switch 助手与 zh/en 字典落点，组件只消费模型函数。
- 新 props 只允许纯数据与 `on*` 回调；不得把 service / 宿主对象传入 chunk，不得 import `src/assembly/`。
- 预览不是新页签：它挂在 `prompts` 页内；若要新增内置视图，按 `agentAtelier.views` 的内置条目注册清单改齐（`ATELIER_VIEW_IDS`、`ATELIER_VIEW_COMPONENTS`、视图组件与字典；连接器注册按 `ATELIER_VIEW_IDS` 派生），不要在本组件里造第五个页签。

### 7. 示例或测试指针

- 测试：`test/prompt-preview-ui/preview-panel.test.ts`（各档位、来源组、段内块、新鲜度、副作用、样式与围栏）、`test/prompt-preview-ui/preview-seam.test.ts`（视图片段与契约）、`test/registry-prompts-page.test.ts`（页面挂载）、`test/prompt-preview-seam.test.ts`。
- 调用方：`src/client/chunks/registry/prompts.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [prompt-preview 专题](./prompt-preview.md)、[ADR-0009](../adr/0009-prompt-preview-data-source.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## nsClass

### 1. 一句话职责

`nsClass` 把插件命名空间类与局部类名组合成一个字符串，给主壳结构节点提供 DevTools 可读的归属类；它不负责样式作用域，也不生成 chunk 内类名。

### 2. 定义 / 入口

- **定义**：`src/client/ui-core/class-names.ts`；同文件导出 `PLUGIN_NS_CLASS = 'dsh-agent-atelier'`（与 `package.json` 的 name 一致）与 `PAGE_ROOT_CLASS = 'agent-atelier-page'`。
- **消费方**：主 bundle 的结构组件——`src/client/features/page.tsx`、`src/client/ui-react/panel-header.tsx`、`src/client/features/operation-history.tsx`、`src/client/ui-react/registry-mount.tsx`、`src/client/ui-react/pane.tsx`。
- **出口边界**：ui-core 内部纯函数；chunk 不调用它。

### 3. 行为契约

- `nsClass(local)` 返回 `${PLUGIN_NS_CLASS} ${local}`，前后两段类名之间一个空格；无副作用、无依赖。
- 命名空间类只负责 DevTools 可读性与插件归属，不参与 CSS 选择器；样式作用域锚点是 `PAGE_ROOT_CLASS`（`.agent-atelier-page`），主样式表 `src/client/features/styles.css` 以其为根。
- `PAGE_ROOT_CLASS` 也是分栏拖拽态的挂载锚点：`pane.tsx` 用 `closest` 找页面根。
- 命名空间字符串必须来自 `PLUGIN_NS_CLASS` 变量，不在 JSX 中硬编码；chunk 内部只使用各自的局部类名（如 `cm-fm-head`、`registry-*`），保持主样式注入。
- 主 bundle 控件自票 #157 起使用宿主 `ui-primitives`（`Button` / `Tag` / `PathLabel` / 宿主 icon；页头刷新、编辑器 chrome / 工具条、计划预览、顾问、操作历史、空态与失败重试均为普通组件组合，不设 header / editor 扩展点）；主 bundle 不维护自绘控件样式，现存 `.btn` / `.btn-sm` 只为 editor chunk 块头按钮保留，`.input` / `.select` 为 chunk textarea 与原生 `<select>` 保留。
- CSS 仍全部挂在 `.agent-atelier-page` 下，注入机制仍是 `CSS_STYLE_MARKER`（`dsh-agent-atelier#page`）+ 幂等 `ensure()`；每个视图根（`.agents-page` / `.registry-view` / `.history-view`）显式声明 `[hidden] { display: none }`；接受宿主 renderer 在 slot 位置生成的 `[data-slot]` / `[data-slot-item]` 包装（`display: contents`），不写跨 outlet 的直接子选择器。

### 4. 不变量与状态 / 生命周期

- 纯函数、常量稳定；模块不引入任何运行时依赖。
- 类名归属与 `package.json` 名一致；`PAGE_ROOT_CLASS` 是唯一页面根锚点。

### 5. 错误与失败语义

- 无抛出、无错误 Union；空局部类名也只是返回带尾空格的两段式字符串（调用方按约定传有效局部名）。

### 6. 扩展点

- 新增主壳结构节点时调用 `nsClass('local-name')`，样式规则挂在 `.agent-atelier-page` 下；chunk 内不新增命名空间前缀。
- 新增全局常量放 `src/client/ui-core/class-names.ts`，不要在组件中复制字符串；不要依赖命名空间类写选择器。

### 7. 示例或测试指针

- 测试：`test/pane-layout-css.test.ts`（样式作用域与布局类）、`test/panel-shell.test.ts`。
- 调用方：`src/client/features/page.tsx`、`src/client/ui-react/panel-header.tsx`、`src/client/ui-react/pane.tsx`、`src/client/features/operation-history.tsx`、`src/client/ui-react/registry-mount.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [TSX 写法规范](./tsx.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## RegistrySpace

### 1. 一句话职责

`RegistrySpace` 是 registry 页面三个展示空间的封闭联合（`merged` 生效面 / `project` 工作区层 / `user` 用户层）；它不是数据来源枚举 `RegistrySource`。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/registry-model.ts`，与 `RegistryKind`、`RegistryRow` 等行模型同文件。
- **配套函数**：`layerSourceOf`（空间到层来源的唯一映射，`merged` 返回 `undefined`）；`model-links.ts` 的 `layerOf`、`spaceLabel` / `spaceTitle`、`emptyReasonOf`、`modelsRowsOf`。
- **出口边界**：registry chunk 私有件；不进入 client 公共入口。

### 3. 行为契约

- 闭集为 `'merged' | 'project' | 'user'`。`merged` 是合并生效面（没有自己的层）；`project` 对应层来源 `project-dsh`；`user` 对应 `user-dsh`。
- `layerOf(snapshot, space)` 在 `snapshot.registryLayers` 中查对应层，`merged` 返回 `undefined`；`modelsRowsOf` 在 `snapshot.scope.projectRoot === null` 时把 `project` 回退到 `merged`。
- `resolveFocusTarget` 在当前空间找不到目标、merged 空间存在同名条目时切到 `merged`；空态原因闭集为 `space-unavailable`、`layer-missing`、`layer-empty`、`registry-empty`、`filtered`。
- 行 key 由 `rowKey(kind, space, name)` 生成，包含空间；`effectiveSelection` 在切空间/写后回读时按 `kind` + `name` 保留选中，目标不在新空间时跟到第一条。
- 展示词走 `spaceLabel` / `spaceTitle`（`switch` + 字面量键）；空间切换的本地 `SOURCE_RANK` 视图常量与快照层表由 `test/registry-model.test.ts` 同步断言。

### 4. 不变量与状态 / 生命周期

- 封闭联合，空间只是 UI 展示概念；快照的 `registryLayers` 原样展示，不重算合并。
- `merged` 永远没有自己的层；`project` 不可用时回退 `merged` 而非伪造层。
- 空间展示词与来源标签互相独立：空间用 `spaceLabel`，行来源用 `registryLayerLabel` / `sourceTagClass`（视图层再把 `sourceTagClass` 的 token 映射成宿主 `Tag` tone）。

### 5. 错误与失败语义

- 类型层限制为三值；缺层由 `buildRegistryRows` 返回 `[]`，页面空态用 `layer-missing` / `space-unavailable` 等数据化原因表达，不抛错。
- 无异步、无 IO。

### 6. 扩展点

- 新增空间须同步联合类型、`layerSourceOf`、行构造与查询、选中/空态、展示词与测试；不要用 `RegistrySource` 冒充空间。
- 展示词只放 `model-links.ts` 的助手与字典，不写进 `ControlSnapshot` 或行数据。

### 7. 示例或测试指针

- 测试：`test/registry-model.test.ts`、`test/registry-model-page.test.ts`、`test/registry-chunk.test.ts`。
- 调用方：`src/client/chunks/registry/model-links.ts`、`src/client/chunks/registry/model-rows.tsx`、`src/client/chunks/registry/model-detail.tsx`、`src/client/chunks/registry/prompts.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [control 核心接口参考](./control.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## sourceTagClass

### 1. 一句话职责

`sourceTagClass` 把 registry 行的来源 `source` 映射到旧 `tag-*` token（工作区 / 用户 / 内置）；视图层经 chunk 私有 `toneOf` 把 token 映射成宿主 `Tag` 的 tone，不产出展示文本。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/model-links.ts`。
- **消费方**：`src/client/chunks/registry/model-links.tsx`、`model-rows.tsx`、`model-detail.tsx`、`prompts.tsx`；与 `registryLayerLabel` 配合（一个给标签色 token，一个给展示词）。
- **出口边界**：registry chunk 私有件，不在 client 公共入口。

### 3. 行为契约

- 映射固定：`project-dsh` → `tag-workspace`；`user-dsh` → `tag-user`；其余（built-in）→ `tag-bundled`。
- 返回的 token 由 registry chunk 私有的 `tag-tone.ts` 映射到宿主 `Tag` 的 tone（`tag-workspace` → `info`、`tag-user` → `neutral`、`tag-bundled` → `outline`）；视图不直接给宿主 `Tag` 挂旧 `.tag-*` 样式类，token 不包含译文、不随语言变化。
- 旧 `.tag-*` 样式类已在票 #157 从主样式表退役，token 只作为 chunk 内部到宿主 `TagTone` 的映射键；主 bundle 的状态 / 来源标签直接给宿主 `Tag` 传 tone（`outline` / `neutral` / `info` / `success` / `warning` / `danger` / `quiet`）。
- 调用方通常组合使用：`sourceTagClass(row.source)` 提供标签色映射 token（经 `toneOf`），`registryLayerLabel(t, row.source)` 负责可读文本；搜索 haystack 用来源原值而非 token 或译文。
- 同文件的 `relationTagClass` 处理层关系色 token（`covers` → `tag-ok`，`shadows` / `covered` → `tag-warn`，无关系 → `null`），视图同样经 `toneOf` 映射到宿主 `Tag` tone；与本函数职责分开。

### 4. 不变量与状态 / 生命周期

- 纯函数，无状态、无缓存、无 IO；机器来源到类名的映射与语言无关。
- 不能把类名当作数据来源或反向从类名推导来源。

### 5. 错误与失败语义

- 类型层来源为行模型的联合；实现上未知来源落到 `tag-bundled` 分支，不抛错。
- 无错误 Union、无 abort。

### 6. 扩展点

- 新增来源时同步扩展 `sourceTagClass`、`toneOf`、`registryLayerLabel` 与 `model-links.ts` 的行展示。
- 不要在本函数里加入展示文本；文本由译者座位助手负责。

### 7. 示例或测试指针

- 测试：`test/registry-model-page.test.ts`（来源标签类与层标签）、`test/registry-i18n-batch3.test.ts`（文案与座位）。
- 调用方：`src/client/chunks/registry/model-links.tsx`、`model-rows.tsx`、`model-detail.tsx`、`prompts.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[i18n 索引](./i18n.md)、[TSX 写法规范](./tsx.md)、[GLOSSARY](../../GLOSSARY.md)

## ModelRow

### 1. 一句话职责

`ModelRow` 是 registry 列表里一条模型条目的纯数据投影：同时说明本空间的原始声明与合并生效面的赢家、层关系、只读/异常状态与关联面；不携带回调或 UI 状态。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/registry/registry-model.ts`；继承公共基座 `RegistryRowBase`，与 `AliasRow` 组成 `RegistryRow`。
- **生产**：`buildModelRows` / `buildRegistryRows`（同文件）。
- **出口边界**：registry chunk 私有件，跨包只 type-only 引用 `src/control/index.ts` 的投影类型。

### 3. 行为契约

- 基座字段：`key`（`model:space:name`）、`kind: 'model'`、`space`、`name`、`source`、可选 `path`、`layer`（`LayerRelation` 机器事实）、`readOnly`、`hasIssues`。
- 声明面：`declaration`（merged 行是赢家声明，层空间是 raw 声明）、`provider`、`model`、`route`（声明的 `provider/model`）、`group`（`modelGroup ?? modelName`）、可选 `sysPrompt`（仅声明存在时出现）。
- 生效面：`effective`（合并快照同名条目）、`effectiveRoute`、`available`（生效 `available`，已含组折叠）、`declaredAvailable`（本行 raw 声明值；merged 行经 `declaredAvailableOf` 取最高层声明；built-in / synthesized 无层声明时为 `undefined`，绝不用生效值顶替）、`synthesized`、`groupFolded`（只在生效行且声明为 true 但生效 `available` 为 false 时为真）。
- 关联面：`aliases`（指向本条目名的生效别名，含 built-in）、`fanIn`（同路线的生效别名，按线路去重，含指向本条目者，排除 built-in）、`reach`（经别名与 fanIn 触达的 agent，按 agent 去重，`via` 按 `zh-CN` 排序），可选 `health`（按 `healthByRoute` 传入；缺省不出现，UI 渲染「未判定」）。
- `readOnly` 由 `isReadOnlyModelEntry(effective)` 给出（`src/control/model-entry.ts`：来源为 `built-in` 或无 `path`）；`hasIssues` 为 `declaredAvailable === false || !effective.available`。
- 层空间的 `provider` / `model` / `declaredAvailable` 来自 raw 声明，`available` 与关联按 merged 生效面求值，所以被 project 覆盖的 user 行声明值与生效值可以不同。

### 4. 不变量与状态 / 生命周期

- 纯投影：同一快照/空间/选项得到相同行；不修改 `ControlSnapshot`，不重跑层合并，不调用链解析引擎。
- 行数据不随语言变化；展示词（层标签、健康词、关系词）由 `registryLayerLabel` / `healthLabel` / `layerRelationLabel` 在渲染点翻译。
- merged 行来自 `snapshot.models`（含内置/合成），层空间行来自 `snapshot.registryLayers` 的 raw 声明；同一代读取由快照保证。

### 5. 错误与失败语义

- 无错误 Union、无抛出：缺失健康值省略字段，缺失层声明读作 `undefined`，缺层由上层返回空行。
- 不从 `available` 猜测健康或声明值；没有文件的内置/合成条目不伪造 `path`。

### 6. 扩展点

- 新投影字段须先在 `src/control/index.ts` 暴露的 `ControlSnapshot` 类型落点，再在这里结构性引用（不 import contract 深路径）。
- 新展示词加助手与字典键，不写入行；新查询/过滤逻辑走 `evaluateRegistryQuery`。
- 写操作与编辑状态归页面/写管线，不塞进 `ModelRow`。

### 7. 示例或测试指针

- 测试：`test/registry-model.test.ts`（字段、组折叠、层关系、关联面、模块边界）、`test/registry-model-page.test.ts`、`test/registry-model-detail.test.ts`。
- 调用方：`src/client/chunks/registry/model-rows.tsx`、`model-detail.tsx`、`prompts.tsx`、`prompt-model.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [control 核心接口参考](./control.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## PanelTab

### 1. 一句话职责

`PanelTab` 是内置视图 id 的封闭联合（直接派生自 `AtelierViewId` / `ATELIER_VIEW_IDS`），供跨页聚焦路由等只认内置目的地的位置使用；它不是 registry 的 kind 或 space，也不再是页签来源——页签由 `agentAtelier.views` 条目元数据生成。

### 2. 定义 / 入口

- **定义**：`src/client/ui-core/panel-types.ts`；`PanelTab` 是 `AtelierViewId` 的别名（type-only 引用 `src/dsh/client/slot-contracts.ts`），同文件导出 `panelViewId`、`ReloadState`。页签键盘契约（←/→/Home/End 自动激活与焦点跟随）由宿主 `SegmentedTabs` 实现。
- **消费方**：`src/client/ui-core/panel-focus.ts`（路由返回内置 `PanelTab`）；`src/client/features/page.tsx` 的当前视图状态使用字符串 id（容纳第三方条目）；`src/client/ui-core/panel-types.ts` 的 `panelViewId` 由页头与视图根节点共用。
- **出口边界**：ui-core 内部件，不在 client 公共入口。

### 3. 行为契约

- 闭集由 `AtelierViewId`（`src/dsh/client/slot-contracts.ts` 的 `ATELIER_VIEW_IDS`）派生，不再维护第二份内置 id 清单；内置视图经 `agentAtelier.views` 子槽注册，全部保持挂载、用 `hidden` 切换（不卸载编辑器、草稿或滚动状态）。
- `panelViewId(tab)` 返回 `panel-view-${tab}`，参数是字符串：`aria-controls` 与 tabpanel 根节点共用这一处 id，第三方条目 id 同样适用，未知 id 不抛错。
- 页签来源是条目账本快照（见 [AtelierMainInjected](#atelierMainInjected) 与 [C6](#c6-srcdshclientslot-contractstsslot-契约)）：页签顺序取 `entriesOfSlot` 的 priority / order 结果，文案取条目 label thunk；内置四个条目的 `panel.tab.*` 键与顺序由连接器注册时给出，初始视图为 `agents`。
- 页签行的键盘契约（←/→ 循环、Home/End 首尾、自动激活并把焦点带到新页签、roving tabindex）由宿主 `SegmentedTabs` 实现；`PanelHeader` 只把视图元数据投影成 `{ value, label, id, panelId }`，不保留本地键盘处理。
- 跨页聚焦路由由 `panel-focus.ts` 基于 `PanelFocus` 给出内置页签：model 默认去 `prompts`（显式 `destination: 'models'` 可改去模型关联页），alias → `models`，agent → `agents`；`routeFocusRequest` 返回页签、待选中 agent（若有）与待消费目标。路由只返回内置目的地；第三方视图不参与跨页聚焦目的地。

### 4. 不变量与状态 / 生命周期

- `PanelTab` 只覆盖内置视图 id 与聚焦目的地；页签列表/顺序由 `agentAtelier.views` 条目账本决定，增删条目不需要改 `PanelTab`。
- 视图保持挂载是面板不丢草稿与编辑器状态的前提；切页签只改所有者属性 `activeViewId` 与各条目根的 `hidden`，不改视图内部状态、不卸载组件。
- `panelViewId` 是 aria 关联的唯一来源，不另拼 id。

### 5. 错误与失败语义

- 无异常、无 IO；`panelViewId` 对任意字符串都给出确定 id；第三方条目 id 不出现在 `PanelTab` 时，页面状态与页签条仍按字符串处理，不崩。
- 聚焦目标不在当前快照时由目的页等待，页签仍照常切换。

### 6. 扩展点

- 新增第三方视图：按 `agentAtelier.views` 的所有者属性 / hidden 契约注册一个 list 条目（`id`、`order`、`label` thunk 与渲染 `role=tabpanel` 根的组件），页签自动出现；不改 `PanelTab`、页面或页头。
- 新增内置视图：加进 `ATELIER_VIEW_IDS`（`PanelTab` 随之派生）与 `ATELIER_VIEW_COMPONENTS` 的 typed map，再补对应视图组件与字典；连接器按 `ATELIER_VIEW_IDS` 位次派生 id / order / `panel.tab.<id>` label 键并同步注册，无需另改注册清单。只有需要作为跨页聚焦目的地时才扩展 `panel-focus.ts`。
- 预览不新增第五个页签：它挂在 `prompts` 页顶部；若确实要加页签，按内置条目清单一次改齐。

### 7. 示例或测试指针

- 测试：`test/panel-header.test.ts`（SegmentedTabs 的 tablist DOM 与 jsdom 键盘切换）、`test/panel-shell.test.ts`（视图保持挂载、`hidden` 与元数据页签）、`test/panel-focus.test.ts`（跨页路由）、`test/host-client-views.test.tsx`（真实 slot bench）。
- 调用方：`src/client/ui-react/panel-header.tsx`、`src/client/features/page.tsx`、`src/client/features/views.tsx`、`src/client/ui-core/panel-focus.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[TSX 写法规范](./tsx.md)、[GLOSSARY](../../GLOSSARY.md)

## FrontmatterHeaderWidget

> 补充覆盖：client 域导出 class，不在覆盖矩阵 Tier A/B 排名内。

### 1. 一句话职责

`FrontmatterHeaderWidget` 是 editor chunk 中 frontmatter 块的块级 CodeMirror widget，渲染块头 chrome（类型 badge、保存状态、全局行范围，以及未保存且可写时的保存/回退按钮）；命令式 DOM，无 React。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/editor/chrome.ts`；同文件导出 `fillChrome`、`sameHeadMeta`、`RegionRailMarker`、`createRegionGutter` 与 `EditorHooks` / `HeadMeta` 类型。
- **挂载**：`src/client/chunks/editor/index.ts` 在 frontmatter 块起点用块级 `Decoration.widget`（`block: true`、`side: -1`）挂载。
- **出口边界**：editor chunk 私有模块导出；不在 `src/client/index.ts` 公共入口；editor chunk 不依赖 React。

### 3. 行为契约

- 构造接收 `meta: HeadMeta`（`id`、`kind`、`dirty`、`range`、`readonly`）与 `hooks: EditorHooks`（`t` 座位、`onDraftText`、`onSaveBlock`、`onRevertBlock`）。
- `eq` 比较：仅当对方也是 `FrontmatterHeaderWidget`、`hooks` 引用相同且 `sameHeadMeta` 成立才复用；`t` 不参与字段比较（语言变化时 handle 重建视图，避免 widget 保留旧语言 DOM）。
- `toDOM` 创建 `div.cm-fm-head`，调用 `fillChrome(..., true)`：容器加 `cm-head-chrome` 并设 `contentEditable=false`；渲染类型 badge（frontmatter 用 `t('editor.block.kindFrontmatter')`，其它 kind 直接用原值）、保存状态（dirty 加 `dirty` 类，文案 dirty/saved）、行范围（title 为范围提示）、填充占位，并在 `!readonly && dirty` 时追加保存/回退按钮。
- 按钮类名 `btn btn-sm cm-head-btn`，`dataset.icon` 固定 `✓` / `↩`（不随语言变），带 `aria-label` 与 `title`；`mousedown` 调 `preventDefault` 保持编辑器焦点，`click` 调 `preventDefault` + `stopPropagation` 后走 hooks 的最新回调。
- `estimatedHeight` 返回 31，为块级 widget 预留行高，避免首次布局跳动。

### 4. 不变量与状态 / 生命周期

- 块头 chrome 在 widget 内、不可编辑且不进入文本选区；回调对象身份恒定，sync 只更新 hooks 内部槽位，避免因回调换身份重建 widget。
- `dirty` 或 `readonly` 变化会经 `eq` 触发重建；`readonly` 时或已保存时不显示按钮。
- 图标标记与语言无关，按钮标签随 `t` 座位；hooks 的 `t` 也用于 chrome 所有文案。

### 5. 错误与失败语义

- 无错误 Union、无 IO；DOM 构建为同步纯操作，按钮回调抛错由调用方处理。
- 不提供无回调的降级态；hooks 缺失不会发生（类型必填）。

### 6. 扩展点

- 新增块头信息项时同步扩展 `HeadMeta`、`sameHeadMeta`、`fillChrome` 与接线处的 `meta` 构造；新增动作加到 `EditorHooks` 并由 `actionButton` 生成。
- 不引入 React；译者和回调仍从 hooks 线程进入，不直接读宿主 locale 服务。

### 7. 示例或测试指针

- 测试：`test/chunk-i18n.test.ts`（块头 chrome 的座位文案与 `fillChrome` 最小 document 桩）。
- 调用方：`src/client/chunks/editor/index.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [TSX 写法规范](./tsx.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[i18n 索引](./i18n.md)、[GLOSSARY](../../GLOSSARY.md)

## RegionRailMarker

> 补充覆盖：client 域导出 class，不在覆盖矩阵 Tier A/B 排名内。

### 1. 一句话职责

`RegionRailMarker` 是只携带 CSS class、不产生额外 DOM 内容的 editor gutter 标记，用 CSS 的 `::before` 在左栏绘制区域 rail 与首末横线。

### 2. 定义 / 入口

- **定义**：`src/client/chunks/editor/chrome.ts`，继承 CodeMirror 的 `GutterMarker`。
- **使用**：同文件 `regionRailForLine` 为文档行返回 marker，`frontmatterHeadRail` 为块头 widget 行返回 head rail；`createRegionGutter` 把它们装进 gutter 扩展。
- **出口边界**：editor chunk 私有模块导出，不在 client 公共入口。

### 3. 行为契约

- 构造接收一个 class 字符串并写入 `elementClass`；`eq` 比较对方也是 `RegionRailMarker` 且 `elementClass` 相同。
- `widgetMarker` 遇到 `FrontmatterHeaderWidget` 返回固定 head rail 类（`cm-region-rail`、`cm-region-rail-kind-frontmatter`、`cm-region-rail-head`、`cm-region-rail-widget`）；正文行由 `lineMarker` 返回 body 类，末行追加 `cm-region-rail-last`。
- 只标注 frontmatter（v1）；prose 不标记；frontmatter header 那一行由 widgetMarker 提供 head rail，文档行负责左侧栏与末行底线。
- gutter 类沿用 `cm-clipFoldGutter`；`lineMarkerChange` 只在 `EditorModel` 字段引用变化时触发更新。

### 4. 不变量与状态 / 生命周期

- marker 不产生 DOM 内容，只带 class；绘制由主样式表在 `.agent-atelier-page` 作用域下完成。
- marker 相等性只看 class 字符串；状态更新由 `EditorModel` 字段驱动，不自行监听文档变化。

### 5. 错误与失败语义

- 无抛出、无错误 Union；没有匹配块时 `regionRailForLine` 返回 `null`，CodeMirror 按无 marker 处理。

### 6. 扩展点

- 新增区域类型或 rail 样式时同步 `regionRailForLine` 的 class 列表、`widgetMarker` 判断与样式表；新的块类型需在 `EditorBlockKind` 与 editor layout 中落点。
- 不改为在 marker 中构造 DOM 或 React；仍由 gutter 机制渲染。

### 7. 示例或测试指针

- 测试：`test/chunk-i18n.test.ts`（editor chunk 边界相关）；本地样式规则由 `test/pane-layout-css.test.ts` 一类 CSS 守卫共同约束。
- 调用方：`src/client/chunks/editor/chrome.ts` 内部 `createRegionGutter`、`src/client/chunks/editor/index.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [TSX 写法规范](./tsx.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## UnregisteredTranslationKeyError

> 补充覆盖：client 域导出 class，不在覆盖矩阵 Tier A/B 排名内。

### 1. 一句话职责

`UnregisteredTranslationKeyError` 是「宿主 `t` 查不到键、返回键名本身」时合成的英文诊断错误；它面向开发者与日志，不进入翻译字典，也不直接作为用户文案。

### 2. 定义 / 入口

- **定义**：`src/client/ui-react/trans-text.tsx`；同文件导出 `isUnregisteredTranslationKeyError` 解包助手。
- **产生**：`translate` 在 `text === k` 时构造；默认 `console.error` 一次或 `strict` 模式抛出。
- **出口边界**：ui-react 模块导出，不在 `src/client/index.ts` 公共入口。

### 3. 行为契约

- 继承 `Error`；`name` 为 `'UnregisteredTranslationKeyError'`；`code` 固定为 `'translation-key-unregistered'`；保存 `key` 与可选 `params`；构造可传 `ErrorOptions`。
- 错误消息为英文：`Translation key "${key}" is not registered in the active locale or its fallbacks`。
- `isUnregisteredTranslationKeyError` 同时认 `instanceof` 与对象上的 `code === 'translation-key-unregistered'`（跨 chunk/模块副本时 `instanceof` 会失效，`code` 仍可判定）。
- 默认模式每个键只报告一次：模块级 `warnedKeys` Set 跨座位共享，命中后 `console.error(error)` 并继续返回键名渲染；`strict: true` 时直接抛出，不记录。

### 4. 不变量与状态 / 生命周期

- `code` 稳定，消息文本固定；不参与字典注册，也不会被翻译。
- `warnedKeys` 的生命周期是模块实例；换语言（新 `t` 座位）不会重复报告同一个键。
- `strict` 默认关闭，生产面板不会因一处漏注册整树卸载。

### 5. 错误与失败语义

- 本类就是错误表示本身；仅在 `strict` 模式下抛出。宿主 `t` 本身不抛错，仍返回键名。
- 非 strict 路径吞掉异常只留一次日志，渲染继续展示键名；错误信息中的 `params` 原样保留供诊断。

### 6. 扩展点

- 调用方用 `isUnregisteredTranslationKeyError` 识别，不依赖跨模块 `instanceof` 或消息文本匹配。
- 若新增未注册键策略，改 `TransTextOptions` / `translate` 的调用点；不要把这类诊断键放进 zh/en 字典。

### 7. 示例或测试指针

- 测试：`test/trans-text.test.tsx`（未注册键默认报告一次、strict 抛出、`isUnregisteredTranslationKeyError` 判定）、`test/i18n-types.test.ts`、`test/host-client-t-seat.test.tsx`；类型夹具 `test/fixtures/i18n/trans-text-bad-key.ts`。
- 调用方：`src/client/ui-react/trans-text.tsx` 的 `translate`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [i18n 索引](./i18n.md)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0010](../adr/0010-diagnostic-wire-keys.md)、[GLOSSARY](../../GLOSSARY.md)

## ATELIER_VIEW_COMPONENTS

### 1. 一句话职责

`ATELIER_VIEW_COMPONENTS` 是四个内置视图条目的薄入口组件表：它回答「内置四视图分别由哪个 React 组件挂进 `agentAtelier.views`」，不给条目注册元数据（id / order / label thunk 由连接器按 `ATELIER_VIEW_IDS` 派生持有），也不实现业务视图本身。

### 2. 定义 / 入口

- **定义**：`src/client/features/view-entries.tsx`；经 `src/client/index.ts` 公共入口导出。
- **消费方**：`src/dsh/client/index.ts` 的 `apply` 按 `ATELIER_VIEW_IDS` 顺序把四个组件分别注册为 `agentAtelier.views` 的 list 条目；视图业务组件在 `src/client/features/views.tsx`，编辑器子件在 `src/client/features/editor-parts.tsx`。
- **出口边界**：client 公共入口导出；dsh/client 只消费公共入口，测试 / 嵌入可经纯视图组件或条目表渲染。

### 3. 行为契约

- 键集合固定为 `ATELIER_VIEW_IDS` 的四个 id：`agents` / `models` / `prompts` / `history`；每个值是一个 React 函数组件，只接收所有者属性 `{ activeViewId: string }`。
- 条目组件从主页面提供的 React 上下文读取共享状态，再以纯 props 交给业务视图（`AgentsView` / `ModelsView` / `PromptsView` / `HistoryView`）；业务视图渲染各自的 `role=tabpanel` 根：`id=panel-view-<id>`、`aria-labelledby=panel-tab-<id>`、`hidden=activeViewId !== id`。
- 视图根由主样式表的显式 `[hidden] { display: none }` 规则隐藏（`agents-page` / `registry-view` / `history-view`），不依赖跨 outlet 的直接子选择器；业务视图内的控件（编辑器 chrome / 工具条 / 计划预览 / 文档状态 / 空态 / 重试）自票 #157 起复用宿主 `Button` / `Tag` / `PathLabel` 与宿主 icon。
- 视图保持常驻；切换 `activeViewId` 只改 `hidden`、不卸载组件。条目组件本身不懒加载 chunk——list / registry / editor chunk 仍由业务视图内既有挂载器按需加载。
- 第三方视图不通过本表扩展；它们按 `agentAtelier.views` 同一所有者属性 / hidden 契约自行注册，内置与第三方在页签来源与渲染上无特权差异。

### 4. 不变量与状态 / 生命周期

- 键集与 `ATELIER_VIEW_IDS` 同源、无第二份内置 id 清单；四个入口由连接器按 `ATELIER_VIEW_IDS` 顺序在 `apply` 时同步注册（order 按位次派生），随子槽声明生命周期装卸。
- 条目是无状态薄适配层：不持有业务状态，不订阅服务或 locale，不把宿主 renderer / slot 细节写进业务组件。
- 业务视图是纯 props 组件；测试不经宿主 renderer 也能用普通 props 渲染它们。

### 5. 错误与失败语义

- 在提供视图运行时的上下文之外渲染条目组件会显式抛错（缺失上下文不是可静默降级的空视图）；未知的 `activeViewId` 只会让内置视图 `hidden`，不抛错。
- 条目注册失败、子槽未声明等宿主错误沿连接器 `apply` / `slots.inject` 路径冒泡，不吞成空页签。

### 6. 扩展点

- 新增内置视图：同步 `ATELIER_VIEW_IDS`、本表、`src/client/features/views.tsx` 的纯视图与字典；连接器注册、`panel.tab.<id>` label 键与 `PanelTab` 均按 `ATELIER_VIEW_IDS` 派生，无需另改清单。只有需要跨页聚焦目的地时才扩展 `panel-focus.ts`。
- 第三方视图：不要改本表；按 `agentAtelier.views` 的所有者属性 / hidden 契约注册自己的条目组件。
- 不把 chunk 内容或完整业务页注册成条目，也不在条目里读宿主服务。

### 7. 示例或测试指针

- 测试：`test/dsh-client-apply.test.ts`（四个内置条目由 `apply` 同步注册、id / order / label thunk）、`test/host-client-views.test.tsx`（真实 slot bench 渲染全部条目、切 `hidden` 不卸载）、`test/panel-shell.test.ts`（纯视图 DOM 契约）。
- 调用方：`src/dsh/client/index.ts`（`apply` 注册四个条目）、`src/client/features/view-entries.tsx`。

### 视图条目注册示例

第三方视图条目的最小形状（示意，字段类型以宿主 `ui-slots` 与 [C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约) 为准）：

```text not-code
// 注册：id 唯一、order 决定页签顺序、label thunk 随当前语言返回标签
ctx.slots.inject('agentAtelier.views', () =>
  ctx.slots.register(
    { name: 'agentAtelier.views', id: 'my-view', order: 50, label: () => myLabel() },
    MyViewEntry,
  ),
)

// 条目组件：只从所有者属性取 activeViewId；显隐用 hidden，绝不卸载自身
function MyViewEntry({ activeViewId }) {
  return (
    <section
      id="panel-view-my-view"
      role="tabpanel"
      aria-labelledby="panel-tab-my-view"
      hidden={activeViewId !== 'my-view'}
    >
      ...
    </section>
  )
}
```

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)、[宿主接线与面板 · slots 注册](../learn/host-and-panel.md#slots-注册)
- [ClientContext](./dsh.md#clientcontext)、[PanelTab](#paneltab)、[C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## ATELIER_VIEW_IDS

### 1. 一句话职责

`ATELIER_VIEW_IDS` 是四个内置视图条目 id 的唯一常量清单（`['agents', 'models', 'prompts', 'history']`，顺序即页签顺序），连接器注册、`AtelierViewId` / `PanelTab` 与 `ATELIER_VIEW_COMPONENTS` 的键集都从它派生。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/slot-contracts.ts`；同文件导出 `AtelierViewId`（元素联合类型）。
- **消费方**：`src/dsh/client/index.ts`（按数组顺序同步注册 `agentAtelier.views` 条目，id 取常量、order 按位次派生）；`src/client/features/view-entries.tsx`（`ATELIER_VIEW_COMPONENTS` 键集）；`src/client/ui-core/panel-types.ts`（`PanelTab` 别名）。
- **出口边界**：不进 package `exports`；client 层作为窄入口 type-only 引用。

### 3. 行为契约

- 数组顺序是内置页签顺序；`AtelierViewId = (typeof ATELIER_VIEW_IDS)[number]`。
- 连接器按 `(index + 1) * 10` 派生注册 order，标签由 id 的 typed map 取得（`panel.tab.*`）；不另维护第二份内置 id / order 清单。
- 新增内置视图时同步数组、`ATELIER_VIEW_COMPONENTS`、纯视图与字典。

### 4. 不变量与状态 / 生命周期

- 常量数组运行期只读语义；`apply` 时同步注册四个条目，随子槽声明生命周期装卸。

### 5. 错误与失败语义

- 无异常、无 IO；类型层由 `AtelierViewId` 与 `Record<AtelierViewId, …>` 约束完整性。

### 6. 扩展点

- 第三方视图不扩展本常量；它们按 `agentAtelier.views` 同一契约自行注册。

### 7. 示例或测试指针

- 测试：`test/slot-contracts.test.ts`（id 与顺序）、`test/dsh-client-apply.test.ts`（注册与页签来源）、`test/prompt-preview-ui/preview-panel.test.ts`（预览不新增第五个页签）。

### 8. 相关链接

- 概念：[宿主接线与面板 · slots 注册](../learn/host-and-panel.md#slots-注册)
- [ATELIER_VIEW_COMPONENTS](#atelierviewcomponents)、[AtelierView](#atelierview)、[AtelierViewsSnapshot](#atelierviewssnapshot)、[PanelTab](#paneltab)、[C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约)、[dsh README](../dsh/README.md#agentatelierviews-运行时契约)

## AtelierView

### 1. 一句话职责

`AtelierView` 是页签来源快照里的一条视图投影：从 `agentAtelier.views` 条目账本取出 id 与当前语言解析后的 label，供页签条消费；它不包含组件或注册元数据。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/slot-contracts.ts`；同文件声明 `AtelierViewsSnapshot` 与 `AtelierMainInjected`。
- **产生方**：`src/dsh/client/views-source.ts` 的 `createViewsSnapshotSource` 从 `entriesOfSlot('agentAtelier.views')` 投影。
- **消费方**：`AtelierViewsSnapshot.views`、`AtelierMainInjected.useViews` 的选择器与 `src/client/ui-react/panel-header.tsx` 的页签条投影。

### 3. 行为契约

- 字段：`id`（条目 `options.id`；第三方条目按同一契约进入）与 `label`（label thunk 或字符串，缺省回退 id；按宿主 `resolveSlotLabel` 等价语义本地解析，locale revision 变化时重读）。
- 顺序按 `entriesOfSlot('agentAtelier.views')` 的 priority / order 排列；条目增删或排序变化使快照失效。
- 不携带组件、order 或注册选项；业务组件经 `agentAtelier.views` 子槽渲染。

### 4. 不变量与状态 / 生命周期

- 只读投影，随快照源生命周期更新；无变化时快照引用稳定。

### 5. 错误与失败语义

- 条目缺 id 时被投影跳过；label thunk 抛错按宿主 `resolveSlotLabel` 同样语义向外冒泡；未知 id 不崩。

### 6. 扩展点

- 视图元数据扩展要同步本类型、`AtelierViewsSnapshot`、`views-source.ts` 投影与消费方选择器。

### 7. 示例或测试指针

- 测试：`test/dsh-client-apply.test.ts`（投影、locale 重读、第三方条目）、`test/slot-contracts.test.ts`（类型契约）、`test/host-client-views.test.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · slots 注册](../learn/host-and-panel.md#slots-注册)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [ATELIER_VIEW_IDS](#atelierviewids)、[AtelierViewsSnapshot](#atelierviewssnapshot)、[AtelierMainInjected](#ateliermaininjected)、[C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约)

## AtelierViewsSnapshot

### 1. 一句话职责

`AtelierViewsSnapshot` 是页签来源快照的只读形状：持有当前条目账本投影出的 `views` 列表；它不承担范围数据，也不包含页签状态。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/slot-contracts.ts`；同文件声明 `AtelierView`、`AtelierMainInjected`。
- **产生方**：`src/dsh/client/views-source.ts` 的 `getSnapshot()`；经 `AtelierMainInjected.useViews` 选择钩子交给页面。
- **消费方**：`src/client/ui-react/panel-header.tsx`（投影页签）、`src/client/features/agent-control-page.tsx`（`useViews` 顶层读取）。

### 3. 行为契约

- `views: readonly AtelierView[]`，按 `entriesOfSlot('agentAtelier.views')` 的 priority / order 排列。
- 条目增删、排序变化或 locale 切换后重新投影；无变化时快照引用稳定。
- 选择钩子按 `(snapshot: AtelierViewsSnapshot) => T` 投影，组件不直接持有快照源。

### 4. 不变量与状态 / 生命周期

- 只读快照，随 `apply` 创建的源与 `ctx.effect` 卸载清理；不读取宿主客户端服务。

### 5. 错误与失败语义

- 快照源未安装时读取抛错（不会发生：由连接器 `apply` 创建）；未知条目 id 只作为普通视图进入列表。

### 6. 扩展点

- 新增快照字段需同步本类型、`views-source.ts` 投影与消费方选择器；不要把范围数据塞进快照。

### 7. 示例或测试指针

- 测试：`test/dsh-client-apply.test.ts`（快照引用稳定与 locale 重读）、`test/slot-contracts.test.ts`（类型断言）、`test/host-client-views.test.tsx`。

### 8. 相关链接

- 概念：[宿主接线与面板 · slots 注册](../learn/host-and-panel.md#slots-注册)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [AtelierView](#atelierview)、[AtelierMainInjected](#ateliermaininjected)、[ATELIER_VIEW_IDS](#atelierviewids)、[C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约)

## AtelierMainInjected

### 1. 一句话职责

`AtelierMainInjected` 是本插件 `main` 注册面 `inject` 的返回面类型：把页签来源快照的选择钩子 `useViews` 交给 `AgentControlPage`；它不携带 scope 数据，也不替代 slot 级注入或宿主标准 hooks。

### 2. 定义 / 入口

- **定义**：`src/dsh/client/slot-contracts.ts`；同文件声明 `AtelierViewsOwner`、`AtelierView`、`AtelierViewsSnapshot`、`AtelierViewId` 与 `ATELIER_VIEW_IDS`。经 `src/client/index.ts` 公共入口再导出类型（连接器 `src/dsh/client/index.ts` 也 re-export）。
- **产生方**：`src/dsh/client/index.ts` 的 `apply` 在 `main` 注册选项里返回 `{ useViews }`；快照源实现在 `src/dsh/client/views-source.ts`。
- **消费方**：`AgentControlPageProps` 显式包含本面（`PropsRuntime<'main'>` 的所需钩子 + `PropsRenderSlots<'agentAtelier.views'>` + `AtelierMainInjected`），顶层无条件调用 `useViews`。

### 3. 行为契约

- 唯一成员 `useViews` 是选择器钩子：接收 `(snapshot: AtelierViewsSnapshot) => T`，返回当前投影；`AtelierViewsSnapshot.views` 是 `readonly AtelierView[]`（`{ id, label }`），按 `entriesOfSlot('agentAtelier.views')` 的 priority / order 顺序排列。
- 快照源汇入三项输入：`entriesOfSlot('agentAtelier.views')`（视图条目枚举）、标签解析（label thunk 或字符串，缺省回退条目 id；按宿主 `resolveSlotLabel` 等价语义由本层本地解析，不运行期 import 宿主包）与 `ctx.slots.subscribe('agentAtelier.views', ...)` / `ctx.locale.subscribe(...)` 的失效通知。
- 条目增删、排序变化或 locale 切换都会使缓存失效并通知订阅者；无变化时 `getSnapshot()` 返回稳定引用。locale 变化后页签标签按新语言重读（thunk 在读取时求值）。
- 该面不会从注册选项反推：`main` 的 `SlotMap` 条目由 `ui-layout` 声明，本仓不能再合并一次（重复声明即 TS2717），也没有给 `main` 追加 slot 级 `inject.hooks` 的合法位置；因此组件 props 必须显式写出 `AtelierMainInjected`。

### 4. 不变量与状态 / 生命周期

- 快照源在 `apply` 中创建并在 `ctx.effect` 中释放对 slots / locale 的订阅；插件重挂载不叠加订阅。
- 视图条目的账本是唯一页签来源：内置四个条目与第三方条目都经同一投影进入 `views`；页签顺序由条目元数据决定，不在页头/页面硬编码。
- 本层不运行期 import 任何宿主包（含 `ui-slots` / `dsh-client-store`），也不合并 `LocaleNamespaceMap`；`main` 仍不声明 locale 座位。

### 5. 错误与失败语义

- 视图条目缺 id 时被投影跳过；缺 label 时回退 id；label thunk 抛出的异常按宿主 `resolveSlotLabel` 同样语义向外冒泡。
- 未安装快照源 / 上下文不会发生（由连接器 `apply` 创建）；源只提供快照读取与订阅，不返回错误 Union。

### 6. 扩展点

- 视图元数据扩展要同步 `AtelierView` / `AtelierViewsSnapshot`、`views-source.ts` 的投影与消费方选择器；不要把新数据塞进范围数据注入或 slot 级 `inject.hooks`。
- 新增内置条目时连接器在 `agentAtelier.views` 的 `inject` 回调里同步注册（带 id / order / label thunk）；第三方条目由各自插件按同一契约注册。
- 如果未来宿主让 `main` 拥有可合并的 slot 级 `inject.hooks`，应另立 ADR 评估，不在本票放宽坐标。

### 7. 示例或测试指针

- 测试：`test/dsh-client-apply.test.ts`（快照投影、locale / 条目变化、第三方条目与未知 id、卸载清理）、`test/slot-contracts.test.ts`（类型契约）、`test/host-client-views.test.tsx`（真实 renderer 下页签标签随 locale 更新）、`test/agent-control-page.test.tsx`（壳顶层消费钩子）。
- 调用方：`src/dsh/client/index.ts`（`apply` 构建注入面与快照源）、`src/client/features/agent-control-page.tsx`（`AgentControlPageProps` 消费）。

### 8. 相关链接

- 概念：[宿主接线与面板 · slots 注册](../learn/host-and-panel.md#slots-注册)、[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [ClientContext](./dsh.md#clientcontext)、[PanelTab](#paneltab)、[C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约)、[client README](../client/README.md)、[dsh README](../dsh/README.md)、[GLOSSARY](../../GLOSSARY.md)

## AgentControlPageProps

### 1. 一句话职责

`AgentControlPageProps` 是 `main` 座位页面组件 `AgentControlPage` 的 props 类型：显式组合它需要的宿主标准 hooks、子槽渲染面与注册面注入面；它不复述 slot 形状，也不含 locale 座位合成的 `t`。

### 2. 定义 / 入口

- **定义**：`src/client/features/agent-control-page.tsx`，由 `PropsRuntime<'main'>` 的所需钩子（`useWorkspaces` / `useSessions`）、`PropsRenderSlots<'agentAtelier.views'>` 与 `AtelierMainInjected` 组合而成。
- **公共出口**：经 `src/client/index.ts` 导出，并由 `src/dsh/client/index.ts` re-export；类型契约由 `test/slot-contracts.test.ts` 与 `test/i18n-types.test.ts` 的编译探针校验。
- **消费方**：连接器 `src/dsh/client/index.ts` 在 `main` 注册点用它约束 `AgentControlPage` 的组件签名。

### 3. 行为契约

- 必填成员：宿主标准 hooks `useWorkspaces` / `useSessions`、注入面 `useViews`（选择器钩子）与子槽渲染面 `renderSlot`；可选 phantom `__renders` 只参与「声明了 children 就必须消费 renderSlot」的静态校验（`RendersCheck`）。
- `AgentControlPage` 在顶层无条件调用 `useWorkspaces` / `useSessions` / `useViews`：前两者分别用于首帧 `bootstrapScopeChoice` 与下传 `AgentsWorkspace` 的列表读取，`useViews` 取页签元数据；就绪后把 `views` 与绑定 `renderSlot('agentAtelier.views', owner)` 的 `renderViews` 回调下传给页面。
- 子槽渲染调用不传 `only`，一次渲染 `agentAtelier.views` 的全部条目；所有者属性只含 `{ activeViewId }`。
- 类型不包含由 locale 座位合成的 `t`：主 bundle 文案走全局译者运行时，`main` 注册不声明 locale 座位、不合并 `LocaleNamespaceMap`。

### 4. 不变量与状态 / 生命周期

- 组合是显式的：宿主不会从 `main` 注册选项的 `inject` 反推注入面，也不会从 `children` 反推 `renderSlot`，因此本类型必须写全三个面；`main` 的 `SlotMap` 条目归 `ui-layout`，本仓不能再合并一次，也不能改用 slot 级 `inject.hooks`。
- 页面状态（`client` / 快照 / 存储面 / 范围 bootstrap）由 `AgentControlPage` 自己持有；props 只承载三类框架交付面，不承载业务状态。
- 本类型是从宿主真实声明派生的组合，不是第二份 slot / hooks 形状镜像。

### 5. 错误与失败语义

- 编译期：缺少任一必需成员、locale 座位多余或 `t` 被当 props 读取（`TS2339`）都会在注册点 / 探针处报错；声明 `children` 而组件不消费 `renderSlot` 触发 `RendersCheck`。
- 运行期：服务未就绪由宿主 `inject` 等待决定是否调用 `apply`；props 缺席在真实渲染路径不发生，本类型不返回错误 Union。

### 6. 扩展点

- 新增 `main` 需要的宿主标准面：先在宿主 / 本仓 `slot-contracts.ts` 的声明合并落类型，再把成员显式加进本类型与组件顶层调用。
- 新增 `main` 注册面注入数据：扩展 `AtelierMainInjected` 与连接器 `inject` 返回面，并同步本类型；不要给 `main` 另造 slot 级 `inject.hooks` 或重建范围数据注入。
- 子槽渲染能力仍只经 `PropsRenderSlots<'agentAtelier.views'>`；不要把宿主 `renderSlot` 细节传进业务视图组件。

### 7. 示例或测试指针

- 测试：`test/slot-contracts.test.ts`（props 组合的类型断言）、`test/dsh-client-apply.test.ts`（`main` 子槽与注入面注册）、`test/agent-control-page.test.tsx`（顶层数据链与 `useViews` / `renderSlot` 传入）、`test/i18n-types.test.ts` 的 `panel-props-no-t.ts`、`test/host-client-views.test.tsx`（真实 renderer 下的完整 props 交付）。
- 调用方：`src/dsh/client/index.ts`（`main` 注册）、`src/client/features/agent-control-page.tsx`（定义与消费）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)、[宿主接线与面板 · slots 注册](../learn/host-and-panel.md#slots-注册)
- [AtelierMainInjected](#ateliermaininjected)、[ClientContext](./dsh.md#clientcontext)、[C6 slot 契约](#c6-srcdshclientslot-contractstsslot-契约)、[PanelTab](#paneltab)、[client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)、[GLOSSARY](../../GLOSSARY.md)

## 补充：dsh/client 浏览器接线（C1–C8）

下列条目恢复旧 README 中 `src/dsh/client/` 的行为描述（恢复候选 C1–C5），与前面的符号条目互补；这些模块不是 client 域公共入口，但共同构成浏览器接线契约。

### C1 `src/dsh/client/index.ts`：slots 注册面

- **导出**：`apply`、`inject`（等待 `slots` 与 `locale`）、`ClientContext`；为保持既有入口面 re-export `AgentControlPage`、`AgentControlIcon` 与类型 `AgentControlPageProps` / `AtelierMainInjected`。`ClientSlots` / `RegistrationOptions` / `SlotOwnerProps` 等宿主 slot 形状结构镜像已删除。
- **注册**：`apply` 在 `ctx.effect` 中注册 zh+en 字典（`registerAtelierLocales`）并调用 `installTranslatorRuntime(ctx.locale)` 安装全局译者运行时，卸载时一并向运行时释放订阅与字典 disposer；并在 `apply` 中创建 `agentAtelier.views` 页签来源快照源（`views-source.ts`：`entriesOfSlot` + 本地 label 解析 + `slots.subscribe` / `locale.subscribe`）、以另一 `ctx.effect` 登记卸载清理；快照源经 `main` 注册面 `inject` 以 `AtelierMainInjected`（`useViews`）交给 `AgentControlPage`。`inject('sidebar.panellist', ...)` 注册侧栏行（`id = 'agent-atelier'`、`order: 5`），`label` 是 `() => t('panel.title')` thunk（宿主解析标签并在语言变化时重读，不声明 `locale` 座位）；同一 id 通过 `inject('main', ...)` 注册中央面板（`key: 'agent-atelier'`），声明 `children: { 'agentAtelier.views': { kind: 'list', scope: 'root' } }` 与 `inject: () => ({ useViews })`（不是范围数据注入），**不声明 `locale` 座位、不合并 `LocaleNamespaceMap`**；再经 `inject('agentAtelier.views', ...)` 在子槽声明时按 `ATELIER_VIEW_IDS` 顺序同步注册四个内置视图条目（id 取常量，order 按位次派生，带 `panel.tab.*` label thunk）。`ClientContext` 只保留 `slots` / `locale` / `effect`，不再有 `get`；连接器不读取宿主客户端服务，范围数据经宿主标准 hooks（`PropsRuntime<'main'>`）由 `AgentControlPage` 消费。
- **类型来源**：`ClientContext.slots` 取宿主 `ui-renderer` 的 `SlotRegistry` 的 `inject` / `register` / `entriesOfSlot` / `subscribe` 四面；`main` 的 `SlotMap` 条目取 `ui-layout`、`sidebar.panellist` 取 `ui-sidebar`（均 type-only import 宿主发布声明）；`ClientContext.locale` 仍用 `AtelierLocaleFace` 结构镜像。类型测试在 `test/i18n-types.test.ts` 用宿主真实注册面断言「不合并 `agentAtelier` locale」「未声明座位时 props 无 `t`」「`AgentControlPageProps` 无 `t`」；行为测试 `test/dsh-client-apply.test.ts`。
- **边界**：本模块只把宿主上下文接到 `src/client/index.ts` 公共入口；不承载泛 UI，不运行期 import 宿主包（含 `ui-slots` 的 `resolveSlotLabel` 与 `dsh-client-store`）；连接器只做注册与快照投影，不读取宿主客户端服务；`agentAtelier.views` 标签按宿主 `resolveSlotLabel` 等价语义本地解析（thunk 或字符串，缺省回退条目 id）。

### C3 `src/dsh/client/chunk-contracts.ts`：跨 bundle 形状

- 导出跨 bundle 协作形状：`EditorChunk`、`ListChunk`、`RegistryChunk`、`DocumentEditorOptions` / `DocumentEditorHandle`、`EditorBlock` / `EditorBlockKind` / `EditorFraming`、`PanelFocus` / `PanelFocusKind` / `RegistryDestination`、`ChunkTranslator` / `RegistryTranslator`、`AgentListViewProps`、`RegistryViewProps`、`RegistryWriteOutcome` / `RegistryWriteRow` / `RegistryWriteFailureCode` / `RegistryWriteHandler`、`RegistryChainHandler`。
- 系统提示词预览的视图 DTO 与渲染信封在此做 **type-only re-export**：定义在 `src/contract/prompt-preview.ts` 与 `src/contract/prompt-preview-route.ts`（`PromptPreviewView`、`PromptPreviewHandler`、`PromptPreviewDegradation`、`PromptPreviewTier`、`PromptSegmentsView` 等），不保留第二份定义；投影函数留在 `src/assembly/`，运行期代码不过界。
- 约束：chunk 只读 contract 与 `chunk-contracts`；本文件只读 contract、control 与 `src/client/index.ts`，不得走 client 深路径。

### C4 `src/dsh/client/chunk-loader.ts`：懒加载接缝

- 导出 `loadEditorChunk`、`loadListChunk`、`loadRegistryChunk` 三个函数，分别对应 `lib/client.editor.js`、`lib/client.list.js`、`lib/client.registry.js`。
- 构建时由 `scripts/client-build/plugins.ts` 的 chunk-loader 插件（由 `scripts/vite-client.config.ts` 组装）按 `scripts/client-build/chunks.ts` 的 `CLIENT_CHUNKS` 元数据把本模块替换为对三个 chunk 源入口的动态 `import()`，Vite 据此自然拆出 `lib/client.*.js` 与共享 chunk；CJS 产物里的动态 chunk require 再由异步改写插件改写成宿主 `require.async('./client.<name>.js')` 转发（模块加载器按需加载包内资源，并把同步共享 chunk 记入 `deps` 先注册，再解析为 chunk 导出）。源码体只给类型检查用，未构建运行时调用会抛错 `chunk loading is only available inside the built client bundle`。
- 主 bundle 保持轻壳；**源码层**三个 chunk 各自封口、互不 import 也不回流主壳，运行期值只走 control 的浏览器安全窄子入口；**产物层** Vite 可拆出共享 chunk，主入口 / 懒加载 chunk 的注册头带同步 `deps`（构建机制权威说明见 [client README](../client/README.md#构建链与产物)）。

### C6 `src/dsh/client/slot-contracts.ts`：slot 契约

- 本插件的唯一类型声明落点：以宿主 `ui-slots` 的 slot 表与全局钩子座位为唯一真相，本仓只做声明合并——合并出面板内部的视图条目槽 `agentAtelier.views`（list、root 作用域，所有者属性只给当前视图 id），并把宿主的工作空间 / 会话选择器钩子合并到全局座位上，快照类型就是 `WorkspaceListLike` / `SessionListLike` 两个结构切片。
- 导出视图条目槽的所有者属性类型 `AtelierViewsOwner`、四个内置视图条目 id 常量 `ATELIER_VIEW_IDS`（顺序即页签顺序）、`AtelierViewId`，以及页签来源契约 `AtelierView` / `AtelierViewsSnapshot` / `AtelierMainInjected`（见 [AtelierMainInjected](#ateliermaininjected)）。契约只供本包内部使用，不进 `package.json` 的 `exports`；client 层把它列为窄入口只做 type-only import。
- 消费方式（票 #155）：`AgentControlPageProps = Pick<PropsRuntime<'main'>, 'useWorkspaces' | 'useSessions'> & PropsRenderSlots<'agentAtelier.views'> & AtelierMainInjected`；`AgentControlPage` 顶层无条件调用两个数据钩子与 `useViews`，把 `views`（视图元数据）与 `renderViews`（绑定 `renderSlot('agentAtelier.views', owner)` 的回调）经 props 传给 `AgentsWorkspace`；`useSessions` 只用于首帧 `bootstrapScopeChoice`。页签来源快照源在同层 `views-source.ts`，由 `apply` 创建与卸载清理。
- 边界：钩子的快照类型是结构化声明，不是宿主真实声明的转述——真实的 `ui-workspace` / `ui-session` 类型与本模块进入同一个编译单元会冲突，浏览器翼不得 import 它们。类型契约由 `test/slot-contracts.test.ts` 在编译期断言，连接器注册类型由 `test/dsh-client-apply.test.ts` 与 `tsc --noEmit` 校验。

### C7 `src/client/ui-react/translator-runtime.tsx`：全局译者运行时

- `installTranslatorRuntime(locale)` 由连接器在 `apply` 调用（也供测试 / 嵌入传入可注入 locale face）：读取 `locale.getSnapshot().revision`，经 `atelierTranslator(locale)` 取得绑定座位并在每次 revision 包一层新的 `t` 引用，再调用 `createTransText(t)` 封装当前 `T`；订阅 `locale.subscribe`，revision 变化时发布新快照并通知已挂载组件。再次安装先释放上一份订阅（全局只有一个运行时）；返回的卸载函数释放订阅并清空运行时，过期卸载函数是空操作。
- `useTranslator()` 经 `useSyncExternalStore` 读取当前 `{ revision, t, T }`：同一 revision 内 `t` / `T` 引用稳定，revision 变化产生新 `t` 与新 `T`（`T` 仍等于 `createTransText(t)`）。主 bundle 组件用它取文案，不再接收显式 `t` props；`EditorMount` / `RegistryMount` / `LazyAgentListView` 把当前 `t` 传给独立 chunk（`ChunkTranslator` 契约不变）。
- 边界：运行时只依赖 `AtelierLocaleFace` 类型镜像与 `TransText` 原语，不直接依赖宿主；独立 chunk 不能回引主 bundle。行为测试见 `test/translator-runtime.test.tsx` 与 `test/dsh-client-apply.test.ts`。

### C8 工作空间范围数据链：宿主标准 hooks 与首帧推导

- **读取面**：`AgentControlPage` 经 `main` 座位的 `PropsRuntime<'main'>` 拿 `useWorkspaces` / `useSessions`（声明合并见 `src/dsh/client/slot-contracts.ts`），在顶层无条件调用；`main` 的注册面 `inject` 只提供 `useViews`（票 #155），`ClientContext` 不再有 `get`，也不读取宿主客户端服务。两个快照切片是 `WorkspaceListLike` / `SessionListLike`。
- **首帧**：`bootstrapScopeChoice({ workspaces, sessions, storage })` 在壳的 `useState` 惰性初始化里同步执行；`workspaces` 缺席或形状不对按「列表不可用」处理，`storage` 是 `getItem` / `setItem` 的最小切片（`sessionStorage` 在隐私模式下拿不到时缺席，面板仍可用只是不记住）。`initialChoice` 的 `cwdOf` 直接进首次快照请求。
- **推导规则**（`deriveChoice` / `scopeNoticeOf`，纯函数）：记住的显式选择（`REMEMBERED_USER = 'user'` 或 workspaceId）→ 当前会话 cwd（`retainedBy.mainView > 0`，多行命中取 `updatedAt` 最大；cwd 没匹配到已注册工作区时诚实落 `USER_CHOICE`，不跳去别的工作区）→ 最近活跃工作区（工作区内会话最新 `updatedAt`，无会话用 `createdAt`，同分取先出现）→ `USER_CHOICE`。`listStatusOf`：`undefined` → `unavailable`、`phase === 'pending'` → `pending`、其余 → `ready`。记住的 workspace 已不在列表且 `listsReady !== false` 且列表非空时带 `staleRemembered` 并写回新选择（`SCOPE_STORAGE_KEY = 'dsh-agent-atelier/workspace-scope/v1'`）；列表未就绪不算失效。提示形状与 `DiagnosticWire` 同构（`severity` / 兜底 `text` / `textKey` / `params`）：列表不可用、服务端回退、项目根不同三种提示；`scopeSettled: false` 时跳过与旧快照相关的判断。
- **下传与纯 props**：`AgentsWorkspace` 经 props 收 `useWorkspaces` 快照选择函数、`storage`、`initialChoice`、`views`（页签元数据）与 `renderViews` 回调；它持有 snapshot / drafts / save / reports / 焦点回调与当前视图 id，把四个视图的纯 props 切片放进 React 上下文（`src/client/features/view-runtime.tsx`）供条目薄适配层读取，并用 `ViewRuntimeProvider` 包住页头与子槽出口。`PanelHeader` / `WorkspaceSelect` 仍纯 props；四个业务视图（`src/client/features/views.tsx`，编辑器子件在 `src/client/features/editor-parts.tsx`）与 `ATELIER_VIEW_COMPONENTS` 薄入口都不接触宿主 renderer。范围推导只保留 `workspace-scope.ts` 的纯函数与 `scope-bootstrap.ts` 的首帧推导 / 失效写回，数据全部来自宿主标准 hooks 与 `sessionStorage`。
- **错误语义**：hook 快照缺席 / 形状不对落到用户全局（列表不可用提示）；存储读写抛错吞掉；`deriveChoice` 不抛错。
- **测试**：`test/workspace-scope.test.ts`、`test/agent-control-page.test.tsx`、`test/panel-shell.test.ts`、`test/i18n-panel.test.ts`、`test/chunk-i18n.test.ts`、`test/dsh-client-apply.test.ts`、`test/host-client-views.test.tsx`。

### 相关测试

- `test/dsh-client-apply.test.ts`（slots 注册、`main` 子槽声明 / `useViews` 注入面、四个内置条目与页签来源快照、无 locale 座位与字典 / 运行时生命周期）、`test/i18n-types.test.ts`（座位推导类型断言）、`test/host-client-t-seat.test.tsx`（宿主译者座位）、`test/host-client-views.test.tsx`（真实 slot bench：条目常驻、`hidden` 切换、locale 文案更新）、`test/main-primitives.test.tsx`（主 bundle 控件 DOM 契约与交互）、`test/pane-layout-css.test.ts`（样式作用域、视图根 `[hidden]` 与旧样式退役）、`test/prompt-preview-seam.test.ts`（类型围栏）、`test/workspace-scope.test.ts`（范围推导与降级）、`test/agent-control-page.test.tsx`（首帧 cwd 与降级）。
- 浏览器构建产物当前没有单测：产物形状与源映射验收留待独立编辑器无头单测（#167/#169）。

## WorkspaceListLike

### 1. 一句话职责

面板从宿主 `useWorkspaces` 选择器钩子读取工作空间列表快照时认的**结构切片**：只认形状、不认宿主的品牌类型。它回答「列表里有哪些工作区、列表是否就绪」，不回答范围选择怎么定。

### 2. 定义 / 入口

定义在 `src/client/ui-core/workspace-scope.ts`，经 `src/client/index.ts` 公共入口导出。浏览器侧的 slot 契约（`src/dsh/client/slot-contracts.ts`）把它定为宿主工作空间选择器钩子交付给面板的快照类型；`AgentControlPage` 经 `PropsRuntime<'main'>` 的 `useWorkspaces` 选择器读到它并用于首帧 `bootstrapScopeChoice({ workspaces, sessions, storage })`，`AgentsWorkspace` 经 props 收到同一选择函数读取列表状态。

### 3. 行为契约

- `items` 是工作区行：每行带工作区 id、宿主目录路径、标题、所属会话 id 列表、创建与最近修改时间。
- `state` 与 `phase` 可选；`phase` 为 pending 表示列表还没就绪，此时 `items` 可能只是空占位。
- 字段缺失或形状不对时由读取方按「列表不可用」处理，类型本身不做校验。
- 列表状态由 `listStatusOf` 折算：快照缺席 → `unavailable`；`phase === 'pending'` → `pending`；其余 → `ready`。`bootstrapScopeChoice` 以 `listsReady = listStatusOf(list) === 'ready'` 判定记忆是否失效，未就绪时不算失效。

### 4. 不变量与状态 / 生命周期

- 纯类型，没有运行期状态。
- 形状是宿主工作空间快照的子集：宿主新增字段不影响本仓；但字段改名不会在编译期暴露，宿主升级时按升版 SOP 核对。

### 5. 错误与失败语义

类型不抛错。hook 快照缺席或形状不对由范围推导退化成「没有列表」（落用户全局并提示列表不可用），面板仍可用。

### 6. 扩展点

需要新字段时在本切片上加成员，并由读取方对缺失做降级；不要为此 import 宿主的 `ui-workspace` 类型——它与本仓的钩子声明在同一编译单元里互斥。

### 7. 示例或测试指针

- 调用方：`src/client/ui-core/workspace-scope.ts` 的推导函数、`src/client/ui-core/scope-bootstrap.ts`、`src/client/features/agent-control-page.tsx`、`src/client/features/page.tsx`。
- 测试：`test/workspace-scope.test.ts`（推导与降级）、`test/agent-control-page.test.tsx`（首帧 cwd / 降级）、`test/slot-contracts.test.ts`（钩子快照类型的编译期断言）。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0012](../adr/0012-browser-wing-host-type-access.md)、[GLOSSARY](../../GLOSSARY.md)

## SessionListLike

### 1. 一句话职责

面板从宿主 `useSessions` 选择器钩子读取会话列表快照时认的**结构切片**：只取范围推导要用的会话字段，不认宿主的品牌类型。它回答「哪个会话是当前正在看的、各会话最近何时更新」，不维护任何会话状态。

### 2. 定义 / 入口

定义在 `src/client/ui-core/workspace-scope.ts`，经 `src/client/index.ts` 公共入口导出。浏览器侧的 slot 契约（`src/dsh/client/slot-contracts.ts`）把它定为宿主会话选择器钩子交付给面板的快照类型；`AgentControlPage` 经 `PropsRuntime<'main'>` 的 `useSessions` 选择器读到它，用于首帧 `bootstrapScopeChoice({ workspaces, sessions, storage })`（当前会话 cwd 与最近活跃工作区）。

### 3. 行为契约

- `byId` 以会话 id 为键。每行只读三个可选字段：工作目录、最近更新时间，以及各视图的保留计数。
- 「当前会话」的判法：主视图保留计数大于零的那一行；多行同时命中时取最近更新时间最大者，保证确定性。
- `currentSessionCwd` / `recentWorkspaceId` 从行里读 cwd / updatedAt / retainedBy；快照或 `byId` 缺席时按没有会话处理。

### 4. 不变量与状态 / 生命周期

- 纯类型，没有运行期状态。
- 形状是宿主会话列表状态的子集：宿主新增字段不影响本仓；字段改名不会在编译期暴露，宿主升级时按升版 SOP 核对。

### 5. 错误与失败语义

类型不抛错。行上字段缺失时推导按「没有这项信息」跳过该行；快照或 `byId` 缺席当作没有会话，不影响其余行。

### 6. 扩展点

需要新字段时在本切片上加可选成员，并让推导对缺失保持容错；不要为此 import 宿主的 `ui-session` 类型——它与本仓的钩子声明在同一编译单元里互斥。

### 7. 示例或测试指针

- 调用方：`src/client/ui-core/workspace-scope.ts` 的当前会话与最近工作区推导、`src/client/ui-core/scope-bootstrap.ts`。
- 测试：`test/workspace-scope.test.ts`、`test/agent-control-page.test.tsx`、`test/slot-contracts.test.ts`。

### 8. 相关链接

- 概念：[宿主接线与面板 · 界面翼](../learn/host-and-panel.md#界面翼)
- [client README](../client/README.md)、[src/client/AGENTS.md](../../src/client/AGENTS.md)
- [ADR-0012](../adr/0012-browser-wing-host-type-access.md)、[GLOSSARY](../../GLOSSARY.md)
