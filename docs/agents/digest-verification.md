# 提示词摘要内核验证记录（#254）

状态：**实测记录（2026-12-27）**；口径来源 [#250](https://github.com/Golandro/dsh-agent-atelier/issues/250) / [#254](https://github.com/Golandro/dsh-agent-atelier/issues/254) 与 [ADR-0015](../adr/0015-blake3-prompt-digest.md)。机器可读原始记录见 [digest-benchmark.json](digest-benchmark.json)；本文只汇总可复核数据，不代表跨硬件 SLA。

## 实测环境

- 时间：2026-12-27 01:28（Asia/Shanghai；JSON `date` 为 UTC `2026-12-26T17:28:41Z`）
- 主机：`Linux 6.18.33.2-microsoft-standard-WSL2 x86_64`，AMD Ryzen 9 7945HX with Radeon Graphics，16 CPU，内存 15,992 MiB，loadavg 1.06 / 1.66 / 1.82
- Node：`v24.24.0`（主硬门）；另在本机 `v26.15.1` 复跑同一摘要测试
- 依赖：`@napi-rs/blake-hash` 精确 pin `1.4.0`（`package.json` dependencies；`pnpm-lock.yaml` specifier `1.4.0`）
- 基准入口：`node scripts/bench-digest.mjs --json`（`pnpm run bench:digest`，不进入 `pnpm run check`）；写路径与写后重算另见本页「写路径与写后重算（#256）」与 `node scripts/bench-write-digests.mjs --json`（`pnpm run bench:write`）

## 基准结果（#250 参考与压力夹具）

固定夹具：50 agent × 8 KiB + 50 model × 4 KiB（100 条、614,400 B）；压力夹具：1,000 × 1 KiB + 1 × 8 MiB（1,001 条、9,412,608 B）。各指标至少 5 轮交错测量，先 warm-up，再取 p50/min/max；错误计数 **0**。

| 指标 | p50 | 区间（min–max） | 预算 | 结果 |
| --- | --- | --- | --- | --- |
| 启动静态导入增量（全新进程 vs 无依赖基线 wall time） | 10.70 ms | 3.54–14.32 ms | p50 ≤20 ms、最大 ≤50 ms | 通过 |
| 启动无依赖基线 / 导入后 wall time | 30.39 ms / 40.48 ms | — | — | 记录 |
| 首个 hash（导入后首次调用） | 0.027 ms | 0.021–0.031 ms | ≤1 ms | 通过 |
| 加载后 RSS 增量 | 4.72 MiB | 4.54–4.88 MiB | ≤32 MiB | 通过 |
| 参考夹具冷/失效后全量摘要增量 | 1.49 ms（摘要总量 p50 1.50 ms；无摘要基线 0.006 ms） | 1.07–3.36 ms | ≤10 ms | 通过 |
| 同代热读摘要复用 | 0.37 ms | 0.33–0.64 ms | 记录 | 通过 |
| 单条 512 KiB chunk 摘要 | 0.473 ms（prompt 双摘要 0.474 ms） | 0.417–0.518 ms | ≤2 ms | 通过 |
| 8 MiB 单载荷 chunk | 12.92 ms | 11.48–14.93 ms | 线性完成、不崩溃 | 通过（约 619 MiB/s） |
| 压力夹具冷全量摘要（1,001 条） | 17.24 ms | 10.18–22.81 ms | 记录 | 通过 |
| 压力测量前后 RSS | 188.9 → 182.4 MiB | — | 无单调增长 | 记录 |

OS 缓存冷的第一次启动单独记录在 JSON `startup.coldFirstRun`（增量 8.52 ms），不纳入上表上限。尺寸扫描吞吐只记录：64 KiB ≈1,523 MiB/s、512 KiB ≈666 MiB/s、4 MiB ≈677 MiB/s、8 MiB ≈619 MiB/s（0 B / 1 KiB 受调用开销支配）。启动探针测的是生产同款静态导入 `@napi-rs/blake-hash`（Node 源码 TS 剥离仅供测试，不属于发行运行期）；实际加载后 RSS 与首次调用均在预算内。完整样本、stdout 与错误计数见 [digest-benchmark.json](digest-benchmark.json)。

## 正确性与失败关闭（`pnpm run check` 硬门）

在 Linux x64 glibc / Node 24.24.0：

- 官方 BLAKE3 35 组已知答案向量（0 … 102400 字节输入、32 字节输出）全通过；测试输入按官方 0..250 循环字节生成。
- 本仓提示词金标覆盖空正文（0 字节单 chunk）、单块 entry ≠ chunk、合成多块组装、重复块、顺序敏感、UTF-8 多字节、CRLF 与 LF 不归一化、`b3s:` + 43 字符无填充 base64url 规范。
- 空/缺席边界：Agent 空正文仍有一个 0 字节 chunk 与 entry ETag；模型缺 `sysPrompt` 或空串无 chunks / 无 entry；重复块合法；frontmatter 不进入摘要输入。
- 摘要状态：同代复用、缺失/损坏/版本不匹配重建且不抛错、`invalidate()` 后从内容重建、同内容跨代重建同 ETag、任一字节约变化换 ETag；注册表读路径不写任何摘要文件（前后文件树一致）。
- 失败关闭：注入桩覆盖缺失平台二进制、加载失败、不支持平台；原生绑定缺失的真实子进程静态导入非零退出且不产出 ETag；矩阵与 self-test 证明 `@napi-rs/blake-hash` 只能进入 `src/catalog/digest.ts`，其他 catalog 文件与 client/browser 链路被拒绝。

## 位一致平台与 Node 矩阵

| 目标 | Node | 实测结果 |
| --- | --- | --- |
| Linux x64 glibc（WSL2） | 24.24.0 | 通过：`pnpm run check` 全绿（含 35 向量、金标、失败关闭、依赖守卫）；基准通过 |
| Linux x64 glibc（WSL2） | 26.15.1 | 通过：同一 `test/catalog-digest.test.ts` 12/12（含 35 向量与提示词金标） |
| Linux arm64 glibc | — | **未验证**（当前环境无 arm64；上游预编译目标 `aarch64-unknown-linux-gnu` 支持，失败关闭由注入/桩测试覆盖） |
| Linux arm64 musl | — | **未验证**（上游 `aarch64-unknown-linux-musl` 支持） |
| macOS arm64 | — | **未验证**（上游 `aarch64-apple-darwin` 支持） |
| macOS x64 | — | **未验证**（上游 `x86_64-apple-darwin` 支持） |
| Windows x64 | — | **未验证**（上游 `x86_64-pc-windows-msvc` 支持） |

其余上游预编译目标（Android arm64、FreeBSD x64、Linux armv7 gnueabihf、Linux ppc64le gnu、Linux s390x gnu、Linux x64 musl、Windows arm64/ia32）同样**项目未验证位一致**；它们仅由上游 `@napi-rs/blake-hash` 1.4.0 的预编译目标声明支持，不能当成已在本仓实跑。未来新 Node 主版本须先跑同一向量与金标才能宣称已验证；失败关闭要求对所有目标始终适用。

## 写路径与写后重算（#256）

状态：**实测记录（2026-12-27）**，与上表同一主机 / Node / 依赖；机器可读原始记录见 [write-digest-benchmark.json](write-digest-benchmark.json)。入口 `node scripts/bench-write-digests.mjs --json`（`pnpm run bench:write`），**不进入** `pnpm run check`。测量使用真实 control core、providers、两个 catalog 注册表与进程内摘要状态，不落盘、不加生产计时/日志/计数。

固定夹具：参考夹具 50 agent × 8 KiB 正文 + 50 model × 4 KiB `sysPrompt`（约 600 KiB）；压力夹具 499 个小 agent × 1 KiB + 1 个大 agent × 8 MiB + 500 个 model × 1 KiB（1,000 个小载荷 + 1 个 8 MiB，共约 9.0 MiB）。每项至少 5 轮（warm-up 排除），先交错重置文件与加载代际；写成功总耗时包含写文件、`core.invalidate()` 与一次权威写后 registry 读取/重算；写后重算单列 `invalidate()` + 权威目标读取。错误计数 **0**。

| 夹具 | 路径 / 指标 | p50 | 区间（min–max） | 摘要条数 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 参考 | `/commit` 总耗时（写 + 写后重算） | 1.83 ms | 0.90–3.06 ms | 1（成功 agent） | 记录 |
| 参考 | `/registry` `setSysPrompt` 总耗时 | 6.70 ms | 6.02–7.49 ms | 1（`model:<name>`） | 记录 |
| 参考 | 冲突失败 `/commit`（无重算） | 0.03 ms | 0.02–0.04 ms | 0 | 通过（不重算） |
| 参考 | 写后 `/commit` 权威读取/重算 | 1.02 ms | 0.91–3.56 ms | — | 记录 |
| 参考 | 写后 `/registry` 权威读取/重算 | 2.44 ms | 2.12–2.57 ms | — | 记录 |
| 压力 | `/commit` 总耗时（写 + 写后重算） | 9.68 ms | 9.43–22.05 ms | 1（成功 agent） | 记录 |
| 压力 | `/registry` `setSysPrompt` 总耗时 | 6.72 ms | 5.89–8.95 ms | 1（`model:<name>`） | 记录 |
| 压力 | 冲突失败 `/commit`（无重算） | 0.03 ms | 0.02–0.05 ms | 0 | 通过（不重算） |
| 压力 | 写后 `/commit` 权威读取/重算 | 9.80 ms | 9.63–15.58 ms | — | 记录 |
| 压力 | 写后 `/registry` 权威读取/重算 | 1.43 ms | 1.08–5.43 ms | — | 记录 |

校验项全部通过：成功 `/commit` 与 `/registry` 响应各只含成功目标 1 条摘要；冲突失败 `/commit` 为 0 条且不触发重算；错误计数 0。写路径只对成功目标产出摘要条目、通过 `core.invalidate()` 进入新代取权威摘要（不自行散列、不跨代复用旧值、不重复哈希——同代读同一载荷复用摘要状态），不新增生产计时/日志/计数。上表只记录写路径与写后重算的实测值，不设跨硬件绝对毫秒 SLA；内容/公式/状态边界变化时按 #250 重跑同一脚本并归档新 JSON。

## 复现命令

- `pnpm run check`（Linux x64 / Node 24.x 硬门）
- `node scripts/bench-digest.mjs --json`（独立基准；预算未达标或出现错误时退出非零）
- `node scripts/bench-write-digests.mjs --json`（写路径与写后重算基准；摘要条数/错误计数不通过时退出非零）
- Node 26 复跑：以 Node 26 可执行文件直接运行 `node_modules/vitest/vitest.mjs run test/catalog-digest.test.ts`（本机用 nvm 的 v26.15.1）
