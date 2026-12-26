# 0014 — 读面失效令牌与同步留位

状态：**Superseded by [ADR-0015](0015-blake3-prompt-digest.md)（2026-12-27）**；原决定 2026-12-21 落定（来源：map [#197](https://github.com/Golandro/dsh-agent-atelier/issues/197)；研究记录 [2026-12-21-endpoint-seam-typert-rpc.md](../research/2026-12-21-endpoint-seam-typert-rpc.md)）。本文是 [ADR-0013](0013-rpc-primary-face-zero-abstraction.md) 的读面与时间轴补充；§1–§3 的 revision 弱令牌已被 ADR-0015 的内容清单令牌与资源读取取代，§4–§5 的流控/同步留位决定保留。

## 背景

- 接缝要求使用方能拿到做 cache-control 与流控所需的数据。REST 的 cache-control 之所以方便，是因为它面向资源；本仓读面是投影查询，资源语义不成立，条件请求省不下服务端计算。
- 宿主数据面用 `revision` 而非 ETag：`revision` 随读结果返回，写方法用 `expectedRevision`（`undefined` = 无条件写）。ETag 只出现在静态资源，且是弱验证器（`.vendor/deepseek-harness/packages/api/settings-controller/src/index.ts`、`.vendor/deepseek-harness/packages/client/modules/src/index.ts`、`.vendor/deepseek-harness/packages/host/frontend-static/tests/frontend-static.spec.ts`）。
- 宿主没有 online/offline 应用模式；真正的机制是 `connection/reset`、流每代强制 opening baseline、投影 store 的 seq 合并加重连清空。树外 bundle 不能新增转发事件。

## 决策

### 1. 读面带失效令牌，写面不设

读写分离：令牌只服务读面。写面（POST）不做缓存，也没有面向命令的同步方案。

### 2. 令牌是服务端权威的代际令牌，不是内容哈希

令牌覆盖完整输入空间（作用域 + 操作 + 查询形状 + 服务端失效代际）。**不做内容哈希**：哈希要求先把结果算出来，正好抵消收益，而本仓读面还要跑层合并；且两个面的字节表示不同（REST 有信封，RPC 是裸结果），强验证器跨面不成立。

### 3. 一个令牌跨两面同值

接缝算一次，两个面各自投影：REST 投影成 `ETag` / `If-None-Match` → 304；RPC 面不做条件请求，只把令牌随结果透传，客户端据此做本地失效与跨面切换。同一逻辑状态在两个面必须给出同一令牌，否则切面即缓存全废。

### 4. 第一刀不实现 RPC 流控

接缝保留实现流控的**能力**，但能力来自方法形参的声明（见 ADR-0013 §5），不是抽象层预留；第一刀不声明流控形参，就不获得对应待遇。

### 5. 同步不做，但接缝留位

服务端到客户端的变更推送暂不实现。留位写成可检查的验收：`parameters` / `cancellation` / `mode` 不被写死，后续加形参不需要改接缝形状。

## Considered Options

- **RPC 面也做条件请求**（声明 `ifNoneMatch` 形参）：会让「未变化」变成一个需要判别的返回形状，而失败已定为 Typert 错误形状、not-modified 却不是失败；否决。
- **内容哈希做令牌**：先算结果、跨面字节不同；否决。
- **作用域级单一令牌**：不同查询会互相误命中 304；否决。
- **第一刀就建同步流**：会引入「RPC-only 能力」与「服务可缺席」的张力，并要求整体重做客户端派生缓存的失效模型；否决，留后续票。

## Consequences

- 客户端选面按成本权重改道（龟速网络 / 流量计费连接之类）时，缓存仍有效，因为令牌同值。
- 「未变化不重传」与「外部改动可检测」由令牌覆盖；服务端到客户端的动态感知留给后续票。
- 权重信号源（浏览器网络信息 API 或宿主 connection 服务）不在本接缝范围，第一刀只有调试口驱动权重。
