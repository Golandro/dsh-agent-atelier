# 编辑与写回：字节不被顺手改写

状态：**现行学习文档（2026-12-17）**。

在面板里改一个 Agent 的描述，或者改一条模型条目，用户期待的是只有目标行变化，其余注释、未知键、键序与换行风格原样保留。Agent Atelier 的写面因此不做「解析成对象再序列化」，而是在原始文本上做行级手术，并把计划与提交分开。

## 问题：一次字段编辑不该重写整份文件

把 YAML 读成对象再 `dump` 回去，注释会消失、键会重排、引号风格会变化，未知键也可能被丢掉。多个人或工具同时编辑时，还要避免覆盖别人刚写的内容。需要一套可验证、可拒绝、失败也是数据的写入流程。

## 在原始文本上手术

### 行级手术

只替换、插入或删除目标行及其缩进块、其余字节原样保留的文本编辑方式；读面与写面共用同一套引号、注释与 flow 规则，由 `src/yaml/` 唯一实现（[ADR-0005](../adr/0005-text-surgery-serialization.md)）。

### 原文往返

raw frontmatter 原文与拼接结果的逐字节往返保证，保留注释、未知键、键序与 CRLF；`frontmatterText` 是唯一真相源，写回不是「先解析成对象再输出」。读器入口见 [`parseAgentDocument`](../reference/catalog.md#parseagentdocument)，它把文档拆成 frontmatter 视图、未知键原文与正文，问题以数据返回而不抛异常。

### frontmatter 字段表

可编辑 frontmatter 字段及其标量 / 数组成员形状的唯一运行时表（[`FRONTMATTER_FIELDS`](../reference/yaml.md#frontmatterfields)）；读器、编译器、wire 白名单与 discovery 投影四个消费者共用，不另写字段名单。类型层真相是 [`FrontmatterField`](../reference/yaml.md#frontmatterfield)，legacy `model:` 链是读器独有键，不在可编辑字段表里。

## 组合与提交

### 组合文档

控制核心 `compose` 的输出：一份 Agent 文档的域视图——身份字段 ＋ `frontmatterText` / `bodyText` 原始字节 ＋ 块序列 ＋ framing ＋ `baseText`。它是域形状，没有编辑器字符偏移；写回以 `baseText` 为底，提交靠它拒绝覆盖外部改动（[`ComposedAgentDocument`](../reference/control.md#composedagentdocument)）。

### 块

组合文档里一段连续原文（`id` / `kind` / `file` / `text`）。v1 只有两种：`frontmatter` 与 `prose`；`id` 是稳定派生键，行号与数组下标不是身份。块不是切片（v1 不切正文）。

### 写入计划

编辑规划的输出：逐文件的内容、块身份与基线原文，加上数据化拒绝（带编辑下标，永不 throw）。提交逐条目原子落盘（临时文件 ＋ rename，权限 `0600`）、写后重读验证、覆盖冲突拒绝；所有失败都是写入报告里的行，不是异常。形状见 [`WritePlan`](../reference/control.md#writeplan)、[`WriteReport`](../reference/control.md#writereport)、[`DocumentEdit`](../reference/control.md#documentedit) 与 [`RegistryEdit`](../reference/control.md#registryedit)。

<details>
<summary>权限与平台边界</summary>

`0600` 私密保证只由 POSIX 适配器按位模式落实；Windows 不承诺 POSIX 位模式。提交顺序仍是「建目录 → 独占新建临时文件 → rename 覆盖 → 读回校验」，失败时清理临时文件。端口契约见 [`ControlFileSystem`](../reference/catalog.md#controlfilesystem)。

</details>

## 从面板到磁盘

写面算法在 control，路由在 dsh/host，浏览器草稿与写后回读的编排见 [草稿写管线](host-and-panel.md#草稿写管线)。手工操作示例见 [新增 Agent](../guides/add-an-agent.md) 与 [新增模型条目与别名](../guides/add-model-alias.md)。

## 去哪里看细节

- 域文档：[yaml README](../yaml/README.md)、[catalog README](../catalog/README.md)、[control README](../control/README.md)
- Reference：[`parseAgentDocument`](../reference/catalog.md#parseagentdocument)、[`FRONTMATTER_FIELDS`](../reference/yaml.md#frontmatterfields)、[`ComposedAgentDocument`](../reference/control.md#composedagentdocument)、[`WritePlan`](../reference/control.md#writeplan)
- 裁决：[ADR-0005](../adr/0005-text-surgery-serialization.md)
