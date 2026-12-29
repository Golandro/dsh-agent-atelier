# YAML 核心接口参考

状态：**现行专题（2026-12-17）**。本页覆盖 yaml 域中对外最常用的 frontmatter 字段表及其配套的 `FrontmatterField` 契约类型。`src/yaml` 其余导出（行级工具与标量规则）主要在 [yaml README](../yaml/README.md) 与源码中说明。**签名与类型以源码为准，本页只写契约与行为**，不复制签名、不写 `path:line` 锚点。

> 权威顺序：类型联合以 [src/contract/types.ts](../../src/contract/types.ts) 为准；运行时字段表以 [src/yaml/frontmatter-fields.ts](../../src/yaml/frontmatter-fields.ts) 为准；原始文本手术与字节保留见 [ADR-0005](../adr/0005-text-surgery-serialization.md)；领域包边界见 [ADR-0008](../adr/0008-domain-package-layout.md)。

## FRONTMATTER_FIELDS

### 1. 一句话职责

`FRONTMATTER_FIELDS` 是 agent 文档**可编辑 frontmatter 字段**的唯一运行时表：描述每个字段的 key、值的运行时形状（标量或字符串数组）以及用户可见的固定顺序；它不是 YAML schema，不表达必填、默认值、枚举或跨字段约束。

### 2. 定义 / 入口

- **实现**：`src/yaml/frontmatter-fields.ts`（`FRONTMATTER_FIELDS`、`FrontmatterFieldSpec`、`FrontmatterFieldKind` 及派生导出）；经 yaml 域唯一公共入口 `src/yaml/index.ts` 导出。
- **配套导出**：`FRONTMATTER_FIELD_KEYS`、`SCALAR_FRONTMATTER_FIELDS`、`ARRAY_FRONTMATTER_FIELDS`、`isFrontmatterField`、`frontmatterFieldKind`。这些全部由本表派生，不维护第二份名单。
- **类型来源**：`FrontmatterField` 联合定义在 `src/contract/types.ts`；本表 import 该类型并受其约束。`src/catalog/frontmatter.ts`、`src/control/document/frontmatter-edit.ts`、`src/dsh/host/wire.ts`、`src/catalog/discovery.ts` 四个消费者从这里取字段集合与形状。

### 3. 行为契约

- 表共 9 项，顺序固定为：`name`、`description`、`color`、`emoji`、`spawn`、`reasoningEffort`、`modelOrder`、`requiredTools`、`skills`；前 6 项 kind 为 `'scalar'`，后 3 项为 `'array'`。顺序是用户可见契约，不得按字母重排。
- 每项只含 `key` 与 `kind`；没有默认值、必填标志、可空标志或枚举。空数组/空标量的“读作缺席、写为空数组即删除”等语义属于读器与编译器，不属于表本身。
- `FRONTMATTER_FIELD_KEYS` 以同序提供字段名：wire 的错误消息与文档可据此列出合法字段；`SCALAR_FRONTMATTER_FIELDS` 与 `ARRAY_FRONTMATTER_FIELDS` 是派生集合；`isFrontmatterField` 判断任意字符串是否可编辑字段；`frontmatterFieldKind` 返回形状。
- `model` 是 frontmatter 读器额外认识的 legacy 直接链键，**不在**本表内；它不进入字段表单，也不从 wire 写入。`registry.yaml` 的 `models`/`aliases` 使用独立的 registry schema，不消费本表。
- 四个消费者的分工固定：catalog 读器据此决定已知键与标量/数组形状；control 字段编译器据此走标量或数组分支并拒绝未知字段；host wire 据此维护字段白名单与错误消息顺序；discovery 据此把除 `name`/`description` 外的字段投影到 `AgentDefinition`。

### 4. 不变量与状态 / 生命周期

- 字段集合、kind 与顺序只在本表维护；派生常量与函数在模块加载时由表计算，不再手写。
- 表以 `as const` 声明并作为只读数据使用；纯数据模块，不引入 Node、Cordis、React 或第三方运行时依赖，无 I/O、无缓存、无副作用。
- 类型层唯一真相是 `FrontmatterField` 联合，运行时唯一真相是本表；两者必须同步，否则契约测试/消费者会暴露偏差。
- 该表是“可编辑字段”的边界：`spawn` 只接受两个枚举值等值语义由读器/编译器拥有；`name`/`description` 的默认投影、`model` 的 legacy 解析也不在此表。

### 5. 错误与失败语义

- 表本身不抛异常，也不做运行时输入校验；它只是静态声明。
- 派生函数 `frontmatterFieldKind` 对不在表内的字段抛错（`frontmatter field "<field>" is not in the field table`）；`isFrontmatterField` 对未知字符串返回 `false`。
- 消费者对非法字段的拒绝由各自拥有 schema 的层发出：control 编译器的字段拒绝、wire 白名单错误、读器对已知键形状问题的 `problems`；表不替代这些错误语义。

### 6. 扩展点

- 新增可编辑字段：1）在 `src/contract/types.ts` 的 `FrontmatterField` 联合加入字段名；2）在本表按用户可见顺序加入 `{ key, kind }`；3）确认派生常量/函数自动跟上，不要在任何消费者另写名单；4）核对读器、编译器、wire 白名单与 discovery 投影四处。
- 若新字段还有形状之外的值约束（枚举、必填组合、上限），加在拥有语义的读器/编译器/wire，而不是字段表。
- 不要重排现有项，也不要为 `model` 或 `registry.yaml` 的字段扩展本表；`model` 继续由 frontmatter 读器特殊处理。

### 7. 示例或测试指针

- 消费者：`src/catalog/frontmatter.ts`、`src/catalog/discovery.ts`、`src/control/document/frontmatter-edit.ts`、`src/dsh/host/wire.ts`。
- 测试：[test/frontmatter.test.ts](../../test/frontmatter.test.ts)（字段形状、未知键、空值语义）、[test/control-frontmatter-edit.test.ts](../../test/control-frontmatter-edit.test.ts)（标量/数组编译与未知字段拒绝）、[test/host-wiring.test.ts](../../test/host-wiring.test.ts)（wire 字段白名单与端到端编辑）。

### 8. 相关链接

- 概念：[编辑与写回 · frontmatter-字段表](../learn/writing.md#frontmatter-字段表)
- [yaml README](../yaml/README.md)、[control README](../control/README.md)、[contract README](../contract/README.md)
- [ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)、[ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)
- [src/contract/AGENTS.md](../../src/contract/AGENTS.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)

## FrontmatterField

### 1. 一句话职责

`FrontmatterField` 是 contract 中的类型层联合，枚举所有可编辑 frontmatter 字段名；它回答“哪些 key 属于可编辑字段”的类型问题，不携带运行时形状、顺序或值约束（这些由 `FRONTMATTER_FIELDS` 补充）。

### 2. 定义 / 入口

- **定义**：`src/contract/types.ts`；经 contract 域公共入口 `src/contract/index.ts` 导出；`src/control/index.ts` 直接从 contract type re-export，以保持 control 公开面不变（旧聚合 types 模块已删除，不留第二处投影或转发壳）。
- **运行时配套**：`FRONTMATTER_FIELDS` 与 `FRONTMATTER_FIELD_KEYS` 在 `src/yaml/frontmatter-fields.ts` 中以本联合为约束；`FrontmatterFieldSpec.key` 也使用该类型。
- **消费方**：frontmatter 读器、control 字段编译器、host wire、discovery 投影都以它为字段名类型；`src/catalog/registry-file.ts` 不消费它。

### 3. 行为契约

- 联合成员共 9 个字符串字面量：`name`、`description`、`color`、`emoji`、`spawn`、`reasoningEffort`、`modelOrder`、`requiredTools`、`skills`。成员本身不表达哪个是 scalar、哪个是 array；运行时形状由 `FRONTMATTER_FIELDS` 的 `kind` 给出。
- 它不包含 legacy `model`，也不包含 `registry.yaml` 的条目字段（如 `provider` / `available` 等）；这些由各自读器和契约类型处理。
- 类型在运行时擦除：判断字符串是否为可编辑字段需调用 `isFrontmatterField`；取形状需调用 `frontmatterFieldKind`（未知字段会抛错）。
- 字段在表单或写面中的取值类型另有 control 侧类型（如 `FrontmatterFieldValue`），本联合只约束字段名，不约束 value。

### 4. 不变量与状态 / 生命周期

- 作为 contract 类型，它是字段名的静态唯一真相；任何新增/删除字段都必须先改这里，再同步运行时表与各消费者。
- 无运行时状态、无 I/O、无缓存；只在编译期提供穷尽检查和类型收窄。
- `src/control/index.ts` 对 contract 的 type re-export 是兼容公开面的投影，不是第二份定义；不要在 control 各领域类型模块各自新增成员。
- 运行时表通过类型约束保证 `key` 只能取本联合成员，但不会在编译期证明联合中的每个成员都已出现在表里；这一点由消费者测试和代码审查保证。

### 5. 错误与失败语义

- 类型本身不抛异常、不产生运行时错误。
- 运行时字符串不在联合/表中时，`isFrontmatterField` 返回 `false`；把它传给 `frontmatterFieldKind` 会在运行时抛错。
- 编译期若字段表使用了联合外字符串，会被 `FrontmatterFieldSpec` 约束拒绝；若联合新增成员但遗漏字段表，类型系统不单独报错，需靠测试与消费者核对发现。

### 6. 扩展点

- 新增字段以本联合为第一步，随后按 `FRONTMATTER_FIELDS` 的检查清单同步运行时表、读器/编译器/wire/discovery；若要暴露到 control 公开面，`src/control/index.ts` 对 contract 的 type re-export 会自动覆盖新成员。
- 不要在 yaml、control、wire 各自复制字符串联合；所有字段名类型都从 contract 引入。
- 值类型约束和字段可编辑性的业务规则不放在本联合中，分别留在 control 类型、编译器与 wire。

### 7. 示例或测试指针

- 类型使用：`src/yaml/frontmatter-fields.ts`、`src/control/document/frontmatter-edit.ts`、`src/dsh/host/wire.ts`、`src/catalog/frontmatter.ts`。
- 测试：[test/frontmatter.test.ts](../../test/frontmatter.test.ts)（已知字段与坏形状）、[test/control-frontmatter-edit.test.ts](../../test/control-frontmatter-edit.test.ts)（字段编译与未知字段）、[test/host-wiring.test.ts](../../test/host-wiring.test.ts)（wire 字段白名单）。

### 8. 相关链接

- 概念：[编辑与写回 · frontmatter-字段表](../learn/writing.md#frontmatter-字段表)
- [contract README](../contract/README.md)、[yaml README](../yaml/README.md)、[control README](../control/README.md)
- [ADR-0008 领域包布局](../adr/0008-domain-package-layout.md)、[ADR-0005 文本手术与序列化](../adr/0005-text-surgery-serialization.md)
- [src/contract/AGENTS.md](../../src/contract/AGENTS.md)、[src/control/AGENTS.md](../../src/control/AGENTS.md)
- [GLOSSARY](../../GLOSSARY.md)、[docs/README.md](../README.md)
