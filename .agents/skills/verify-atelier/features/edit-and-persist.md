# Edit and persist an agent definition

用户可以在面板编辑 agent 文档的正文块或 frontmatter 字段：先看到不会落盘的计划预览，再提交写入；合法修改落盘并让缓存失效，非法修改被拒绝且磁盘字节不变。

## Sub-features

- 合法编辑：`setBlockText` 替换 `frontmatter` / `prose` 块原始文本，`setFrontmatterField` 修改或移除受支持字段（`name`、`description`、`color`、`emoji`、`spawn`、`reasoningEffort`、`modelOrder`、`requiredTools`、`skills`）。
- 计划预览与提交结果一致：`POST /plan` 返回逐文件计划但绝不写盘；`POST /commit` 按同一计划落盘并返回逐文件报告。
- 非法编辑被拒绝：规划阶段的拒绝作为数据（`plan.rejections`）返回，提交任一计划被拒时 HTTP 400 且不写任何文件；磁盘哈希保持不变。
- 写后失效：成功 `commit` 推进读面修订（`scanId` / `ETag` 变化），随后 `GET /state` 与磁盘读回都反映新内容；失败写不推进修订。

## How to get to it (user POV)

- 读文档入口 `POST /agent-atelier/compose`，body `{"agentName":"<name>","cwd":"<workspace>"}` → `{cwd, document}`（`document.blocks` 含 `frontmatter` / `prose` 原始块）。
- 预览入口 `POST /agent-atelier/plan`，body `{"cwd":"<workspace>","edits":[<edit>...]}` → HTTP 200 `{cwd, plan:{entries, rejections}}`。
- 提交入口 `POST /agent-atelier/commit`，同一 body → HTTP 200 `{cwd, report:{results:[{ok:true,file}]}}`；若计划拒绝任一编辑则 HTTP 400 `{cwd, error:{code:"edit-rejected", message}, rejections:[...]}`。
- 文件入口：直接读 `$WORKSPACE/.dsh/agents/<name>/<name>.agent.md` 与 `GET /agent-atelier/state` 的快照作为落盘后的只读核对。面板编辑器消费同一组 compose / plan / commit 路由；第一期只驱动控制面路径。

## Driving it with verify-host

Preconditions: 已完成 [README.md](README.md) 基线前置条件，并额外创建 `edit-probe` 文档：

```bash not-code
mkdir -p "$WORKSPACE/.dsh/agents/edit-probe"
cat > "$WORKSPACE/.dsh/agents/edit-probe/edit-probe.agent.md" <<'EOF'
---
name: edit-probe
description: seed description
modelOrder: [chat]
---
Seed body line.
EOF
sha256sum "$WORKSPACE/.dsh/agents/edit-probe/edit-probe.agent.md" | awk '{print $1}' > "$EVIDENCE/edit-probe.before.sha256"
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d '{}' "$BASE_URL/agent-atelier/invalidate" > "$EVIDENCE/edit-invalidate.json"
curl -sS -D "$EVIDENCE/edit-state-before.headers" -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE" -o "$EVIDENCE/edit-state-before.json"
```

记下 `edit-state-before.headers` 中的 `etag` 与 `edit-state-before.json` 中的 `scanId`。

1. 预览合法编辑（不落盘）：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"cwd":"'"$WORKSPACE"'","edits":[{"kind":"setFrontmatterField","agentName":"edit-probe","field":"description","value":"changed by verify-atelier"}]}' \
  "$BASE_URL/agent-atelier/plan" | tee "$EVIDENCE/edit-plan.json"
test "$(sha256sum "$WORKSPACE/.dsh/agents/edit-probe/edit-probe.agent.md" | awk '{print $1}')" = "$(cat "$EVIDENCE/edit-probe.before.sha256")"
```

预期：HTTP 200；`cwd` 等于 `$WORKSPACE`；`plan.rejections` 为空数组；`plan.entries` 长度 1，元素含 `file`（以 `/edit-probe.agent.md` 结尾）、`content`（包含 `description: changed by verify-atelier` 与 `Seed body line.`）、`blockIds`（含 `frontmatter`）、`baseText`；上面的 `test` 退出码 0（预览未改磁盘）。

2. 提交同一编辑并核对落盘与失效：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"cwd":"'"$WORKSPACE"'","edits":[{"kind":"setFrontmatterField","agentName":"edit-probe","field":"description","value":"changed by verify-atelier"}]}' \
  "$BASE_URL/agent-atelier/commit" | tee "$EVIDENCE/edit-commit.json"
curl -sS -D "$EVIDENCE/edit-state-after.headers" -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE" | tee "$EVIDENCE/edit-state-after.json"
sha256sum "$WORKSPACE/.dsh/agents/edit-probe/edit-probe.agent.md" > "$EVIDENCE/edit-probe.after.sha256"
```

预期：

- `commit` HTTP 200，`report.results` 含 `{ok:true, file:"<...>/edit-probe.agent.md"}`，没有 `ok:false` 行。
- 磁盘文件包含 `description: changed by verify-atelier`、`Seed body line.` 仍在，`edit-probe.after.sha256` 与 before 哈希不同。
- `GET /state` 的 `snapshot.agents` 中 `edit-probe.description` 等于 `"changed by verify-atelier"`；`scanId` 或 `etag` 与 before 不同（成功写推进失效令牌）。

3. 构造非法编辑并验证拒绝且不写盘：

```bash not-code
EDIT='{"cwd":"'"$WORKSPACE"'","edits":[{"kind":"setBlockText","agentName":"edit-probe","blockId":"frontmatter","text":"name: [unterminated"}]}'
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d "$EDIT" "$BASE_URL/agent-atelier/plan" | tee "$EVIDENCE/edit-invalid-plan.json"
curl -sS -o "$EVIDENCE/edit-invalid-commit.json" -w '%{http_code}' -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d "$EDIT" "$BASE_URL/agent-atelier/commit" | tee "$EVIDENCE/edit-invalid-commit.status"
curl -sS -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE" -o "$EVIDENCE/edit-state-rejected.json"
```

预期：

- `plan` HTTP 200，`plan.entries` 为空（或该编辑无写入条目），`plan.rejections` 非空，每项含 `editIndex`、`code`、`message`（如 `unparseable-frontmatter`）。
- `commit` 返回状态码 400，响应体含 `error.code: "edit-rejected"` 与 `rejections`；磁盘文件哈希仍等于 `edit-probe.after.sha256`；`state` 的 `scanId` / `etag` 与非法提交前一致。

4. 还原种子：把 `edit-probe.agent.md` 重写为种子内容（或删除该目录），执行一次 `invalidate` 并复查 `doctor`。

## Gotchas

- `plan` 成功不保证 `commit` 成功：`commit` 会基于计划里的 `baseText` 检查磁盘，预览与提交之间文件被改动会得到 `report.results` 中 `ok:false` / `code:"conflict"`，而不是静默覆盖。
- 拒绝有两种形态：编辑内容不合法但信封合法时，`plan` 是 HTTP 200 + `plan.rejections` 数据，`commit` 是 HTTP 400 `edit-rejected` + `rejections`；未知字段名、缺 `x-dsh-agent-atelier` 或 JSON 不合法等协议错误则是 HTTP 400 `invalid-request`，不会生成 `plan.rejections`。先读响应体字段再判因。
- `setFrontmatterField` 的 `field` 只能取 `name / description / color / emoji / spawn / reasoningEffort / modelOrder / requiredTools / skills`；传入此表外字段是协议 400。`value: null` 表示移除该字段；数组型字段必须传字符串数组。
- 所有 POST 请求都必须带 `content-type: application/json` 与 `x-dsh-agent-atelier: 1` 且 body 非空；缺任一头是 403 / 415。
- 改完不重新读状态/磁盘会误判失败或假通过；必须同时核对「commit 响应 + 磁盘字节 + 写后 state（scanId/ETag）」三样。
- 多编辑同一文件的顺序与拒绝语义由规划器决定；不要假设部分成功会落盘——任一编辑被拒，`commit` 不写任何文件。
