# Discover and inspect agents

用户把 agent 文档放进工作区或用户层后，可以在智能体列表与来源层视图中看到它们：每个名字只显示优先级最高的赢家定义，能看到来源层、路径、模型与诊断，空工作区则显示正常的空态（仅剩余内置/用户层内容）。

## Sub-features

- 多根发现：项目根目录下的 `.dsh/agents` 与 `.agents/agents`，用户层 `$DSH_HOME/agents` 与 `$DSH_AGENTS_HOME/agents`，以及包自带 bundled 根。
- 同名定义覆盖优先级：`contract` 的 rank 表为 `project-dsh 100 < project-agents 200 < user-dsh 400 < user-agents 500 < bundled 600`，低 rank 胜出；赢家进 `snapshot.agents`，输家不进列表。
- 列表与投影查询：`GET /agent-atelier/state` 给出 agents / models / aliases / 诊断 / scope；`GET /agent-atelier/registry-view` 给出指定 `space` 与 `kind` 的关系投影行、计数与可用性。
- 空工作区：临时目录里没有任何 agent 文档时，state 仍返回 200 与空的项目层列表（bundled 内置定义若存在则照常显示）。

## How to get to it (user POV)

- 文件入口：在临时工作区写 `<workspace>/.dsh/agents/<name>/<name>.agent.md`（或 `.agents/agents/...`），再 `POST /agent-atelier/invalidate`；用户层写 `$DSH_HOME_ISOLATED/agents/<name>/<name>.agent.md`。
- 读入口 `GET /agent-atelier/state?cwd=<workspace>`：返回 `{cwd, scanId, snapshot}`，`snapshot.agents` 是当前可见 agent 列表，`snapshot.scope` 说明实际扫描范围，`snapshot.agentDiagnostics` 是发现诊断。
- 读入口 `GET /agent-atelier/registry-view?space=project&kind=model&cwd=<workspace>`：面板「模型关联」页底层消费的关系投影；`space` 可为 `merged` / `project` / `user`，`kind` 可为 `alias` / `model`。
- 面板侧栏「智能体工坊」的列表页与模型关联页消费同一批投影；第一期只有上述 HTTP/文件入口被本技能驱动，UI 点击入口尚未纳入。

## Driving it with verify-host

Preconditions: 已完成 [README.md](README.md) 的基线前置条件（隔离实例、`$STATE` / `$BASE_URL` / `$COOKIE` / `$WORKSPACE`，基线 `registry.yaml` 与 `probe` agent）。

1. 放入同名冲突与第二个 agent，覆盖项目层两根：

```bash not-code
mkdir -p "$WORKSPACE/.dsh/agents/alpha" "$WORKSPACE/.agents/agents/alpha" "$WORKSPACE/.dsh/agents/beta"
cat > "$WORKSPACE/.dsh/agents/alpha/alpha.agent.md" <<'EOF'
---
name: alpha
description: project-dsh winner
modelOrder: [chat]
---
Project alpha body.
EOF
cat > "$WORKSPACE/.agents/agents/alpha/alpha.agent.md" <<'EOF'
---
name: alpha
description: project-agents loser
modelOrder: [chat]
---
Loser body.
EOF
cat > "$WORKSPACE/.dsh/agents/beta/beta.agent.md" <<'EOF'
---
name: beta
description: beta description
modelOrder: [chat]
---
Beta body.
EOF
```

2. 触发失效并读取 state，把原始响应留在证据目录：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d '{}' "$BASE_URL/agent-atelier/invalidate" | tee "$EVIDENCE/discover-invalidate.json"
curl -sS -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE" | tee "$EVIDENCE/discover-state.json"
```

预期可观察结果：

- HTTP 200；`cwd` 等于 `$WORKSPACE`；`snapshot.scope.cwd` 等于 `$WORKSPACE`；`scanId` 为数字。
- `snapshot.agents` 中 `agentName: "alpha"` 只出现一次，`source` 为 `"project-dsh"`，`path` 以 `.dsh/agents/alpha/alpha.agent.md` 结尾，`description` 为 `"project-dsh winner"`；`source` 为 `"project-agents"` 的输家不出现。
- `beta` 与基线 `probe` 均出现在 `snapshot.agents`；没有 `unexpected-id` / `misplaced-file` 诊断指向这些测试文件。

3. 验证关系投影读入口（同一代数据）：

```bash not-code
curl -sS -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/registry-view?space=project&kind=model&cwd=$WORKSPACE" | tee "$EVIDENCE/discover-registry-view.json"
```

预期：HTTP 200；响应含 `space:"project"`、`kind:"model"`、`query`（回显 `text:""`、`onlyIssues:false`、`sort:"name"`、`direction:"asc"`）、`rows`（含 `probe-chat` / `probe-off` 模型行）、`counts`、`availability`、`healthObservation`；每行带 `name`、`kind`、`source`、`layer` 等稳定键，不按数组下标猜行。

4. 验证空态：

```bash not-code
EMPTY="$(mktemp -d -t atelier-verify-empty-XXXXXX)"
curl -sS -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$EMPTY" | tee "$EVIDENCE/discover-empty-state.json"
rmdir "$EMPTY"
```

预期：HTTP 200；`cwd` 等于 `$EMPTY`；`snapshot.agents` 中没有 `source` 为 `project-dsh` / `project-agents` / `user-dsh` / `user-agents` 的条目（可保留 `bundled` 内置定义）；不是 404 或 500。

5. 还原种子并保留证据：删除 `alpha` / `beta` 目录，执行一次 `invalidate`，再跑 `node scripts/verify-host.mjs doctor --state "$STATE"` 确认通过。

## Gotchas

- `cwd` 是扫描起点而不是身份：传子目录时项目根会沿 `.git` 向上走查，找不到 `.git` 则回退到传入目录本身；不传或传坏 `cwd` 会退化成用户全局（响应 `cwd: null`）。每次读响应都要核对 `cwd` 与 `snapshot.scope.cwd` / `projectRoot`。
- 直接写文件后不调用 `POST /agent-atelier/invalidate`，读到的是旧缓存快照；别把旧 `scanId` 下的列表当作「文件没生效」。
- 优先级由 `AGENT_SOURCE_RANK` 的数值决定（低值胜），不要按目录深度或路径长度想当然；用 `source` 与 `path` 验证赢家。
- `.dsh/agents` 与 `.agents/agents` 都属于项目层但 rank 不同；同名时 `.dsh/agents` 胜出。`.dsh/agents/registry.yaml` 是 registry 文件，不是 agent 文档，不会被当成平铺 agent。
- 平铺的 `alpha.agent.md` 或缺少 frontmatter/目录名不一致会产出发现诊断，不一定进列表；检查 `snapshot.agentDiagnostics` 与 `findings` 而不是只看列表为空。
- 空工作区里若显示了 bundled 的 `default` 等内置定义，属于正常基线，不是隔离失败；判断空态看有没有项目层/用户层条目。
