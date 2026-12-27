# 新增模型条目与别名

状态：**现行指南（2026-12-17）**。

## 你会得到

在 `registry.yaml` 里新增一条真实模型条目和一个别名；面板「模型关联」页签能看到它们，Agent 的 `modelOrder` 可以引用这个别名。

## 假设

- 已装好 Agent Atelier（[DSH bundle 快速开始](quick-starts/dsh-bundle.md) 或 [Cordis 插件行快速开始](quick-starts/cordis-rows.md)）。
- 你知道 [模型条目](../learn/models.md#模型条目)、[别名](../learn/models.md#别名) 与 [层](../learn/models.md#层) 的区别；概念解释在 Learn。
- 你选定了要写的工作区层或用户层文件。

## 步骤

1. 选层与文件：
   - 工作区层：`<项目根>/.dsh/agents/registry.yaml`，压过全局层；
   - 用户层：`$DSH_HOME/agents/registry.yaml`。

   同名条目以工作区层为准；一层读坏即整层弃用并记诊断，不会半合并。

2. 编辑该文件，在顶层只写 `models:` 与 `aliases:` 两个键。例如在用户层新增两个模型条目和两个别名：

   ```yaml not-code
   models:
     ds-chat:
       provider: deepseek
       model: deepseek-chat
       sysPrompt: "你是 DeepSeek-V3，偏对话与工具调用。"
       available: true
     ds-reasoner:
       provider: deepseek
       model: deepseek-reasoner
       sysPrompt: "先想，再答。"
       available: false
   aliases:
     smart: [ds-reasoner]
     fast: [ds-chat]
   ```

   规则：

   - `models:` 的条目必须有非空的 `provider` 与 `model`；可选字段只有 `sysPrompt`、`available`、`modelGroup`、`effort`。`available` 缺省为 `true`，出现时只能是字面 `true` 或 `false`。
   - `aliases:` 的值是非空、无重复目标的模型名列表（flow 或 block 写法皆可）。别名是纯指针，不带 provider / model / 提示词。
   - `dsh-default` 在 `models:` 与 `aliases:` 两处都是保留名，不要声明；它由宿主默认对自动追加。
   - 顶层未知键（例如把 `aliases:` 拼成 `alias:`）会让整层被拒，不会静默变空。

3. 刷新面板：点「刷新目录」。面板会重新读层并显示原始层数据；没有文件 watcher。

4. 在 Agent 文档里用别名：把 `modelOrder` 改成 `[fast]`（或 `smart` 在前做首选、`fast` 在后做回退）。也可以在面板的「模型关联」页签检查合并结果与跨层发现。

5. 如果通过面板编辑模型或别名，写入走单实体资源写面的 plan 预览再 apply 落盘（带 plan base；模型走 model 资源、别名走 alias 资源）；手改文件与面板编辑不要同时进行，冲突会以数据化拒绝返回。

## 完整结果

用户层文件 `$DSH_HOME/agents/registry.yaml` 的完整内容就是步骤 2 的代码块。刷新后：

- 「模型关联」页签出现模型条目 `ds-chat`、`ds-reasoner` 与别名 `smart`、`fast`；
- `ds-reasoner` 显示为不可用（`available: false`），`ds-chat` 可用；
- `modelOrder: [fast]` 的 Agent 解析到一个可用候选；`[smart, fast]` 会先跳过不可用的 `ds-reasoner`，落到 `fast`。

想看合并后的检查结果，可用 [`inspectAliasRegistry`](../reference/catalog.md#inspectaliasregistry) 对快照做纯函数检查；链解析行为见 [`resolveModelChain`](../reference/resolve.md#resolvemodelchain)。

## 下一步

- 把这个别名用到 Agent 上：[新增一个 Agent](add-an-agent.md)
- 理解可用性、失败台账与健康度：[模型与别名](../learn/models.md)
- 字段与合并规则：[`readRegistryLayer`](../reference/catalog.md#readregistrylayer)、[`DEFAULT_ALIAS_NAME`](../reference/catalog.md#defaultaliasname)
