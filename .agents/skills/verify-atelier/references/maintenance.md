# verify-atelier 维护规程

本页是 [verify-atelier/SKILL.md](../SKILL.md) 与 [features/README.md](../features/README.md) 的维护规程；只在需要核对或更新验证技能与 feature map 时读取，不注册为独立技能。

## 定位与三态结果

维护对象固定为 `.agents/skills/verify-atelier`。若未来出现多个带 feature map 的验证技能，先问维护者指定哪一个；找不到目标时停止，并指向先建 harness 与技能，不要自造目标。

每次维护运行只给出一个总结论（各 feature 状态可在内部细分）：

- `clean`：每个 feature 都有源读 + live 覆盖，且没有值得交付的修正；不开分支、不提 PR。
- `changed`：备好一组已实跑证明的文档 / harness / map 修正；是否 commit 与开 PR 由维护者决定。
- `blocked`：覆盖未完成，或已证明的修正无法安全落地；写清具体卡点与已完成覆盖。

## Edit scope（硬边界）

只准编辑 `.agents/skills/verify-atelier/` 目录内的文件（`SKILL.md`、`features/`、`references/`、本技能自有辅助脚本），以及纯 harness 脚本 `scripts/verify-host.mjs` 自身的 bug 修复（若改该脚本须在报告里单独列出，并跑 `pnpm run test:script` 对应测试）。

维护运行中**绝不编辑产品代码**（`src/` 及产品运行时行为）：map 描述的行为应用现在不做了，要么是 doc drift（改 map），要么是产品回归（报告产品 bug，绝不用改文档掩盖）。

## Pass 步骤

1. **Index hygiene**：读 `features/README.md` 并列出 `features/` 下兄弟 `.md` 文件；修正缺失、多余、重复或死链索引项，保证 README 的 `## Features` 链接与磁盘 feature 文件一一对应（该子目录不受全局 `doc-index` 自动枚举）。

2. **Source wave（主代理分批源读，不派子代理扇出）**：由当前维护代理逐 feature 分批只读源码，不修改文件、不启动驱动应用。每个 feature 必须产出固定四项：

   - feature 摘要（用户视角）；
   - 源码入口（带 `file:line`）；
   - 疑似文档漂移及依据（无则写「无」）；
   - 一条可 live 验证的 recipe。

   所有 feature 都收齐结果后才进入下一步。

3. **Reconcile**：

   - 核对每个 feature 都有摘要；
   - 合并重叠 recipe 到尽量少的应用状态（减少重复重启）；
   - 抽查疑似漂移引用（确认的才改，无争议的不重复证明）；
   - 扫近期代码 churn 是否出现 map 遗漏的用户面（必须给出具体源码路径才能判为缺失）。

4. **Live pass（即使源读干净也必须执行）**：遵循 `SKILL.md` 的 Launch 模型（本仓库是长驻宿主实例：一次启动、串行驱动）。覆盖每个 feature 至少一次，全程守住三条不变量：

   - **doctor 先于驱动**：首次驱动前、任何意外行为后、任何失败驱动后都必须 doctor 通过；若 doctor 发现不了的问题（如进程健康但 UI/状态卡住），重置到已知状态或重启实例，不侥幸继续。
   - **证据存活**：到目前为止采集的证据在每次清理后都确认存在于指定路径，不靠假设。
   - **不留残渣**：本驱动产生的临时状态 / 进程残渣不活过该驱动的用处（共享实例只清本次残留，不杀共享实例本身）。

   若 doctor 失败是由技能 / harness 漂移导致，在 edit scope 内修正后重试一次（只重启受修正影响的部分），再失败才判 `blocked`。

   feature 不可达只能记 `verified-unreachable`，且必须写明具体前置条件（权限、环境、外部状态）与已尝试的路径 / 命令；若该前置条件在 map 中没写，本身就是 map drift，要补上。

   任何 harness 修复都必须在提交前重新 live 驱动验证。

   **最终 teardown 在最后一次驱动与复证全部结束后执行**（证据保留）。

5. **Triage（三分法）**：

   - 用户视角描述错 / 漏 → **doc drift**：改 map 或 `SKILL.md` 对应描述。
   - 行为正常但 harness 驱动不了 → **harness gap**：修 harness / 脚本，保证脚本可执行且调用方式写进 `SKILL.md` Helpers；修后重跑 live 验证。
   - 应用行为本身坏了 → **product gap**：记录复现步骤、证据与严重度交人，建 issue 或交维护者决定；**不放进本修正改动里修产品代码，也不改文档去迎合错误行为**。

6. **Ship or stop**：`changed` 时先重读每一个改动文件，跑 `pnpm run check`（若改了 `scripts/` 另跑 `pnpm run test:script`）确认守卫与索引 / baseline 全绿，向人汇报改动与证据；`clean` 或 `blocked` 不改文件，如实汇报覆盖情况。临时 run notes（覆盖 feature、不可达前置、确认漂移、结果）写在系统临时目录或不入库 scratch，**不提交进仓库、不写进 `features/`**。

## 运行记录与收尾

- 维护运行结束后向维护者汇报：总结论（`clean` / `changed` / `blocked`）、逐 feature 覆盖状态（源读 + live 或 `verified-unreachable` 及原因）、实际修改的文件与证据目录、`pnpm run check` 与（若适用）`pnpm run test:script` 结果。
- 报告里不要把「从别的入口测通」写成「这个入口已验证」；未执行的 live 驱动必须明确标记为未执行，不得写成通过。

```bash not-code
pnpm run check
pnpm run test:script
```
