# 新增一个 Agent

状态：**现行指南（2026-12-17）**。

## 你会得到

一个项目级的 Agent 文档出现在「智能体工坊」面板的智能体列表里，可以被选中与召唤；它的显示名、人设、模型顺序、工具需求、预置技能与可选的外观 / 推理设置都来自你写的 frontmatter 与正文。

## 假设

- 已经按 [DSH bundle 快速开始](quick-starts/dsh-bundle.md) 或 [Cordis 插件行快速开始](quick-starts/cordis-rows.md) 装好 Agent Atelier，面板可用。
- 你知道 [Agent 文档](../learn/README.md#agent-文档) 与 [发现根](../learn/README.md#发现根) 指的是什么；概念细节都在 Learn。
- 示例里的模型别名 `fast` 已在 `registry.yaml` 里声明；还没有的话先做 [新增模型条目与别名](add-model-alias.md)。

## 步骤

1. 选一个发现根。项目级用 `<项目根>/.dsh/agents/`（或 `.agents/agents/`），用户级用 `$DSH_HOME/agents/`（或 `$DSH_AGENTS_HOME/agents/`）。同名 Agent 由 [Rank](../learn/README.md#rank) 决胜：项目级压过用户级，随包最后。

2. 建目录，目录名就是 agent-name（kebab-case，跨层去重键）：

   ```bash not-code
   mkdir -p .dsh/agents/code-reviewer
   ```

3. 创建标准文档 `<发现根>/<agent-name>/<agent-name>.agent.md`，例如 `.dsh/agents/code-reviewer/code-reviewer.agent.md`：

   ```markdown not-code
   ---
   name: 代码审查者
   description: 只读审查改动并列出风险
   color: "#4f46e5"
   emoji: "🔍"
   modelOrder: [fast]
   requiredTools: [read, grep]
   skills: [code-review-checklist]
   spawn: fork
   reasoningEffort: high
   ---
   你是严格的代码审查者：先读改动及其上下文，再按严重程度列出风险与缺失的测试，不直接修改文件。
   ```

   要点：

   - 目录名是身份，`name` 只是显示名；`default` 是保留字，不要用作目录名。
   - frontmatter 只支持[字段表](../reference/yaml.md#frontmatterfields)里的可编辑字段：`name`、`description`、`color`、`emoji`、`spawn`、`reasoningEffort`、`modelOrder`、`requiredTools`、`skills`。`spawn` 只接受 `spawn` 或 `fork`；空数组读作缺席。
   - `modelOrder` 写别名，不写 `provider/model`；legacy 的 `model:` 键由读器识别，但不在可编辑字段表里，也不从面板写入。
   - 正文就是人设，原样生效。

4. 刷新面板：点「刷新目录」。没有文件 watcher，外部新增文件后必须刷新（invalidate → 重新扫描）才会出现。

5. 在「智能体」页签确认新 Agent 可见；如果 frontmatter 有无法读取的形状问题，该 Agent 会被跳过并显示一条[诊断](../learn/README.md#诊断)，修好后再刷新。

## 完整结果

磁盘上新增的文件：

```text not-code
.dsh/agents/code-reviewer/code-reviewer.agent.md
```

完整内容已在上面的步骤 3。刷新后，面板的智能体列表出现「代码审查者」；召唤它时按 `modelOrder: [fast]` 解析模型链，带 `requiredTools` 与 `skills` 指定的能力，并以正文作为人设。

## 下一步

- 调整它用的模型与别名：[新增模型条目与别名](add-model-alias.md)
- 理解模型链与健康度：[模型与别名](../learn/models.md)
- 字段与解析行为的权威说明：[FRONTMATTER_FIELDS](../reference/yaml.md#frontmatterfields)、[`parseAgentDocument`](../reference/catalog.md#parseagentdocument)
