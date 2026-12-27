# Quick start：在 Cordis profile 里按行组合

状态：**现行指南（2026-12-17）**。

## 你会得到

一个自己的 Cordis profile（或 Cordis 应用）按五行组合出 Agent Atelier：领域服务全部挂载，控制路由由裸包名行注册。

## 假设

- 已有能加载 `dsh-agent-atelier` 的 Cordis / DSH 环境，且本包已构建（`pnpm run build`）。
- 不经过 `plugin_manager install_bundle`，而是自己维护 profile 的 Cordis 配置。
- 不需要先读 Learn；需要概念解释时再看 [宿主插件行](../../learn/host-and-panel.md#宿主插件行)。

## 步骤

1. 确认 `lib/` 已生成：

   ```bash not-code
   pnpm run build
   ```

2. 在 profile 的 Cordis 补丁配置里插入下面五行，与包内 `cordis.patch.yml` 一致：

   ```yaml not-code
   - insert:
       - id: agent-atelier-core
         name: 'dsh-agent-atelier/core'
         config: {}
       - id: agent-atelier-provider-fs
         name: 'dsh-agent-atelier/providers/fs'
         inject: ['agentProviders']
         config: {}
       - id: agent-atelier-assembly
         name: 'dsh-agent-atelier/assembly'
         config: {}
       - id: agent-atelier-summon
         name: 'dsh-agent-atelier/summon'
         config:
           keepNativeSubagentTools: false
       - id: agent-atelier-ui
         name: 'dsh-agent-atelier'
         inject: ['webServer', 'agentControl']
         config:
           role: ui-host
   ```

3. 五行必须同时处于 active；HMR 把 bundle 的所有行当作 required，任一行 pending 即激活失败。不要同时挂两个提供同一个服务 key 的组装行（兼容模式与替换模式二选一）。

4. 启动后打开侧栏「智能体工坊」；如果之前在运行，刷新目录或重启会话让服务重新挂载。

## 各行做什么

- `dsh-agent-atelier/core`：提供 `agentProviders`（plain object）与 `agentRegistry`、`aliasRegistry`、`agentControl`。
- `dsh-agent-atelier/providers/fs`：注入 `agentProviders`，注册四个文件根与 bundled 的 Agent 来源提供者。
- `dsh-agent-atelier/assembly`：提供兼容模式的组装服务（`agentAssembly`）；替换模式经补丁停用本行并插入替换行。
- `dsh-agent-atelier/summon`：注册 `summon_agent` 并替换原生子代理入口；`keepNativeSubagentTools: false` 是默认替换行为，设为 `true` 是保留原生 `subagent` / `subagent_fork` 的兼容回退。
- `dsh-agent-atelier`（裸包名）＋ `role: 'ui-host'`：只注册 `/agent-atelier/*` 控制路由。裸包名行必须保留为裸包名，因为客户端模块扫描只把裸包名或路径型 entry 当作 client row，子路径行不算。

## 完整结果

- 五个服务 key 可用：`agentProviders`、`agentRegistry`、`aliasRegistry`、`agentControl`、`agentAssembly`。
- 控制路由（三读面 `/state` / `/registry-view` / `/prompt-lineage`、读资源 `/agents` / `/models` / `/aliases`、派生资源 `/agents/<p>/<o>/<n>/chunks`（裸数组）/ `/models/<name>/chunks`（裸数组）/ `chain-report` / `prompt-previews`（`document` 已删除）、缓存失效 `DELETE /cache?cwd=…`、投影 `/findings` / `/assemblies` / `/registry-layers` 与旧兼容 alias `compose` / `chain` / `plan` / `commit` / `registry` / `invalidate` / `prompt-preview`；完整清单见 [`CONTROL_ROUTE_PATHS`](../../reference/dsh.md#controlroutepaths)）由 ui-host 行挂载，其中 `/agents`、`/models` 为 prefix 路由。
- 侧栏「智能体工坊」面板可见；随包 Agent「默认」出现在智能体列表。

## 兼容入口：单行裸包名

外部单行消费者只写裸包名 `dsh-agent-atelier`、不写 `config`（或写 `{}`）时，包根进入 all-in-one 兼容入口：挂 core ＋ assembly ＋ summon ＋ providers，**不**挂控制路由。

```yaml not-code
- insert:
    - id: agent-atelier
      name: 'dsh-agent-atelier'
```

本仓自己的 `cordis.patch.yml` 不依赖这一兼容入口；它面向外部单行消费者。`role` 只接受 `'ui-host'`，其它值不是模式。

## 接下来

- 用安装器自动完成同样的挂载：[DSH bundle 快速开始](dsh-bundle.md)
- 在代码里调用公开入口：[库 API 快速开始](library-api.md)
- 概念背景：[宿主接线与面板](../../learn/host-and-panel.md)
