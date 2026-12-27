# 读面内容清单与读资源验证记录（#255）

状态：**实测记录（2026-12-27）**；口径来源 [#249](https://github.com/Golandro/dsh-agent-atelier/issues/249) / [#250](https://github.com/Golandro/dsh-agent-atelier/issues/250) / [#252](https://github.com/Golandro/dsh-agent-atelier/issues/252) / [#255](https://github.com/Golandro/dsh-agent-atelier/issues/255) 与 [ADR-0015](../adr/0015-blake3-prompt-digest.md) §4 / §6 / §8。机器可读原始记录见 [read-benchmark.json](read-benchmark.json)；本文汇总可复核数据，不代表跨硬件 SLA。

## 实测环境

- 时间：2026-12-27（Asia/Shanghai；JSON `date` 为 UTC `2026-12-27T01:34:14.623Z`）
- 主机：`Linux 6.18.33.2-microsoft-standard-WSL2 x86_64`，AMD Ryzen 9 7945HX with Radeon Graphics，16 CPU，内存 15,992 MiB，loadavg 4.86 / 1.90 / 0.97
- Node：`v24.24.0`；同一进程内加载真实 `createInMemoryControlCore`、完整 control / wire / ui-host 实现
- 基准入口：`node scripts/bench-read.mjs --json`（`pnpm run bench:read`，不进入 `pnpm run check`）

## 夹具与口径

- 参考夹具：50 agent × 8 KiB 正文 + 50 model × 4 KiB `sysPrompt`（每 agent `modelOrder: [model-0]`，一条别名 `default: [model-0]`）。
- 压力夹具：1,000 agent × 1 KiB 正文 + 1 model × 8 MiB `sysPrompt`（同一 `modelOrder` 使关系投影的 `reach` 含 1,000 个 agent）；`sysPrompt` 以 YAML 双引号写入，夹具首次 warm generation 分别为 29.02 ms 与 887.14 ms（记录用，不是读面预算）。
- 所有指标先 warm-up 排除，再做 5 轮交错测量，取 p50 / min / max；预算判定：`同代热读清单序列化 + BLAKE3 增量 p50 ≤ max(5 ms, 同夹具基线读路径 p50 × 10%)`。`manifestIncrementalMs` 为 `manifestTokenOf*`（字段分类 / 代位 + 规范 JSON + BLAKE3）的单独计时；`baselineReadMs` 对三读面为对应无 token 投影路径（`registryView` / `promptLineage`；state 为 scope-only 基本配置映射，记 0 并适用 5 ms 地板）；`handlerReadMs` 为 handler 完整读（含令牌）。
- `direct` 为 `dispatchControlRequest` 直接调用；`http` 为真实本地 `http.createServer` 经 `handleControlRequest` + `fetch`；`304` 使用上一轮响应带引号的强 `ETag` 作 `If-None-Match`。错误计数 **0**。

## 清单预算与同代热读

| 夹具 | 读面 | 基线读 p50 | 清单增量 p50（min–max） | handler 读 p50（min–max） | 预算 | 结果 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 参考 | `/state` | 0.000 ms | 0.019 ms（0.016–0.057） | 0.023 ms（0.020–0.106） | 5.00 ms | 通过 |
| 参考 | `/registry-view` | 0.611 ms | 2.214 ms（2.150–6.405） | 3.284 ms（2.649–4.140） | 5.00 ms | 通过 |
| 参考 | `/prompt-lineage` | 0.465 ms | 1.136 ms（0.952–1.591） | 1.669 ms（1.014–3.285） | 5.00 ms | 通过 |
| 压力 | `/state` | 0.000 ms | 0.010 ms（0.007–0.025） | 0.011 ms（0.008–0.018） | 5.00 ms | 通过 |
| 压力 | `/registry-view` | 0.260 ms | 0.115 ms（0.104–0.129） | 0.353 ms（0.345–0.394） | 5.00 ms | 通过 |
| 压力 | `/prompt-lineage` | 0.297 ms | 0.075 ms（0.060–0.107） | 0.314 ms（0.290–0.437） | 5.00 ms | 通过 |

关键观察：压力夹具的 8 MiB `sysPrompt` 没有让清单增量随正文线性增长（`/registry-view` 清单增量 p50 从参考 2.214 ms 降到压力 0.115 ms，`/prompt-lineage` 从 1.136 ms 降到 0.075 ms），因为清单只代位 entry ETag / chunk ETag，不重复序列化提示词正文；参考夹具的 50 行行级业务字段（含 reach / pool / layer 事实）构成清单主要体积。

## 真实 HTTP 层与直接分发（200 vs 304）

| 夹具 / 读面 | 直接 200 总耗时 p50（min–max） | 直接 304 总耗时 p50（min–max） | HTTP 200 TTFB / 总耗时 p50 | HTTP 304 TTFB / 总耗时 p50 | HTTP 200 body bytes | HTTP 304 body bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 参考 `/state` | 0.040 ms（0.021–0.108） | 0.038 ms（0.026–0.131） | 1.65 / 1.87 ms | 1.42 / 1.44 ms | 94 | 0 |
| 参考 `/registry-view` | 2.879 ms（2.580–3.517） | 2.857 ms（2.563–3.857） | 6.68 / 7.51 ms | 3.61 / 3.62 ms | 496,050 | 0 |
| 参考 `/prompt-lineage` | 1.061 ms（1.017–1.363） | 1.130 ms（0.997–1.922） | 3.94 / 4.62 ms | 2.25 / 2.27 ms | 445,620 | 0 |
| 压力 `/state` | 0.013 ms（0.009–0.084） | 0.011 ms（0.010–0.024） | 1.26 / 1.35 ms | 1.10 / 1.11 ms | 94 | 0 |
| 压力 `/registry-view` | 0.414 ms（0.334–0.790） | 0.378 ms（0.364–0.448） | 81.50 / 109.11 ms | 7.12 / 7.13 ms | 16,779,805 | 0 |
| 压力 `/prompt-lineage` | 0.318 ms（0.272–0.722） | 0.301 ms（0.268–0.394） | 76.47 / 105.66 ms | 6.39 / 6.40 ms | 16,778,552 | 0 |
| 压力 chunk（模型 8 MiB 块） | — | — | 10.61 / 25.67 ms | 1.77 / 1.78 ms | 8,388,608 | 0 |

直接 200 与 304 的耗时几乎相同（压力 `/registry-view` 0.414 vs 0.378 ms），证明 304 仍执行投影与清单计算，只省 body 的序列化与传输；`test/read-resources.test.ts` 的 spy 用例另外断言条件命中时 `readRegistryView` 仍被调用一次。真实 HTTP 层 304 的 TTFB / 总耗时降幅来自不序列化、不传输大 body（压力 `/registry-view` 200 响应约 16.0 MiB，304 为 0 字节），但 304 仍付出完整的清单重算与处理器开销。

## 正确性与失败关闭（`pnpm run check` 硬门）

- 清单守恒：三读面字段显式分类并在出现未分类字段时抛 `ManifestFieldClassificationError`（顶层 / 嵌套对象 / 查询回显 / 清单健康状态均有负向测试）；`observedAt` 不改变 `/registry-view` 令牌但仍保留在响应中。
- 提示词代位：同代 `sysPrompt` 被精确覆盖时清单只含 entry ETag；被高层覆盖且原文不同的低层声明仍保留原始文本；prompt-lineage 令牌随 `sysPrompt` 修改变化。
- 资源：集合确定性顺序、无正文 / `sysPrompt`、无 HTTP ETag/304；详情含 `entryETag` + `chunks`、未知身份 / 槽位 404、非法身份 / 查询 400；chunk 为 `text/plain; charset=utf-8`、强 ETag、精确 304 带 ETag + `Cache-Control: no-store`、旧 / 未知令牌 200、纯派生且无写盘副作用；REST 与 RPC 读资源 payload 镜像。
- 条件语义：`*`、多值列表、无引号与 `W/` 均不匹配并返回 200；`/invalidate` 清缓存后同内容令牌不变；写后仅内容变化的读面换令牌。
- 路由：exact + prefix 注册数量与集合、405 带 `Allow`、`/state` 为 `{cwd, scope}`、投影端点承接 findings / assemblies / registryLayers；`pnpm run check` 包含上述全部测试与 `tsc --noEmit`。

## 未验证边界

- 其他平台 / Node 版本的读面基准；本次仅记录 Linux x64 / Node 24.24.0（与 #254 摘要验证同机）。
- 浏览器真实网络栈与代理缓存行为；本次真实 HTTP 测量是本地 loopback 的 `handleControlRequest` + `fetch`。
- 多进程 / 并发写下的内容令牌竞争；令牌按单请求投影计算，不在本基准范围。

## 复现命令

- `pnpm run check`（硬门：静态守卫、`tsc --noEmit`、vitest）
- `pnpm run bench:read`（或 `node scripts/bench-read.mjs --json`；预算未达标或错误计数非零时退出非零）
- 原始样本与完整环境字段见 [read-benchmark.json](read-benchmark.json)。
