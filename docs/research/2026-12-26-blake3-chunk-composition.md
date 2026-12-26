# BLAKE3 分块链值合成、可持久化状态与实现生态

日期：2026-12-26。状态：**调研稿（冻结快照，待裁决）**。
关联票：[#242](https://github.com/Golandro/dsh-agent-atelier/issues/242)（研究：BLAKE3 分块链值合成、可持久化状态与实现生态）；地图：[#241](https://github.com/Golandro/dsh-agent-atelier/issues/241)（原生 BLAKE3 分块散列合成组装散列的 ETag 优化设计）。
隔离工作树：分支 `research/blake3-chunk-composition`，基线 `4e7383b`（落地提交见票 #242 回执）。本文是冻结快照，不随代码或依赖版本更新；外部来源访问日期均为 2026-12-26（UTC）。除特别标注外，结论由规范/官方源码核对，并用本机最小探针验证库行为；未写实现、未做正式基准。

核验环境：Linux x64（AMD Ryzen 9 7945HX），Node v24.22.3，npm 11.19.1，cargo 1.99.1，Rust `blake3` crate 1.8.9；Node 内置 OpenSSL 3.5.9，CLI OpenSSL 3.5.10。

## 0. 核心结论

1. **算法常量与标志**：`CHUNK_LEN=1024`、`BLOCK_LEN=64`、`OUT_LEN=32`、`KEY_LEN=32`；标志位 `CHUNK_START=1`、`CHUNK_END=2`、`PARENT=4`、`ROOT=8`、`KEYED_HASH=16`、`DERIVE_KEY_CONTEXT=32`、`DERIVE_KEY_MATERIAL=64`。输入/输出长度上限均为 2^64-1 字节。
2. **分块 CV 不是「该分块的一次性散列」**：非根分块的 CV 以「块索引 = 分块下标」作为压缩函数 counter，不加 `ROOT`；一次性散列一个 ≤1 KiB 分块时，最后一块要加 `ROOT`，结果与它的非根 CV 不同（探针：1024 B 输入，分块 CV `5c9e6544…` vs 一次性散列 `42214739…`）。
3. **分块 CV 依赖位置**：同一分块字节放在下标 0 与下标 1，CV 不同（探针：`2726742c…` vs `5c9e6544…`）。规范在「Chunk Counter」理由节明确用 chunk index 区分各分块 CV，以阻止按内容复用全零分块 CV 的优化。因此一个 32 字节值不能同时充当「位置无关的分块内容 ID」和「可参与标准 BLAKE3 树的叶 CV」。
4. **从叶 CV 合成根散列的条件**：当且仅当总字节数 > 1024（至少 2 个分块）时，可由有序叶 CV 列表 + 分块数（决定树形）+ 模式/域参数直接算出根散列，无需原文；每个叶 CV 必须带正确的分块下标 counter、正确尾块 `block_len`/零填充且不带 `ROOT`，中间父节点 `counter=0`、`block_len=64`、带 `PARENT`，`ROOT` 只在最终根压缩出现一次。总字节长度本身不是压缩函数输入，它决定分块数与尾块 `block_len`；树形只取决于分块数，规范公式给出左子树大小。
5. **单块与空输入是硬边界**：总长 ≤1024 B（含 0 B）只有 1 个分块且它就是根，根输出由该分块最后一块带 `ROOT` 压缩得到；仅凭它的非根叶 CV 推不出根散列，必须额外保存最后一块/`block_len` 等状态，或重算原文。0 B 输入没有合法的非根叶 CV（Rust `hazmat::finalize_non_root` 对空输入 panic），只能直接作为根处理。1024 B 与 1025 B 分属「单块根」与「两叶父根」。
6. **XOF 只在根上**：可扩展输出通过重复根压缩、counter 取输出块序号 0,1,2,…（每块 64 B，小端）实现；前 32 B 就是默认散列，短输出是长输出的前缀，不做长度域分离；非根分块/父节点只产生 32 B CV。
7. **Rust 1.8.9 的状态能力**：稳定公开 API（`Hasher` / `OutputReader` / `Hash` / 一次性函数）字段私有，只有 `Clone`，**没有状态序列化/反序列化，也没有直接从 CV 合并树的公开方法**。`guts` 在 1.8.0 起已标记 `deprecated` 且 `doc(hidden)`，只剩常规 hash 模式的 `ChunkState` 与 `parent_cv`；官方替代是公开文档化的 `hazmat` 模块（非 feature gate），提供 `HasherExt::{new_from_context_key, set_input_offset, finalize_non_root}`、`merge_subtrees_non_root/root/root_xof`、`left_subtree_len`、`max_subtree_len`、`Mode` 等，支持 hash/keyed/derive 三模式，可手工合并分块/子树 CV；但无序列化 API，且不校验树形，错误合并会静默产生错误结果。
8. **没有跨实现可移植的状态序列化格式或约定**：规范只描述增量状态（chunk state + CV 栈）的算法结构，不规定字节格式；Rust crate 不提供快照；`hash-wasm` 的 `save()/load()` 是绑定兼容构建的 WASM 内部状态（探针实测 1,916 B `Uint8Array`，文档警告可能含明文输入、只有兼容版本可载入），不是可移植格式；`@noble/hashes` 只有内存内 `clone()`；`@napi-rs/blake-hash` 与 `blake3-wasm` 均不暴露状态导出。所有被调查的 Node/浏览器包都**不暴露分块 CV / 子树合并**。
9. **Node 24 内置 `node:crypto` 不支持 BLAKE3**：Node v24.22.3 `getHashes()` 81 项中无 `blake3`（只有 `blake2b512` / `blake2s256`），`createHash('blake3')` 抛 `Digest method not supported`；Node 24 文档只提到 BLAKE2 MAC，OpenSSL 3.5 摘要列表只有 BLAKE2。
10. **包名更正**：`@node-rs/blake3` 在 npm registry 返回 404，`napi-rs/node-rs` 仓库包列表中也无 blake3，不能作为选型对象。真正的现代 N-API 替代是 `[@napi-rs/blake-hash](https://www.npmjs.com/package/@napi-rs/blake-hash)`（1.4.0，2026-06-15，MIT）：Node 24 Linux x64 预编译包实测通过 35 组官方向量（32 B 前缀），支持 keyed/derive/stream/reset；但只输出 32 B，无 XOF、无分块 CV/合并/状态，无浏览器支持。
11. **`blake3` / `blake3-wasm` 3.0.0（2022-10-09）当前从 npm 全新安装失败**：`blake3-wasm@3.0.0` 依赖 `[`c4312/blake3-internal@2.1.7` 缺失；`blake3@3.0.0` 依赖 `blake3-wasm@2.1.7` 与可选 `[`c4312/blake3-native@2.1.7` 均缺失（npmjs 404，registry 只有 3.0.0/2.1.5）。用 npm `overrides` 强制到 3.0.0 后 `blake3-wasm` 可运行并通过全部 35 组官方向量（hash/keyed/derive 131 B XOF、流式、reader），但必须先 `await load()`；`blake3` 包装包的 `postinstall` 会改写自身入口文件，原生绑定 3.0.0 需 node-gyp 从 C/C++ 源码现场编译、tarball 内无预编译产物。
12. **浏览器侧可用实现**：`@noble/hashes` 2.5.1（2026-12-18，MIT，零依赖，纯 JS ESM，Node ≥20.19）支持 hash/keyed/derive/XOF/流式/内存 `clone`，浏览器 bundle（esbuild 0.28.2 仅 blake3）12,062 B / gzip 4,590 B，无 `node:*` 引用；`hash-wasm` 4.13.0（2026-11-07，MIT，零依赖）内嵌 base64 WASM，支持 hash/keyed/XOF/流式/不透明 save-load，无 derive_key API，browser bundle 21,439 B / gzip 9,639 B；`blake3-wasm` 浏览器入口存在（`esm/browser`，fetch + instantiateStreaming 取 `blake3.wasm` 43,943 B），但依赖破损、需 `await load()`、未在真实浏览器执行。原生 N-API 包无浏览器可用性。
13. **位一致实测**：在本机 Node 24.22.3 Linux x64 上，Rust 1.8.9、`@noble/hashes` 2.5.1、`hash-wasm` 4.13.0、`@napi-rs/blake-hash` 1.4.0、`blake3-wasm` 3.0.0（overrides 安装）均通过官方 `test_vectors.json` 的 35 组输入（0…102400 B，含边界）对应 API 覆盖范围内的全部模式与 XOF 字节数，0 处不一致；但跨实现的分块 CV 字节值、跨 OS/架构（尤其大端 s390x）、真实浏览器、超过 100 KiB 大文件均未实测，需在实现/验收票补金标与矩阵测试。
14. **持久化的规范意义边界**：算法上可持久化（CV 与树/位置/尾块元数据都是确定的 32 B 值/少量字段），但「可持久化」不等于存在现成标准格式；持久化设计必须自己定义带版本、模式、分块大小、分块计数/尾长、顺序、键/域参数的格式，并处理单块根、空输入、位置绑定、插入/删除导致后续 CV 全部失效、尾块追加等边界；应存放非根叶 CV 而非一次性分块散列。

## 1. BLAKE3 规范层

依据：BLAKE3 规范 `blake3.tex`（BLAKE3-specs 仓库 `master`，commit `ac784c9f22a48327782f042ec2f4d8126b3b1744`；§2.1–2.6、§5.1、§7.3、§8.4）与官方 1.8.9 源码/参考实现（tag `1.8.9`，commit `3d2992d47ca48a023da9f20dd458d1dadc3ab895`）。

### 1.1 常量、压缩函数输入与标志

| 项 | 值 | 来源 |
| --- | --- | --- |
| 输出/散列长度 `OUT_LEN` | 32 B（256 bit） | spec §2.1；Rust `src/lib.rs:152` |
| 密钥长度 `KEY_LEN` | 32 B | spec §2.3；Rust `src/lib.rs:155` |
| 块长 `BLOCK_LEN` | 64 B（16 个 32-bit 小端词） | spec §2.2；Rust `src/lib.rs:162` |
| 分块长 `CHUNK_LEN` | 1024 B（16 个块） | spec §2.1；Rust `src/lib.rs:168` |
| 输入/输出上限 | 0 ≤ 长度 < 2^64 字节 | spec §2.1、§2.6 |
| IV | `6a09e667 bb67ae85 3c6ef372 a54ff53a 510e527f 9b05688c 1f83d9ab 5be0cd19` | spec 表 1 |

压缩函数输入：8 词输入链值 `h[0..8]`、16 词消息块 `m[0..16]`、64-bit counter `t`（低/高 32 位）、块内有效字节数 `b`、32-bit 标志 `d`；7 轮 keyed permutation，输出 16 词（前 8 词为链值 CV，XOF 用完整 16 词/64 B）。

标志位（规范表 2；Rust `src/lib.rs:198-204` 与 `reference_impl/reference_impl.rs:27-33` 一致）：

| 标志 | 值 | 使用场合 |
| --- | --- | --- |
| `CHUNK_START` | 1 << 0 | 每个分块的第一块 |
| `CHUNK_END` | 1 << 1 | 每个分块的最后一块（只有一块时同时有 START 与 END） |
| `PARENT` | 1 << 2 | 父节点压缩 |
| `ROOT` | 1 << 3 | 仅整棵树根节点的最终压缩（根分块的最后一块，或根父节点） |
| `KEYED_HASH` | 1 << 4 | keyed 模式的所有压缩 |
| `DERIVE_KEY_CONTEXT` | 1 << 5 | derive_key 第一阶段（哈希 context 字符串）的所有压缩 |
| `DERIVE_KEY_MATERIAL` | 1 << 6 | derive_key 第二阶段（哈希 key material）的所有压缩 |

三种模式（spec §2.3）：`hash` 用 IV 作 key words、无附加标志；`keyed_hash` 把 32 B key 按小端解析为 key words 并全程加 `KEYED_HASH`；`derive_key` 先用 IV + `DERIVE_KEY_CONTEXT` 哈希 context 字符串，取输出前 8 词作第二阶段 key words，再用 `DERIVE_KEY_MATERIAL` 哈希 key material。Rust 探针确认三种模式均符合官方 35 组向量（含 131 B XOF）。

### 1.2 分块链值（chunk CV）的精确构成

- 输入按 1024 B 切分为连续分块，**只有最后一块可以短于 1024 B**，且只有整个输入为空时才允许 0 字节分块。每分块内按 64 B 切块；只有最后分块的最后一块可以短于 64 B，并用零字节填充到 64 B；最后一块的 `block_len` 是实际字节数（为空输入时为 0；若长度恰为 64 的倍数则最后一块 `block_len=64`）。
- 每分块首个块加 `CHUNK_START`，最后块加 `CHUNK_END`；分块内所有块的压缩 counter 都等于该分块的 **0 起始下标**（第 0 块 counter=0，第 1 块 counter=1，…）。分块初始 CV 是模式 key words（IV 或 key words），块间链值取上一块输出前 8 词。
- **非根分块的 CV**：最后一块压缩时不加 `ROOT`，取输出前 8 词（小端 32 B）。**若该分块就是整棵树根**（整输入 ≤1024 B），最后一块还要加 `ROOT`，得到根输出；默认 32 B 散列即该次压缩输出前 32 B。规范 §2.4 明确「If a chunk is the root of its tree, the last block of that chunk also sets the ROOT flag」。
- 因此分块 CV 的依赖项：模式 key words/域标志、该分块字节与尾块长度、**分块下标（counter）**；在给定下标与模式下，它与总输入长度、树形、其他分块**无关**（探针：`leaf_cv_independent_of_total_len=true`）。它**不等于**把该分块单独做 `blake3::hash` 的一次性结果（一次性结果带 `ROOT`）。
- 实测值（官方 Rust 1.8.9，`hazmat`，输入为 `i % 251` 模式的 1024 B 分块 0）：
  - 非根分块 0 的 CV：`5c9e654411e393d1f4bec710ccd5bc5669ab177d610a0eb691fcfee92fb4e8b1`
  - 同一 1024 B 一次性 `blake3::hash`：`42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7`
  - 同一 1024 B 放到分块下标 1 的非根 CV：`2726742c4fe49c461d4b570f9643cc7ac6c52251d457c9b3303c10cd9c6d258b`
- 空分块（仅整输入为空）：单块，`block_len=0`，标志 `CHUNK_START|CHUNK_END|ROOT`，counter=0；官方向量 hash 为 `af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262`。

### 1.3 父节点与树形结构

- 父节点压缩：输入 CV = 模式 key words；消息块 = 左子 CV（32 B）|| 右子 CV（32 B）；counter=0；`block_len=64`；标志 = `PARENT | 模式标志`（若是根再加 `ROOT`）；输出前 8 词（小端）为非根父节点 CV，根输出取前 32 B（或 XOF）。
- 树形（spec §2.1）：单分块无父节点；总长 n > 1024 B 时，左子树字节数为 `2^(10 + floor(log2(floor((n-1)/1024))))`，即「分块数 k 的最大严格小于 k 的 2 的幂」个完整分块，其余为右子树；递归同样规则。等价地，左子树为满二叉树，且每个左子树分块数 ≥ 右子树；树形只取决于分块数 k（对 >1024 B 的输入）。
- 例（spec 图 1 与探针）：k=2 → 1+1；k=3 → 2+1；k=4 → 2+2；k=5 → 4+1；k=6 → 4+2；k=7 → 4+(2+1)；k=8 → 4+4。Rust `hazmat::left_subtree_len` 实测：`1025→1024, 2048→1024, 2049→2048, 3072→2048, 4096→2048, 4097→4096, 5121→4096` 字节；最大深度 54（`2^54 * 1024 = 2^64`）。
- 流式/增量实现（spec §5.1）：维护当前 chunk state 与 CV 栈（栈中条目对应已处理分块数的二进制 1-bit；新分块 CV 并入时按新总数的尾随 0 位数弹栈合并；栈最多 54 项，Rust 实现容量 55）。finalize 时把当前分块 CV 与栈中条目沿右缘逐级合并，最后一步（或单分块的最后一块）才加 `ROOT`。
- 探针用 `left_subtree_len` 对应规则从叶 CV 递归合成：@n=1025, 2048, 2049, 3072, 3073, 4096, 4097, 5120, 6144, 8192, 16384, 31744, 102400` 共 13 个长度全部与一次性 `blake3::hash` 相等；3 分块 `merge_subtrees_non_root + merge_subtrees_root` 亦相等（`8ce9f408f4f291f9e6d87bf45bf9beea6395e5fae626f2370797e67e522e6f79`）。

### 1.4 根散列与可扩展输出（XOF）

- 根有两种：整输入 ≤1024 B 时根是唯一分块（根分块，ROOT 在最后一块）；否则根是父节点（ROOT 在最终父节点压缩）。`ROOT` 只在整棵树根的那一次压缩出现。
- XOF（spec §2.6）：用根压缩的同一组输入（含 `ROOT`），把 counter 依次置为 0,1,2,…（输出块序号），每次输出完整 16 词（64 B，小端编码）拼接，最后一块截断；输出长度 0 ≤ ℓ < 2^64 字节；不同长度不做域分离，短输出是长输出的前缀，前 32 B 即默认散列。首次根压缩 counter 必为 0（根分块下标为 0，父节点 counter 恒 0），之后递增。XOF 只有根状态可产生；非根 CV 无法 XOF。Rust `OutputReader` 可 `set_position` 定位到任意输出位置；`merge_subtrees_root_xof` 可由两个子树 CV 构造根 XOF。
- 探针：@n=3 分块` 由叶 CV 经 `merge_subtrees_root_xof` 取的 100 B 与直接 `finalize_xof` 相等；官方 35 组向量 131 B（1048 bit）三模式全部核对通过（Rust、`@noble/hashes`、`hash-wasm` hash/keyed、`blake3-wasm` overrides）。

### 1.5 从分块 CV 合成组装散列：输入、边界与可合成性

**合成所需输入（n ≥ 2 分块，即总长 > 1024 B）**

| 输入 | 是否必需 | 说明 |
| --- | --- | --- |
| 有序叶 CV 列表（n 个 32 B） | 必需 | 每个必须是该分块在正确分块下标下的**非根** CV（counter=下标、无 ROOT、尾块 `block_len`/零填充正确）；顺序不可交换 |
| 分块数 n（或足以确定 n 的总长度） | 必需 | 决定树形（左子树为严格小于 n 的最大 2 的幂个分块）；总字节长度只在边界上区分 n；n 已知后叶 CV 已编码尾块长度，不需要再喂入总长度 |
| 模式与域参数 | 必需 | hash / keyed（32 B key）/ derive_key（context 字符串或已知 context key）；CV 不携带模式/密钥，错配静默出错 |
| 父节点规则与 ROOT 位置 | 规范固定 | 父节点 counter=0、block_len=64、`PARENT`；根父节点再加 `ROOT`；叶/中间父节点不加 ROOT |
| 原文 | 不需要（n≥2 且叶 CV 已可信时） | 但计算/校验叶 CV、验证来源、或处理单块根时需要原文 |
| 总字节长度精确值 | 合成非必需 | 压缩函数不直接吸收总长度；总长只通过 n 与最后分块尾块 `block_len`/填充影响 CV 与树形。若要验证/重建分块切分与拒绝错配，仍需保存总长度或尾长 |

**边界行为**

| 总长度（字节） | 分块数 k | 树形 | 根类型 | 仅凭非根叶 CV 合成根散列？ |
| --- | --- | --- | --- | --- |
| 0 | 1（空分块） | 无父节点 | 空分块根（START+END+ROOT，block_len=0） | **否**；无合法非根空叶 CV（`hazmat::finalize_non_root` panic）；直接算根 |
| 1…1024（含 1023/1024） | 1 | 无父节点 | 唯一分块即根（最后一块加 ROOT；1024 时最后一块 `block_len=64`） | **否**；叶 CV（无 ROOT）≠ 根散列，需最后块/`block_len`/内部链值状态或原文重算；在更大输入中该分块的非根 CV 与独立 1024 B 根散列不同 |
| 1025…2048 | 2 | 1+1 | 父节点根（PARENT+ROOT） | **是**（叶 0、1 的正确非根 CV + k=2）；1024+1 与 2048 均如此 |
| 2049…3072 | 3 | 2+1 | 父节点根 | **是**（左 2 叶先 `merge_subtrees_non_root`，再与叶 2 `merge_subtrees_root`） |
| 3073…4096 | 4 | 2+2 | 父节点根 | **是**（2048 与 4096 均两两合并） |
| 4097…5120 | 5 | 4+1 | 父节点根 | **是** |
| 一般 k ≥ 2 | k | 左子树 `2^floor(log2(k-1))` 分块，右子树余量，递归 | 父节点根 | **是**；探针在 1025…102400 B 的 13 个长度验证相等 |

- **非对齐长度**：最后分块可 1…1024 B，最后块可用 1…64 B；填充零并记录实际 `block_len`（为 64 的倍数时最后块满 64）。官方向量覆盖 0,1,2,3,4,5,6,7,8,63,64,65,127,128,129,1023,1024,1025,2048,2049,3072,3073,4096,4097,5120,5121,6144,6145,7168,7169,8192,8193,16384,31744,102400。1024 与 1025、2048 与 2049、4096 与 4097 分别跨过单块根/父根、2 叶/3 叶、4 叶/5 叶边界。
- **增量/编辑**：规范 §7.3 指出原地改字节只需重算被改分块 CV 及其祖先路径；但**插入或删除中间字节会改变右侧所有分块的位置**，标准 BLAKE3 需重算右侧（因为 chunk counter 参与压缩，且树形可能变化）。追加内容时：若原输入 >1024 B，前置分块的非根 CV 保持有效，仅原尾块（若变长）需重算；若原输入 ≤1024 B（单块根），原根散列**不是**分块 0 的非根 CV，追加后必须先得到分块 0 的非根 CV（原文重算或事先另存），不能从旧根散列反推。
- **Rust `hazmat` 的边界/约束（1.8.9 实测）**：`set_input_offset(offset)` 必须在任何 `update` 之前调用且 `offset % 1024 == 0`（否则 panic）；非零 offset 的子树最大长度为 `2^v2(chunk_index) * 1024` 字节（如 offset=1024 最多 1024 B；offset=2048 最多 2048 B；offset=3072 最多 1024 B；offset=4096 最多 4096 B），超出会 panic；`set_input_offset` 之后不能调用 `finalize()/finalize_xof()`（只能 `finalize_non_root`，否则 panic）；`finalize_non_root` 对空输入 panic；`merge_subtrees_root` 对 ≤1 分块不适用（文档明说必须用 `Hasher::finalize`/`hash`）；合并函数不检查树形，错合并可能静默产出错误值。

### 1.6 等价条件（叶 CV 合成根 == 直接散列原文）

同时满足以下条件时二者字节相等（否则一般不等）：
1. 每个叶 CV 由该分块的正确字节与**分块下标 counter** 计算，且使用与合成相同的模式 key words/域标志（`hash`/`KEYED_HASH`/`DERIVE_KEY_MATERIAL`；derive_key 的 context 阶段已正确完成）；
2. 叶 CV 以非根方式终结（无 `ROOT`，最后块带 `CHUNK_END`，首块带 `CHUNK_START`）；不能拿带 `ROOT` 的一次性分块散列当叶 CV；
3. 尾块 `block_len` 与零填充对应实际总长度；分块数 k 与切分正确（最后分块 1…1024 B；空输入另行处理）；
4. 按规范树形（左子树严格小于 k 的最大 2 的幂，递归）合并；中间父节点 counter=0、block_len=64、`PARENT`；只有最终根节点加 `ROOT`；
5. n ≥ 2（总长 > 1024 B）；单块输入不适用，必须用根分块状态/原文；
6. 若需要 XOF：必须从根压缩状态（或由 `merge_subtrees_root_xof` 构造的根 Output）按输出块 counter 0,1,… 生成；叶 CV 列表本身不足以产非根 XOF。

**已知差异点**：① 用一次性分块散列代替叶 CV（ROOT 提前出现）；② 叶 CV 在不正确下标（同一内容换位置）；③ 忘记/多加 ROOT（根/非根）；④ 树形或分块数不符；⑤ 单块输入只用 CV；⑥ 空输入；⑦ 模式/key/context 不一致；⑧ XOF 输出截断/长度编码约定（BLAKE3 本身不做长度域分离，短输出是长输出前缀）。

## 2. 可持久化状态

### 2.1 规范层面

规范 §5.1「Incremental Hashing」把状态描述为两部分：当前分块状态（上一块 32 B CV、64 B 输入缓冲、counter、块数/标志）与 CV 栈（最多 54 个 32 B 子树 CV，对应已处理分块数的二进制 1-bit）。规范只规定这些状态如何参与计算与 finalize，**没有规定序列化字节布局、版本号、跨实现格式或 API 暴露方式**；规范也不要求实现暴露内部状态。算法上，状态/叶 CV 与元数据足以确定性地恢复后续计算或合并，这是「可持久化」的规范依据；但「可持久化」的实现形态与格式完全由应用定义。

### 2.2 官方 Rust crate 1.8.9 的公开面（crates.io 最新 1.8.9，2026-12-01）

| 面 | 内容 | 状态/限制 |
| --- | --- | --- |
| 稳定公开 API | `Hasher::{new, new_keyed, new_derive_key, update, finalize, finalize_xof, count, reset, update_reader}`（`update_rayon`/`update_mmap` 受 feature 控制）；`Hash`（32 B，常量时间比较）、`OutputReader`（`fill/read/seek/position/set_position`）、`hash/keyed_hash/derive_key`、`OUT_LEN/KEY_LEN/BLOCK_LEN/CHUNK_LEN` | `Hasher` 字段私有（`key, chunk_state, initial_chunk_counter, cv_stack`）；派生 `Clone`（仅内存克隆）；**无 serde/字节快照/状态导入导出**；无法从外部 CV 合并树；无公开 `ChunkState` |
| `guts`（`#[doc(hidden)]`、`#[deprecated(since = "1.8.0", note = "use the hazmat module instead")]`） | `guts::ChunkState::{new(chunk_counter), len, update, finalize(is_root)}`；`guts::parent_cv(left_child, right_child, is_root)`；重导出 `BLOCK_LEN/CHUNK_LEN` | 源码注释明确「currently only supports the regular hash mode」（IV、无 keyed/derive）；不暴露内部字段/无序列化；不校验树形；1.8.0 发布说明称其被 `hazmat` 取代 |
| `hazmat`（1.8.0 起公开、有文档、无 feature gate；1.8.9 存在） | `HasherExt::{new_from_context_key, set_input_offset, finalize_non_root}`；`merge_subtrees_non_root`、`merge_subtrees_root`、`merge_subtrees_root_xof`、`left_subtree_len`、`max_subtree_len`、`hash_derive_key_context`；`Mode::{Hash, KeyedHash(&key), DeriveKeyMaterial(&ContextKey)}`；`ChainingValue = [u8; 32]`、`ContextKey` | 支持 hash/keyed/derive 三模式的分块/子树 CV 与合并；**无序列化 API**，无公开字段访问；要求调用者维护合法树形/对齐（`set_input_offset` 约束见 §1.5），文档警告错误合并会产出垃圾/破坏安全性质，并建议用 `blake3::hash` 与官方向量比对 |

- 1.8.0 发布说明（2025-03-31）：「The Rust crate now provides the `blake3::hazmat` module, which replaces the undocumented and now deprecated `blake3::guts` module. This is intended for advanced use cases like Bao and Iroh, which need to manipulate chunk and subtree "chaining values" directly.」
- **能否从分块 CV 合并树**：能，但需调用 `hazmat`（或已弃用的 `guts` 常规模式）原语并自己维护树形/下标/尾块信息；crate 不提供「输入叶 CV 列表自动合成根」的高层函数，也没有持久化/恢复接口。`guts` 只覆盖常规 hash 模式；`hazmat` 覆盖三模式。
- 所有被调查的 JS/WASM/N-API 包（§3）都不暴露分块 CV 或子树合并。

### 2.3 各实现的状态/可移植性对比

| 实现 | 分块 CV/合并 | 状态导出/恢复 | 跨实现可移植？ |
| --- | --- | --- | --- |
| Rust `blake3` 1.8.9 | 有（`hazmat`；`guts` 常规模式已弃用） | 无序列化 API；`Hasher` 仅内存 `Clone` | 无标准；需自建格式 |
| `hash-wasm` 4.13.0 | 无 | `IHasher.save() -> Uint8Array`、`load(state)`；探针在 256/1048-bit 配置均返回 1,916 B | **否**；文档明说仅兼容构建的 hash-wasm 可 load，状态「可能含输入明文」，load 失败抛异常；非公开语义 |
| `noble/hashes` 2.5.1 | 无 | 只有内存 `clone()`（拷贝状态对象/数组）；无字节导出/导入 API | **否**；运行时 JS 字段虽可见但为私有实现细节，不是契约 |
| `napi-rs/blake-hash` 1.4.0 | 无 | 无（只有 `reset()`） | — |
| `blake3-wasm` / `blake3` 3.0.0 | 无 | 无（只有 `dispose/reader`） | — |
| Node 24 `node:crypto` | 无 BLAKE3 | — | — |

### 2.4「可持久化」在规范意义上成立到什么程度

- **成立的部分**：BLAKE3 的分块 CV、父节点 CV 与树形都由确定的小字段输入决定；对 >1024 B 输入，保存有序叶 CV + 分块下标/总数（+ 模式/域参数）即可在无原文时重算出根散列（以及由根 Output 重算 XOF）；在固定位置上的原地编辑只需重算受影响分块与祖先；流式状态（chunk state + CV 栈）在算法上可恢复。
- **不成立/需要自定义的部分**：没有标准字节格式、版本协商或跨库状态格式；单块（≤1024 B）与空输入不能只靠叶 CV；CV 绑定分块下标，插入/删除会令后续 CV 失效；尾块追加需重算尾块 CV；从根散列无法反推叶 CV；状态/缓存若跨进程持久化，必须自带：算法与规范版本（BLAKE3 1KiB/64B 参数）、模式与密钥/context 处理（密钥是否落盘属安全问题）、分块大小、分块总数/总长度/尾长、叶 CV 顺序与编码（原始 32 B 小端还是 hex/base64）、是否包含中间子树 CV、校验方式（与直接散列/官方向量比对）、失效/重建策略（缺失/损坏/版本不匹配时重建）。
- **可移植边界**：只有算法输出（32 B 散列、131 B 等 XOF）与 32 B CV 字节值本身是跨实现可比的；内部状态（块缓冲、chunk state、CV 栈布局、hash-wasm 的 1,916 B 快照）没有跨实现约定。若未来要跨端共享持久化状态，需由本仓定义自有编码并用金标向量验收，不能直接依赖任一库的内部状态格式。

## 3. Node 24 与浏览器侧实现生态

### 3.1 Node 24 内置 `node:crypto`

- 本机 Node v24.22.3（Linux x64）实测：`crypto.getHashes().length = 81`，`includes('blake3') = false`；含 `blake2b-512`/`blake2b512`/`blake2s-256`/`blake2s256`；`crypto.createHash('blake3')` 抛出 `Digest method not supported`（无 code）。
- Node 24 文档（`https://nodejs.org/docs/latest-v24.x/api/crypto.html`）只提到 BLAKE2 MAC（`blake2bmac`/`blake2smac`）与由 `crypto.getHashes()` 查询 OpenSSL 支持的摘要，未列出 BLAKE3；本机 Node 内置 OpenSSL 3.5.9、CLI OpenSSL 3.5.10 的 `list -digest-algorithms` 只有 BLAKE2b512/BLAKE2s256。
- 结论（限 Node v24.22.3 默认构建）：内置 `node:crypto` 不能提供 BLAKE3，必须引入第三方原生/WASM/纯 JS 实现；且 Node 内置实现也不暴露 BLAKE3 树 CV 合并。

### 3.2 包名核实与生态总览

- `node-rs/blake3` 不存在：registry.npmjs.org 返回 404；`github.com/napi-rs/node-rs` 的 `packages/` 仅含 argon2、bcrypt、crc32、helper、jieba、jsonwebtoken、xxhash，无 blake3。票面举例中的 `node-rs/blake3` 不能选型；相似命名的真实包是 `napi-rs/blake-hash`（不同组织/维护者，见下）。
- 本次实际查到并核验的 BLAKE3 包：`napi-rs/blake-hash` 1.4.0、`@noble/hashes` 2.5.1、`hash-wasm` 4.13.0、`blake3` 3.0.0、`blake3-wasm` 3.0.0、`@c4312/blake3-native` 3.0.0、`@c4312/blake3-internal`（3.0.0 可用；2.1.7 缺失）。另有 npm 搜索发现的新包如 `blake3-jit@1.1.1`（2026-11-15，纯 JS + 运行时 WASM SIMD）未在本次核验，不纳入结论。

### 3.3 逐包事实（版本、许可、Node 24、预编译、API、状态）

#### 3.3.1 `napi-rs/blake-hash` 1.4.0（2026-06-15 发布）

- 许可 MIT；仓库 `github.com/Brooooooklyn/blake-hash`；描述「Node.js binding for BLAKE3-team/BLAKE3」，零 JS 运行时依赖；CJS 入口 `index.js` + `index.d.ts`；`engines.node = ">= 22"`，README 支持矩阵却列 Node 18/20/22/24（存在文档/元数据不一致；本次只在 Node 24.22.3 实测）。
- 原生 N-API 预编译：主包无 `install`/`postinstall` 脚本；14 个 `optionalDependencies` 平台包（darwin-x64/arm64、win32-x64/arm64/ia32-msvc、linux-x64-gnu/musl、linux-arm-gnueabihf、linux-arm64-gnu/musl、linux-ppc64-gnu、linux-s390x-gnu、freebsd-x64、android-arm64）。本机 linux-x64-gnu 平台包 tarball 599,322 B、解包 1,593,057 B，其中 `blake.linux-x64-gnu.node` 1,592,536 B；主包解包 33,380 B；安装后合计约 1.63 MB。`index.js` 在无原生绑定时还会尝试 `blake.wasi.cjs` 与 `napi-rs/blake-hash-wasm32-wasi`，但该 WASI 包在 npm registry 返回 404。
- API（`index.d.ts`）：`blake3(input) -> Buffer(32)`、`blake3UrlSafeBase64(input)`；`Blake3Hasher`：`new()`、静态 `newKeyed(key: Buffer 32)`、`newDeriveKey(context: string)`、`deriveKey(context, keyMaterial)`、`update`、`digest(format?)`、`digestBuffer()`、`digestStream/digestStreamBuffer`、`reset()`。**输出固定 32 B**（探针 `blake3(5000).length=32`、`digestBuffer().length=32`，原型只有 digest/digestBuffer/digestStream/digestStreamBuffer/reset/update）；**无 XOF 长度参数、无 reader、无分块 CV/树合并、无状态导出/恢复**。
- Node 24 实测：CJS `require` 与 ESM 命名 `import` 均可；35 组官方向量的 32 B 前缀 `hash/keyed_hash/derive_key` 35/35 全匹配（含 `deriveKey` 函数与 `Blake3Hasher.newDeriveKey`）；5000 B 分两次 `update` 与一次性相等。
- 浏览器：不可用（原生 N-API，`index.js` 依赖 `node:fs`/`child_process` 等 Node 能力，无 browser 入口）。

#### 3.3.2 `blake3` 3.0.0 与 `blake3-wasm` 3.0.0（均 2022-10-09 发布，MIT，`engines.node >= 16`）

- 上游仓库 `github.com/connor4312/blake3`（非 archived，最后 push 2023-02-28，16 个 open issues；GitHub 标签有 v3.0.0 与 v2.1.7）。`blake3` 是包装包（解包 8,551 B，tarball 2,550 B），有 `index.cjs`/`index.mjs`/`browser.mjs` 与 `postinstall: node set-node-module.cjs`：postinstall 尝试 `require('@c4312/blake3-native')`，成功则把入口改成导出原生包，否则改写为导出 `blake3-wasm`（会原地改写 `node_modules` 内自身文件）。`browser` 入口直接 re-export `blake3-wasm`。
- **全新安装失败（2026-12-26 实测，npmjs registry）**：
  - `npm install blake3-wasm@3.0.0` → exit 1，`ETARGET No matching version found for @c4312/blake3-internal@2.1.7`（registry 上该包只有 3.0.0；`/2.1.7` 返回 404）。
  - `npm install blake3@3.0.0` → exit 1，`ETARGET No matching version found for blake3-wasm@2.1.7`（registry 上 blake3-wasm 只有 2.1.5 与 3.0.0）。
  - `npm install @c4312/blake3-native@3.0.0` → exit 1，同样缺 `c4312/blake3-internal@2.1.7`（`/2.1.7` 返回 404）。
  - 上游 `changelog.md` 3.0.0 节记录了 2.1.7 于 2021-11-10 修复发布失败，但 2026-12-26 的 registry 已无该版本；无法核实缺失原因（可能被撤包/发布事故），只能按现状记录。
- **在 overrides 下可运行**：以 `overrides: {"@c4312/blake3-internal":"3.0.0","blake3-wasm":"3.0.0"}` 且 `--omit=optional` 安装后，`blake3-wasm` 与 `blake3` 均解析到同一 `blake3-wasm` 3.0.0 模块。必须先 `await load()`，否则抛 `Make sure to await blake3.load() before trying to use any functions`（与 changelog「all consumers must await blake3.load()」一致；上游 README 的 Quickstart 未 await load，存在文档不一致）。`load()` 后：`hash/keyedHash/deriveKey(input, {length})` 支持任意长度输出；`createHash/createKeyed/createDeriveKey` 可流式 `update/digest({length})`；`hasher.reader()` 支持按位置读 XOF；经探针验证 35 组官方向量的 hash/keyed/derive 131 B XOF、流式与 reader 皆 35/35 匹配。无分块 CV/合并/状态导出 API。
- **`blake3-wasm` 3.0.0 体积与浏览器**：解包 193,535 B（tarball 43,040 B）；`dist/wasm/blake3.wasm` 43,943 B（gzip 11,719 B），Node 胶水 `dist/wasm/blake3.js` 18,128 B，浏览器 ESM 胶水 `esm/wasm/blake3.mjs` 17,819 B；浏览器入口 `esm/browser/index` 通过 `import.meta.url` 定位 `blake3.wasm` 并走 `fetch` + `WebAssembly.instantiateStreaming`（Node 胶水用 `fs`）；未在真实浏览器运行，但入口声明存在且 ESM 胶水有 web 分支。`blake3-wasm` 发布包自身无 README 文件（tarball 中未见）。
- **`@c4312/blake3-native` 3.0.0**：MIT，tarball 106,053 B，含 `binding.gyp`、`c/`（官方 BLAKE3 C 源码 + 汇编）、`src/native.cc`、JS/类型；无预编译 `.node`（不是 optional 平台包）；依赖 `node-addon-api ^5.0.0` + 缺失的 internal 2.1.7；需要 node-gyp 工具链在安装后编译；changelog 称「native module built post-download with node-gyp… automatically falls back to wasm if node-gyp building fails」，且编译需要 node-gyp 依赖。类型面同样带 `load()`、`createHash/createKeyed/createDeriveKey`、`IHasher.digest({length})`/`reader()`（XOF）。本次未尝试编译（依赖缺失 + 研究范围不落地）。
- Node 24 兼容性：`engines >= 16`；在 overrides 后于 Node 24.22.3 实测通过向量；但未经官方 3.0.0 发布后的维护验证（最后 push 2023-02）。浏览器原生包不可用；wasm 包浏览器可用性仅静态核对，未实跑。

#### 3.3.3 `hash-wasm` 4.13.0（2026-11-07 发布）

- MIT；零运行时依赖；UMD `main: dist/index.umd.js`、ESM `module: dist/index.esm.js`、类型 `dist/lib/index.d.ts`；`engines` 未声明；README 声明支持浏览器（Chrome 57+/Safari 11+/Firefox 53+/Edge 16+，不支持 IE）、Node.js 8+、Deno；WASM 模块以 base64 内嵌在 JS 中（无需外部 wasm 文件/链接）。
- API：`blake3(data, bits?, key?) -> Promise<string>`（十六进制字符串，默认 256 bit；bits 可设任意 8 的倍数，探针用 1048 bit/131 B 验证 XOF）；`createBLAKE3(bits?, key?) -> Promise<IHasher>`，`IHasher` 有 `init/update/digest('hex'|'binary')/save()/load(state)/blockSize/digestSize`。**无 derive_key/context API**（导出仅 `blake3`、`createBLAKE3`、`blake2b/2s` 及对应 create）；**无分块 CV/合并/状态长度参数以外的 XOF 状态**。
- Node 24 实测：CJS `require('hash-wasm')` 与 ESM `import` 均可；官方 35 组向量 hash/keyed 131 B 全匹配（35/35）；无 derive_key 可测。
- 状态：`save()` 返回 `Uint8Array`（实测 256-bit 与 1048-bit 配置均为 1,916 B），只能在 `init()` 后、`digest()` 前调用（digest 后调用报错 `save() can only be called after init() and before digest()`）；新实例 `load(state)` 不需要先 `init()`，可继续 `update` 并得到与一次性相同的结果（hash 与 keyed 均验证）；文档明确状态兼容性仅限兼容版本的 hash-wasm，可能包含明文输入，需按输入同等级保护。
- 体积（bundle）：整包解包 1,802,642 B（128 文件，含全部算法与源码）；单算法 `dist/blake3.umd.min.js` 21,722 B / gzip 9,684 B；esbuild 0.28.2 `--bundle --minify --format=esm --platform=browser` 仅引用 `blake3` 产出 21,439 B / gzip 9,639 B，输出无 `node:*` 引用。Node 加载（粗略探针）：import 约 3.9 ms；首次 `blake3()` 含 WASM 初始化约 1.6–5.0 ms；第二次 ~0.03 ms。

#### 3.3.4 `noble/hashes` 2.5.1（2026-12-18 发布）

- MIT；零依赖；`type: module`（ESM），`exports` 提供子路径 `./blake3.js`（需子路径导入以利打包/摇树）；`engines.node >= 20.19.0`；`sideEffects: false`；纯 JS，支持 Node 与浏览器（README 声明支持小端，实验性大端）。README 的安全审计为 1.0.0 版（2022-01，Cure53），并非针对 2.5.1 的审计声明；2.5.0 起有 OSS 扫描声明。
- API：`blake3(data, { dkLen?, key?, context? }) -> Uint8Array`（`key` 32 B；`context` 为调用方编码的字节；`key`/`context` 互斥；默认 dkLen=32；dkLen 分配输出有限制 <2^29 字节，超大输出用 `xofInto`）；`blake3.create(opts?)` 返回 `_BLAKE3`，公开 `update/digest/digestInto/xof/xofInto/clone/destroy`（继承自公共基类）；支持 hash/keyed/derive、流式、XOF；内部对 ≤1 KiB 且无选项的输入有一次性快路径（`b3HashChunk`）。源码私有字段 `chunkPos/chunksDone/state/stack/...` 在运行时 JS 对象上可见，但不是导出契约；**无字节状态序列化**，`clone()` 仅内存复制（探针验证 clone 两路延伸散列正确）。
- Node 24 实测：ESM `import` 与 CJS `require('@noble/hashes/blake3.js')` 均可（Node 24 支持 require ESM）；35 组官方向量 hash/keyed/derive 131 B XOF、默认 32 B、流式、xof 全部 35/35 匹配。
- 体积：整包解包 933,720 B（60 文件）；单文件 `blake3.js` 23,945 B（gzip 6,761 B），其依赖文件合计（未摇树）113,229 B / gzip 28,990 B；esbuild 0.28.2 仅引用 `blake3` 的浏览器 min ESM bundle 12,062 B / gzip 4,590 B，无 `node:*` 引用。Node 加载（粗略探针）：import 约 5.0–5.6 ms；首次 1024 B 散列约 0.45 ms。

#### 3.3.5 Node 24 `node:crypto` 汇总

见 §3.1：不支持 BLAKE3（0 依赖、内置、但无算法服务）。Node 内置仅 BLAKE2b512/BLAKE2s256。

### 3.4 包体积、加载/启动成本与模块形态对比（粗略探针，非基准）

| 实现 | 版本/日期 | 许可 | 模块形态 | Node 24 实测 | 浏览器 | 预编译/安装 | 分块 CV/合并/状态 | 浏览器 bundle/体积（实测） | 粗略加载/首次调用 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `napi-rs/blake-hash` | 1.4.0 / 2026-06-15 | MIT | CJS（ESM 可命名 import） | 原生预编译包可用，35/35 向量（32 B 前缀） | 无 | linux-x64-gnu 等 14 个预编译平台包；无 postinstall | 无/无/无（仅 reset） | 不吃 JS bundle；.node 1.59 MB 未压缩；平台 tarball 599 KB | require ~3.9–4.8 ms；首次 hash ~0.03 ms |
| `noble/hashes` | 2.5.1 / 2026-12-18 | MIT | 纯 ESM（type module；Node 24 require 可用） | 可用，35/35 全模式/XOF/流式 | 可用（纯 JS，无 node:*） | 无原生 | 无/无/仅内存 clone | 仅 blake3 bundle 12,062 B / gzip 4,590 B；整包 933,720 B | import ~5.0–5.6 ms；首次 hash ~0.45 ms |
| `hash-wasm` | 4.13.0 / 2026-11-07 | MIT | UMD + ESM（package 无 `type`） | 可用，35/35 hash/keyed 131 B | 可用（内嵌 base64 WASM） | 无原生 | 无/无/不透明 save-load（1,916 B） | blake3 bundle 21,439 B / gzip 9,639 B；UMD 21,722 B/gzip 9,684 B；整包 1,802,642 B | import ~3.9 ms；首次调用含 WASM init ~1.6–5.0 ms；第二次 ~0.03 ms |
| `blake3-wasm` | 3.0.0 / 2022-10-09 | MIT | CJS + ESM（node/browser 分包）；需 `await load()` | 全新安装失败；overrides 后可用，35/35 全模式/XOF/流式/reader | 浏览器入口存在，未实跑 | WASM 随包；无原生构建；依赖 pin 破损 | 无/无/无 | wasm 43,943 B / gzip 11,719 B；解包 193,535 B；tarball 43,040 B | import ~5.3–5.8 ms；`load()` ~1.1–2.9 ms；首次 hash ~0.8–1.2 ms（overrides 环境） |
| `blake3`（包装） | 3.0.0 / 2022-10-09 | MIT | CJS + ESM + browser field；postinstall 改写入口 | 全新安装失败；overrides 后等于 blake3-wasm | 浏览器经 browser.mjs 转发 blake3-wasm | 可选 native 2.1.7 缺失；native 3.0.0 需 node-gyp 编译 | 无/无/无 | 自身 8,551 B；其余同 blake3-wasm | 同 blake3-wasm（overrides） |
| `c4312/blake3-native` | 3.0.0 / 2022-10-09 | MIT | CJS/ESM 类型；node-gyp 原生 | 未编译（依赖缺失） | 无 | tarball 无预编译 .node；现场编译 | 无/无/无（类型含 XOF 长度/reader） | 需工具链 | 未测 |
| Node `node:crypto` | Node 24.22.3 | Node | 内置 | 无 BLAKE3 | 不可用 | 内置 | 无 | 0 | 内置 |

探针说明：时间均为单机冷进程 `performance.now()` 三次运行的粗略值（AMD Ryzen 9 7945HX，Linux x64，Node 24.22.3，未预热/未控制频率/未测大文件），只用于比较数量级，**不是基准**；正式性能口径留给 #250/实现票。加载失败路径（如未 `load()`）与 wasm 初始化设计（`hash-wasm` 首次调用异步初始化；`blake3-wasm` 显式 `await load()`；原生包 require 时 dlopen/加载 .node）会直接影响启动成本口径。

## 4. 跨端位一致（bit-consistent）

### 4.1 官方测试向量与本次验证

- 官方 `test_vectors/test_vectors.json`（tag 1.8.9）：35 个输入长度（0,1,2,3,4,5,6,7,8,63,64,65,127,128,129,1023,1024,1025,2048,2049,3072,3073,4096,4097,5120,5121,6144,6145,7168,7169,8192,8193,16384,31744,102400）；输入按 `i % 251` 填充；key 为 32 字节 ASCII `whats the Elvish word for friend`；context 字符串为 `BLAKE3 2019-12-27 16:29:52 test vectors context`；每例给出 hash、keyed_hash、derive_key 三个 **131 B（262 hex）** 扩展输出，并声明前 32 B 应等于默认长度输出。仓库另有 `test_vectors/cross_test.sh`（跨测试脚本，不含实现清单）。
- 本次核对结果（全部在 Node 24.22.3 Linux x64；Rust 1.8.9 为 release 构建探针）：

| 实现 | hash | keyed_hash | derive_key | XOF/流式/其他 |
| --- | --- | --- | --- | --- |
| Rust `blake3` 1.8.9 | 35/35（131 B） | 35/35（131 B） | 35/35（131 B） | default 32 B 前缀、131 B XOF 35/35；3 分块 composition 与 direct 相等 |
| `noble/hashes` 2.5.1 | 35/35（131 B） | 35/35（131 B） | 35/35（131 B） | default32 35/35；stream 35/35；xof 35/35 |
| `hash-wasm` 4.13.0 | 35/35（131 B） | 35/35（131 B） | 无 API | 流式 save/load 另测一致 |
| `napi-rs/blake-hash` 1.4.0 | 35/35（32 B 前缀） | 35/35（32 B 前缀） | 35/35（32 B 前缀，含 deriveKey 函数） | stream 一致；无 XOF 输出接口 |
| `blake3-wasm` 3.0.0（overrides 安装） | 35/35（131 B） | 35/35（131 B） | 35/35（131 B） | stream 35/35；reader 35/35；需 `await load()` |
| Node `node:crypto` 24.22.3 | 无 BLAKE3 | 无 | 无 | — |

- 边界抽查（0/1/64/1024/1025/2049/31744 B）跨三个直接实现输出一致；未发现不一致。
- **未验证范围**：跨 OS/架构（仅 Linux x64；s390x 等大端、Windows/macOS/arm 未跑）、跨 Node 版本、真实浏览器（Chromium/Firefox/Safari）、超过 100 KiB 的大文件/多线程/SIMD 路径；**分块 CV 字节值只由 Rust 1.8.9 探针产出并与 Rust 自身 direct hash 核对，其他实现不暴露 CV，未做跨实现 CV 字节金标比对**（实现票需补）。

### 4.2 由分块 CV 合成根与直接哈希的等价条件与差异

见 §1.6。核心要点重复：
- 等价条件：>1024 B；叶 CV 为正确下标、正确模式/域参数、非根（无 ROOT，尾块 block_len 正确）；按规范树形合并；父节点 counter=0/block_len=64/PARENT；ROOT 只在根压缩一次；XOF 从根状态按输出块 counter 递增。
- 典型差异：用一次性分块散列（每块带 ROOT）作叶 CV 会错；同内容不同下标 CV 不同；单块/空输入不能只用 CV；树形/块数或尾长错误会错；模式/key/context 不一致会错；XOF 输出长度不做域分离（协议需固定长度/编码，不能靠 BLAKE3 区分长度）。

### 4.3 实现间/版本间/平台间的一致性风险点

1. **ROOT 标志位置**：一次性分块散列带 ROOT，不可当叶 CV；根父节点忘加 ROOT 或给非根父节点加 ROOT 都会产生不同结果。
2. **counter 语义**：分块 counter=分块下标（不是块序号），父节点 counter=0，XOF 根输出 counter=输出块序号；把分块 CV 设为默认 counter=0 后复用会导致位置 0 之外全部错误；插入/删除改变下标。
3. **树形与尾块**：树形由分块数决定（左子树为严格小于 k 的最大 2 的幂）；尾块 `block_len`、零填充、恰好 64/1024 整数倍时的满块处理、空输入 `block_len=0`、1024/1025 边界；分块 count 与总长混淆会错。
4. **模式/域分离**：hash/keyed/derive_key 的 key words 与标志不同；derive_key 两阶段（context 阶段用 IV+DERIVE_KEY_CONTEXT，material 阶段用 context key+DERIVE_KEY_MATERIAL）；key 为 32 B；模式不写入 32 B 散列本身，ETag/持久化格式必须携带模式或用域分离区分。
5. **XOF**：只在根上、counter 从 0 起、64 B 输出块小端拼接、截断最后一块；短输出是长输出前缀（无长度域分离）；若协议对 ETag 长度/编码不固定，可能把不同长度输出当成同一种表示；`napi-rs/blake-hash` 无 XOF、`hash-wasm` 无 derive_key，跨库 API 能力差异可能导致降级/替换时悄悄改变语义。
6. **版本与供应链**：`blake3`/`blake3-wasm` 3.0.0 自 2022 年未更新且当前 npm 全新安装 ETARGET（缺 2.1.7 pin）；用 overrides/lockfile 虽能跑通向量，仍属未修复供应链风险；`blake3` postinstall 改写自身文件；`c4312/blake3-native` 需现场编译；`hash-wasm` 的 save 状态绑定版本；`noble/hashes` 2.5.1 的字段为私有实现细节；本次未验证各版本历史版本间回归（官方向量是最小防线）。
7. **平台/端**：只测 Linux x64 小端 Node 24；s390x 等大端平台、ARM/Windows/macOS 预编译二进制、WASM SIMD 与标量分支、不同 JS 引擎、真实浏览器打包器对 wasm URL/`import.meta.url` 的处理均需验收测试；块大小/内存/GC 差异不改变正确性但影响行为。
8. **验收建议（事实输入）**：将官方 35 组向量（含 131 B XOF 三模式）、上述边界长度、流式 vs 一次性、composition == direct（>1024 B 全边界）、单块/空输入拒绝或特殊路径、模式/key/context 负例、跨端金标对比纳入实现票测试；对分块 CV 字节值定义自有金标向量（官方向量不直接给 CV）。

## 5. 对下游裁决的直接输入

### 5.1 范围与消费者（#244）

- BLAKE3 只定义算法与输出；「分块 ETag / 组装 ETag」的语义（强弱校验器、编码、作用域）不是 BLAKE3 规范内容，需 #245/#243 裁决。
- 本仓若选择「分块散列 → 组装散列」，必须区分两种分块值：① 一次性分块散列（位置无关、带 ROOT、**不能**参与 BLAKE3 树合成）；② 分块叶 CV（可参与合成，但绑定分块下标、**不是**位置无关的内容 ID）。同一 32 B 值无法同时满足「位置无关内容 ID」与「标准 BLAKE3 树叶 CV」；若要位置无关 chunk ID 又要组装 ETag，要么分别存储两种值/另定映射（如按位置加盐或序列化时带索引），要么改变组装构造（超出标准 BLAKE3 树，需另行证明/验收）。
- 现有读面令牌是 revision 语义、不做内容哈希（ADR-0014；研究 #243 覆盖现状）；BLAKE3 能提供内容散列，但是否改读面语义属 #244/#245 决策，且 BLAKE3 不改变 HTTP 条件请求/ETag 强弱规则。
- 消费者若包括浏览器端（无 `node:*`）：可用的纯 JS/WASM BLAKE3 包（`noble/hashes`、`hash-wasm`、条件可用的 `blake3-wasm`）均不暴露分块 CV/合并；要在浏览器做「从分块 CV 合成」需自建 WASM（如 Rust `hazmat` 编译）或自行实现压缩/树原语。

### 5.2 分块模型、组装散列输入与双 ETag 语义（#245）

- 组成组散列（>1024 B）所需输入清单见 §1.5：有序非根叶 CV（含正确 counter/尾长/填充/模式标志）+ 分块数（树形）+ 模式/域 key；父节点参数固定；ROOT 仅在根；单块（≤1024 B）需尾块状态或根输出，不能只存 CV；空输入单列。
- 分块粒度为规范 1 KiB 时，位置绑定是 BLAKE3 设计（§8.4 Chunk Counter 明确以 chunk index 区分 CV 以阻止内容复用优化）；自定义资源级分块若再对每个资源块做 BLAKE3 树，需明确「资源块一次散列」与「叶 CV」的区分与树形；非对齐长度规则见 §1.5。
- XOF 前缀性质与无长度域分离意味着双 ETag 的编码、长度（例如固定 16/32 B 或 hex 长度）、模式/域参数需协议层固定并纳入版本；BLAKE3 本身不区分不同输出长度的域。
- 强弱 ETag、`If-None-Match`/304、`If-Match` 等 HTTP 语义由 RFC/本仓裁决决定，本调研只给算法事实：相同输入+模式+长度 => 相同字节；不同实现/平台理论上应产生相同字节，但本次仅验证 Linux x64 Node 24 的已测向量。

### 5.3 持久化、失效重建、增量更新与位一致验收（#247）

- 可持久化内容与边界见 §2.4：非根叶 CV（按位置索引）+ 分块数/尾长/总长 + 模式/域参数 + 算法版本；>1024 B 可用叶 CV 合成根；单块根需额外保存最后块/根输出或原文；空输入特判；插入/删除会令右侧位置 CV 全部失效（规范 §7.3 明确指出），原地编辑只影响被改分块及祖先，追加时单块根转多块需重算分块 0 非根 CV。
- 无现成跨实现持久化格式：Rust crate 无序列化；`hash-wasm` save/load 仅同库兼容构建且可能含明文；`noble/hashes` 仅内存 clone；其他包无状态接口。持久化方案与格式由本仓定义（版本、字节序、编码、校验、缺失/损坏/版本不匹配重建策略）。
- 位一致验收最小集：官方 35 组向量（三模式、131 B XOF）、0/1/63/64/65/1023/1024/1025/2048/2049/3072/3073/4096/4097/102400 B、流式与一次性、composition==direct（>1024 B 各树边界）、单块/空输入路径、keyed/derive、模式/上下文负例、跨端（至少 Node 与浏览器实际运行环境、目标 OS/arch）金标比对；分块 CV 需自建金标；本调研未完成跨平台/真实浏览器验证，不能替代实现票验收。

### 5.4 实现形态、运行环境与启动加载成本（#248）

- Node 24 内置 `node:crypto` 无 BLAKE3（§3.1）；`node-rs/blake3` 不存在（§3.2），不能按票面示例选型。现代原生选择是 `napi-rs/blake-hash` 1.4.0：Node 24 Linux x64 预编译可用、MIT、无 postinstall、14 平台预编译、体积约 1.6 MB（linux-x64-gnu），但 API 仅 32 B 输出（无 XOF、无分块 CV/合并/持久化），且 `engines >=22` 与 README Node 18–24 矩阵不一致；无浏览器。
- 官方算法能力最完整的是 Rust `blake3` 1.8.9 `hazmat`（三模式 CV/合并/XOF 原语），但需要 N-API/WASM 桥接或自写绑定才能进入本仓 Node/浏览器；现成 JS/WASM/原生包均未暴露分块 CV 合并。`guts` 已弃用（仅常规模式），不应作为新设计依据。
- 浏览器无 `node:*` 约束下，可用的现成包只有纯 JS/内嵌 WASM 路线：`noble/hashes` 2.5.1（全功能 API、derive_key、XOF、流式；纯 JS 无原生；bundle ~12 KB/gzip 4.6 KB）、`hash-wasm` 4.13.0（WASM、hash/keyed/XOF/流式/不透明 save-load，无 derive_key；bundle ~21 KB/gzip 9.6 KB）、`blake3-wasm` 3.0.0（有浏览器入口与 43.9 KB wasm，但当前安装破损、需 `await load()`、依赖 overrides；未实跑浏览器）。原生包（`napi-rs/blake-hash`）不可用于浏览器。
- 启动/加载成本口径：`noble/hashes`/`napi-rs/blake-hash` import/require 约 4–6 ms，首次 hash 分别约 0.45 ms / 0.03 ms；`hash-wasm` 首次调用含 WASM 初始化约 1.6–5.0 ms，后续 ~0.03 ms；`blake3-wasm` 需显式 `await load()`（~1.1–2.9 ms）且 import ~5 ms；均非正式基准（§3.4）。若要求启动时不加载，需要按需加载/懒加载策略并在实现票实测。
- 发布/打包影响：`noble/hashes` ESM 子路径、`hash-wasm` UMD/ESM 无 `exports` map（整包 1.8 MB 解包，但按算法文件可拆/摇树）、`blake3-wasm` 需 wasm 资产与异步 load（对宿主/浏览器构建的 wasm 资产处理需验证）、`napi-rs/blake-hash` 需携带平台原生包（14 个 optional 平台依赖，安装体积/BOM/平台匹配需治理；无 postinstall）；`blake3` 的 postinstall 改写自身文件不可取。

### 5.5 性能目标、内存与大文件与测试证据口径（#250）

- 本调研不做正式基准；§3.4 仅提供包体积、wasm 大小与单机冷进程粗略时间（非可复现性能结论），不能作为吞吐/首包预算证据。需要实现票按固定硬件/Node 版本/输入（如 1 KiB、1 MiB、大文件流式、多 chunk 合成、缓存命中）与基线（直接哈希、现有 ETag 计算、无 BLAKE3 方案）建立可复现基准。
- 内存口径需覆盖：WASM 实例/线性内存、hash-wasm save 状态（1,916 B 实测）、`noble/hashes` 堆对象与拷贝/流式 chunk、原生 addon 常驻内存、大文件是否流式（各库均提供流式 API；大小与峰值内存未测）、多 chunk 树/缓存持久化条目规模（每叶 32 B 起 + 元数据）。
- 数据来源与测试口径建议把官方向量、边界长度、composition==direct、跨端对比、错误/降级路径（缺包、加载失败、版本不匹配）纳入证据清单；「位一致」验收必须包含实际目标端运行结果，不能以 §4.1 单机结果代替。

## 6. 未决问题与无法核实事项

- 真实浏览器（DSH 浏览器翼、Chromium/Firefox/Safari）运行与打包：未执行；`blake3-wasm` 的 wasm URL/fetch/打包器处理、`noble/hashes`/`hash-wasm` 在浏览器翼的启动成本与 bundle 集成需实验。
- 跨 OS/架构/Node 版本位一致：未执行；尤其大端 s390x、ARM、Windows/macOS 预编译包；`napi-rs/blake-hash` 各平台预编译未逐一核验；`noble/hashes` 大端支持为 README 所述实验性。
- 跨实现分块 CV 金标：未比对（其他库不暴露 CV）；需用 `hazmat` 生成 CV 金标并在目标实现上复算。
- 上游 `blake3`/`blake3-wasm` pinned 2.1.7 缺失的原因、是否会有修复发布；overrides 方案的长期维护风险未评估。
- `c4312/blake3-native` 的 node-gyp 编译成功性/产物兼容性未测试（依赖缺失，未编译）。
- `hash-wasm` save 状态格式、跨版本兼容策略、明文包含范围与安全边界只有文档声明；未做版本间实验。
- `napi-rs/blake-hash` 的 README（Node 18–24）与 `engines >=22` 不一致；WASI fallback 包 404；未测非 Linux-x64 平台。
- 大输入（>100 KiB/100 MB/多 GB）、多线程/并行、SIMD 特性差异与内存峰值未测；未做正式性能基准。
- 其他新包（如 `blake3-jit`）未纳入本次调查。
- HTTP ETag 强弱语义、`W/`、编码与 If-Match/If-None-Match 的协议约束不在本票（BLAKE3 规范不涉及）；由 #243/#245 研究/裁决。
- 本调研未定义也不建议本票直接决定持久化格式、ETag 线格式或实现选型；这些属于下游裁决票。

## 7. LSP 使用与限制

- 按仓库 AGENTS.md 与 `.agents/rules/lsp-userguide.md` 要求，本任务先尝试当前会话只读 LSP 工具：
  - `lsp_symbols({ query: "blake3" })` → ToolCallError：`no LSP server is configured for this file type — add an entry to the lsp-actions servers table, or register an LSP provider on ctx.lsp`。
  - `lsp_symbols({ query: "blake3", file_path: ".agents/worktrees/research/blake3-chunk-composition/src/dsh/host/wire.ts" })` 与同文件 `lsp_symbols({ file_path: ... })` → ToolCallError：`no LSP server is configured for files with the ".ts" extension`。
- 因此本会话 LSP 不可用（当前环境未配置 LSP server）；未进行 LSP 符号/诊断/补全/签名/内联提示查询，也没有 TS/TSX 改动需要诊断基线。Markdown 文档与外部下载的 Rust/JS/Markdown 源码本来也不在 LSP 覆盖内；按 lsp-userguide 第五节声明限制后降级为 `read`/`grep` 直接阅读一手源码、规范与包 tarball，并用本机最小探针验证行为。LSP 不可用期间不把 grep/源码阅读结果表述为 LSP 语义结论；本仓验证以 `pnpm run check` / pre-commit 钩子（静态守卫 + typecheck + vitest）为准（本次仅新增冻结研究文档，按仓库规则执行 worktree 依赖同步与提交钩子）。

## 8. 一手来源清单（访问日期 2026-12-26 UTC）

规范与官方实现：
- BLAKE3 规范 TeX 源（BLAKE3-specs `master`，commit `ac784c9f22a48327782f042ec2f4d8126b3b1744`）：`https://github.com/BLAKE3-team/BLAKE3-specs/blob/master/blake3.tex`（PDF：`https://github.com/BLAKE3-team/BLAKE3-specs/blob/master/blake3.pdf`）；本稿依据 §2.1 树形、§2.2 压缩、§2.3 模式、§2.4 分块、§2.5 父节点、§2.6 XOF、§5.1 增量、§7.3 增量更新、§8.4 Chunk Counter。
- BLAKE3 官方仓库 tag `1.8.9`（commit `3d2992d47ca48a023da9f20dd458d1dadc3ab895`）：
  - 参考实现：`https://github.com/BLAKE3-team/BLAKE3/blob/1.8.9/reference_impl/reference_impl.rs`
  - Rust crate 源码：`https://github.com/BLAKE3-team/BLAKE3/blob/1.8.9/src/lib.rs`、`src/guts.rs`、`src/hazmat.rs`、`Cargo.toml`
  - 官方测试向量：`https://github.com/BLAKE3-team/BLAKE3/blob/1.8.9/test_vectors/test_vectors.json`；跨测试脚本 `https://github.com/BLAKE3-team/BLAKE3/blob/1.8.9/test_vectors/cross_test.sh`
  - 1.8.0 发布说明（hazmat 取代 guts）：`https://github.com/BLAKE3-team/BLAKE3/releases/tag/1.8.0`
  - crates.io 元数据（最新 1.8.9，2026-12-01）：`https://crates.io/api/v1/crates/blake3`

npm registry / 包源码与文档：
- `https://registry.npmjs.org/@napi-rs%2fblake-hash`（1.4.0，2026-06-15）；平台包 `https://registry.npmjs.org/@napi-rs%2fblake-hash-linux-x64-gnu`；tarball `https://registry.npmjs.org/@napi-rs/blake-hash/-/blake-hash-1.4.0.tgz`、`https://registry.npmjs.org/@napi-rs/blake-hash-linux-x64-gnu/-/blake-hash-linux-x64-gnu-1.4.0.tgz`；仓库 `https://github.com/Brooooooklyn/blake-hash`
- `https://registry.npmjs.org/@noble%2fhashes`（2.5.1，2026-12-18）；tarball `https://registry.npmjs.org/@noble/hashes/-/hashes-2.5.1.tgz`（含 `src/blake3.ts`、`blake3.d.ts`、`README.md`、`package.json`）
- `https://registry.npmjs.org/hash-wasm`（4.13.0，2026-11-07）；tarball `https://registry.npmjs.org/hash-wasm/-/hash-wasm-4.13.0.tgz`（含 `README.md`、`dist/lib/blake3.d.ts`、`dist/lib/WASMInterface.d.ts`、`dist/blake3.umd.min.js`）
- `https://registry.npmjs.org/blake3-wasm`（3.0.0，2022-10-09；版本仅 2.1.5/3.0.0；`/blake3-wasm/2.1.7` 404）；tarball `https://registry.npmjs.org/blake3-wasm/-/blake3-wasm-3.0.0.tgz`
- `https://registry.npmjs.org/blake3`（3.0.0，2022-10-09；`package.json` 依赖 `blake3-wasm@2.1.7` 与 optional `c4312/blake3-native@2.1.7`）；tarball `https://registry.npmjs.org/blake3/-/blake3-3.0.0.tgz`
- `https://registry.npmjs.org/@c4312%2fblake3-internal`（仅 3.0.0；`/2.1.7` 404；tarball `https://registry.npmjs.org/@c4312/blake3-internal/-/blake3-internal-3.0.0.tgz`）
- `https://registry.npmjs.org/@c4312%2fblake3-native`（3.0.0，2022-10-09；`/2.1.7` 404；tarball `https://registry.npmjs.org/@c4312/blake3-native/-/blake3-native-3.0.0.tgz`）
- `https://github.com/connor4312/blake3`（`readme.md`、`changelog.md`、仓库 API；最后 push 2023-02-28）；`https://registry.npmjs.org/@node-rs%2fblake3` 404；`https://github.com/napi-rs/node-rs` 的 `packages/` 清单无 blake3
- npm 搜索发现但未核验：`https://registry.npmjs.org/-/v1/search?text=blake3`（含 `blake3-jit@1.1.1`，2026-11-15）

Node 24：
- Node v24 crypto 文档：`https://nodejs.org/docs/latest-v24.x/api/crypto.html`（未列 BLAKE3，仅 BLAKE2 MAC；`getHashes()` 查询说明）
- 本机运行时探针：Node v24.22.3，`crypto.getHashes()`、`crypto.createHash('blake3')`、`process.versions.openssl`=3.5.9、OpenSSL CLI 3.5.10 `list -digest-algorithms`

本仓：
- `docs/README.md`（研究记录目录与冻结快照规则：只链接目录、不逐篇登记，不参与链接/锚点扫描与基线）；
- `.agents/rules/lsp-userguide.md`（LSP 使用与限制记录要求）；
- `docs/agents/harness-facts.md`（工具链/沙箱与 LSP/vendor 章节；worktree 依赖与 vendor 约束）。

## 9. 探针命令与原始输出摘录（非基准）

探针均在隔离 worktree 下未入库临时目录 `.tmp-research/`（已被 `.tmp*/` 忽略）中进行；未把任何实现或基准脚本提交到仓库。以下为可复现的命令与关键原始输出摘录：

1. **Rust 1.8.9 向量与结构探针**：在临时目录创建仅依赖 `blake3 = "=1.8.9"` 的 Cargo 项目，`CARGO_HOME`/`CARGO_TARGET_DIR` 都放在 worktree 内（不使用全局 store），`cargo run --quiet --release` 输出：
   - `chunk0_cv 5c9e654411e393d1f4bec710ccd5bc5669ab177d610a0eb691fcfee92fb4e8b1`
   - `oneshot_chunk0_hash 42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7`
   - `chunk0_cv_eq_oneshot false`；`chunk0_bytes_at_index1_cv 2726742c…`；`cv_position_sensitive true`
   - `full_hash_3chunks 8ce9f408…` = `composed_root_3chunks 8ce9f408…`；`3chunk_compose_matches true`
   - `fold n=0/1/1023/1024 cannot_compose_from_leaf_cv_alone`；`fold n=1025/2048/2049/3072/3073/4096/4097/5120/6144/8192/16384/31744/102400 matches=true`
   - `keyed_compose_matches true`；`xof_compose_matches_len100 true`；`empty_finalize_non_root_panics true`；`unaligned_offset_panics true`；`subtree_over_max_panics true`；`set_input_offset_with_finalize_panics true`；`leaf_cv_chunk0_independent_of_total_len true`
   - `guts_chunkstate_index1_nonroot_matches_hazmat true`；`guts_chunkstate_root_matches_blake3_hash true`；`guts_parent_cv_matches_hazmat true`
   - 比较脚本：`vectors_checked 35 ok 35 bad 0`（hash/keyed/derive 各 131 B 及默认 32 B 前缀）
2. **Node 包探针**（`noble/hashes` 2.5.1、`hash-wasm` 4.13.0、`napi-rs/blake-hash` 1.4.0 安装于临时 npm 目录，cache 在 worktree 内）：`node probe.mjs` 输出：
   - `vector cases: 35 { noble: {hash:35,keyed:35,derive:35,default32:35,stream:35,xof:35}, hw: {hash:35,keyed:35}, napi: {hash:35,keyed:35,derive:35,deriveKeyFn:35} }`；`mismatches: 0 []`
   - 边界抽查 `EDGE 0 / 1 / 64 / 1024 / 1025 / 2049 / 31744` 三实现输出一致
   - `noble_clone_matches true true`；`noble_has_state_serialization` 输出的对象只含内部字段名（`IV,S,state,stack,chunkPos,chunksDone…`），无状态序列化 API
   - `hw_state_len 1916`；`hw_save_load_matches true`；`hw_load_without_init_matches true`；`hw_keyed_save_load_matches true`；`hw_save_after_digest_err save() can only be called after init() and before digest()`
   - `napi_stream_matches true`；`napi_blake3_len 32 isBuffer true`；`napi_digest_buffer_len 32`；napi 原型 `digest,digestBuffer,digestStream,digestStreamBuffer,reset,update,constructor`
3. **`blake3-wasm` / `blake3` overrides 探针**：安装 `blake3-wasm@3.0.0`、`blake3@3.0.0`，`overrides {"@c4312/blake3-internal":"3.0.0","blake3-wasm":"3.0.0"}`、`--omit=optional`；未 load 调用报错 `Make sure to await blake3.load() before trying to use any functions`；`await bw.load()` 后 `blake3-wasm vector counts { hash: 35, keyed: 35, derive: 35, stream: 35, reader: 35 } errs [] 0`；`b3_hash_2049 … true`。
4. **全新安装失败证据**：在空目录分别 `npm install --cache <worktree>/.tmp-research/npm-cache --no-audit --no-fund --package-lock=false blake3-wasm@3.0.0` 等；退出码 1，错误分别为 `ETARGET No matching version found for @c4312/blake3-internal@2.1.7`、`…blake3-wasm@2.1.7`、`…@c4312/blake3-internal@2.1.7`；直接 fetch `registry.npmjs.org/blake3-wasm/2.1.7`、`@c4312/blake3-internal/2.1.7`、`@c4312/blake3-native/2.1.7`、`@node-rs/blake3` 均 HTTP 404。
5. **体积与打包**：`gzip -9c` 与 `wc -c` 测得：`noble blake3.js 23,945 B / gzip 6,761 B`、`blake3 闭包未摇树 113,229 B / 28,990 B`；`esbuild 0.28.2 --bundle --minify --format=esm --platform=browser` 仅 blake3：`noble 12,062 B / 4,590 B`、`hash-wasm 21,439 B / 9,639 B`（`grep -c 'node:'` 均为 0）；`hash-wasm blake3.umd.min.js 21,722 B / 9,684 B`；`blake3-wasm blake3.wasm 43,943 B / gzip 11,719 B`、`esm/wasm/blake3.mjs 17,819 B`、`dist/wasm/blake3.js 18,128 B`；`napi-rs` 平台包 linux-x64-gnu tarball 599,322 B、解包 1,593,057 B、`.node` 1,592,536 B；主包解包 33,380 B；整包解包 noble 933,720 B、hash-wasm 1,802,642 B、blake3-wasm 193,535 B。
6. **粗略加载/首次调用**（三次独立冷进程 `performance.now()`，ms）：
   - noble：import 5.603 / 5.169 / 5.043，firstHash 0.456 / 0.446 / 0.447
   - hash-wasm：import 3.861 / 3.907 / 3.877，firstCall 4.969 / 2.030 / 1.636，secondCall 0.029 / 0.030 / 0.027
   - napi-rs：require 4.588 / 4.801 / 3.859，firstHash 0.029 / 0.035 / 0.029
   - blake3-wasm（overrides）：import 5.810 / 5.357 / 5.324，`load()` 1.196 / 1.145 / 2.906，firstHash 0.761 / 1.065 / 1.171
   - 明确声明：以上不是基准，仅为库行为验证的一小部分；不用于性能目标论证。
7. **模块形态实测**：Node 24.22.3 下 `require('@noble/hashes/blake3.js')`、`require('hash-wasm')`、`import { blake3 } from '@napi-rs/blake-hash'`、`import { createBLAKE3 } from 'hash-wasm'` 均成功；Node 24 内置 `crypto.getHashes()` 无 blake3、`createHash('blake3')` 抛错。
