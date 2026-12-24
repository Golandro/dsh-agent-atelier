# verify-atelier feature map

本目录是 `verify-atelier` 的驱动配方索引：每个 feature 文件描述一组用户可见行为、已打通的公开入口、在隔离真实宿主上的验证步骤与已知坑。按 [SKILL.md](../SKILL.md) 的 Launch → Doctor → Drive → Evidence → Cleanup 执行。

## 基线前置条件

每轮验证从下列基线开始；除非某个 recipe 显式声明不同的前置条件，否则先准备它们并执行 `POST /agent-atelier/invalidate`，再开始驱动。

1. 已按 `SKILL.md` 的 Launch 启动隔离实例并读取变量：`$STATE`、`$EVIDENCE`、`$BASE_URL`、`$COOKIE`、`$WORKSPACE`、`$DSH_HOME_ISOLATED`。实例元数据在 `$STATE`，工作区是临时目录，用户层 `DSH_HOME` 是另一个临时目录；绝不使用真实 `$HOME/.dsh` 或 `$HOME/.agents`。
2. 工作区种子 `$WORKSPACE/.dsh/agents/registry.yaml`（模型条目与别名池；工作区层压过用户层同名条目）：

```yaml not-code
models:
  probe-chat:
    provider: local
    model: probe-chat-model
    available: true
  probe-off:
    provider: local
    model: probe-off-model
    available: false
aliases:
  chat: [probe-chat]
  off: [probe-off]
  pool: [probe-off, probe-chat]
```

3. 工作区种子 agent `$WORKSPACE/.dsh/agents/probe/probe.agent.md`（合法形状 `<root>/<name>/<name>.agent.md`，目录名即 agent 名）：

```bash not-code
mkdir -p "$WORKSPACE/.dsh/agents/probe" "$DSH_HOME_ISOLATED/agents"
cat > "$WORKSPACE/.dsh/agents/probe/probe.agent.md" <<'EOF'
---
name: probe
description: Isolated verify-atelier baseline probe.
modelOrder: [chat]
---
Baseline probe body.
EOF
```

4. 写入基线后执行 `curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d '{}' "$BASE_URL/agent-atelier/invalidate"`（POST 必须带 JSON 标记头与 body），并跑 `node scripts/verify-host.mjs doctor --state "$STATE"` 确认通过。
5. 各 feature 自己创建额外 agent / registry 条目；每个 recipe 结束时还原种子（删除额外目录或重写 `registry.yaml`，再 `invalidate`），并把响应与核对记录保存到 `$EVIDENCE`。

## 驱动约定

- 每个 recipe 从基线状态或声明的前置条件出发；不要依赖上一轮未清理的文件、未失效的缓存或另一个实例的进程。
- 所有 HTTP 请求写出完整 URL / 方法 / 参数模板；GET 读路由带 `cookie` 头即可，POST 一律带 `cookie`、`content-type: application/json` 与 `x-dsh-agent-atelier: 1` 三个头。
- 修改类操作（`plan` / `commit` / `registry` / 直接写文件 + `invalidate`）后按 recipe 再读回磁盘与读面（`GET /state` 或 `registry-view`），核对 `scanId` / `ETag` 与文件内容。
- 直接写文件后未 `invalidate` 读到的是旧缓存，不能当作新行为；HTTP `commit` / `registry` 成功会自行推进失效令牌。
- 只驱动本轮 `verify-host up` 启动、且元数据 `$STATE` 记录的实例；不驱动维护者已有宿主或其他人的实例。
- 同一实例串行驱动；每个 recipe 的验证顺序不要与别的 recipe 并发交错，避免共享工作区状态互相污染。

## 证明与跳过报告

- 每条结论必须给出「动作 + 结果」：请求命令、HTTP 状态与响应关键字段、随后读回的状态/磁盘内容；只读到 200 或只看响应不算证明。
- 副作用二次只读核对：磁盘文件哈希/内容、`GET /state` 的 `scanId`、`ETag`、`snapshot` 字段至少核对一项，并确认无意外文件改动。
- 记录 feature ID 与使用的入口（路由名 + 参数）。同一用户行为若从多个入口可达，分别标注；未驱动的 UI 入口不算已验证。
- 不可达路径必须写明已尝试的命令、预期与未满足的前置条件，并标记 `verified-unreachable`；不能把「从别的入口测通了」报成「这个入口已验证」。
- 证据文件写入 `$EVIDENCE`（原始响应、`doctor` 结果、日志、工作区快照）；`cleanup` 保留该目录，不得删除。

## Features

- [discover-and-inspect.md](discover-and-inspect.md)：多根 discovery、覆盖优先级、列表与投影查询、空目录空态。
- [edit-and-persist.md](edit-and-persist.md)：预览与提交编辑、落盘核对、非法编辑拒绝与写后失效。
- [model-chain-and-alias.md](model-chain-and-alias.md)：registry.yaml 模型/别名解析、层覆盖、停用跳过与耗尽态。
- [prompt-preview-and-assembly.md](prompt-preview-and-assembly.md)：compose 文档与 prompt-preview 组装/降级契约。

## 入口契约

每个 feature 文件以 H1 标题与一段用户可见行为描述开头，随后严格按顺序使用四个 H2：`Sub-features`、`How to get to it (user POV)`、`Driving it with verify-host`、`Gotchas`。`How to get to it` 只列第一期已打通的 HTTP 控制面与文件入口；侧边栏 UI 入口在浏览器 harness 打通前不写入该节。
