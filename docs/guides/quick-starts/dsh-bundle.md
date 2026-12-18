# Quick start：把 Agent Atelier 作为 DSH bundle 安装

状态：**现行指南（2026-12-17）**。

## 你会得到

Agent Atelier 作为可安装 bundle 进入当前 DSH profile，侧栏出现「智能体工坊」面板；打开面板能看到「智能体」「模型关联」「系统提示词」「操作历史」四个页签。

## 假设

- 本机已有可用的 DeepSeek Harness（DSH）profile，并能在会话里使用 `plugin_manager` 工具。
- 仓库检出在本地（下面用 `<仓库绝对路径>` 代替），Node.js ≥ 24、pnpm 可用。
- 不需要先读 Learn；这是按操作顺序走完的一条路径。

## 步骤

1. 在仓库根构建发布产物。安装器加载 `lib/`，所以每次改过 `src/` 之后都要重跑这一步：

   ```bash not-code
   pnpm run build
   ```

2. 用 `plugin_manager` 安装本仓库。`target` 传仓库的**绝对路径**，不传包名：

   ```text not-code
   plugin_manager { action: "install_bundle", target: "<仓库绝对路径>" }
   ```

   不要手改 profile 的 `package.json` 或 `cordis.patch.yml`，也不要在 profile 目录里跑包管理器；安装器会按本包的 `cordis.patch.yml` 写入五行（core / provider-fs / assembly / summon / ui-host）。

3. 回到 DSH 会话，在侧栏找到「智能体工坊」。如果面板已打开，点「刷新目录」清掉缓存再读一次。

4. 可选：在面板里确认随包 Agent「默认」可见，并打开「模型关联」页签核对内置的 `dsh-default` 别名。

## 完整结果

- 构建产物落在 `lib/`（`package.json` 的 `main` 指向它）。
- profile 里由安装器写入这五行：`dsh-agent-atelier/core`、`dsh-agent-atelier/providers/fs`、`dsh-agent-atelier/assembly`、`dsh-agent-atelier/summon`，以及裸包名 `dsh-agent-atelier` 的 `role: 'ui-host'` 行。
- 侧栏出现 id 为 `agent-atelier`（order 5）的「智能体工坊」面板，控制路由 `/agent-atelier/*` 可用。

要移除时用同一工具的 `remove_bundle`：

```text not-code
plugin_manager { action: "remove_bundle", target: "dsh-agent-atelier" }
```

## 接下来

- 按行理解这五行组合了哪些服务：[Cordis 插件行快速开始](cordis-rows.md)
- 不改 bundle 安装，在代码里调用公开入口：[库 API 快速开始](library-api.md)
- 安装后新增一个 Agent：[新增 Agent](../add-an-agent.md)
