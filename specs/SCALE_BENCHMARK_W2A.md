# W2a Track S2：扩容拆雷 II 的基准与增量（D15 (a)–(f)）

> 证据等级：**脚本**。所有数字来自 `apps/residents/scripts/bench-scale.mjs` /
> `bench-scale-grid.mjs`（无模型、无网络、脚本化居民回合）与 `node --cpu-prof`，是同机同配置
> 下的实测，不是真实运行结论，不写进 `SOCIETY_STATUS.md` 的“真实运行”列。
>
> - 修前基线：`EnglandLobster/w2a-wave0 @ 1cb494a9` 的工作树（等于 W1 终局 `68a27ef0` 的扩容
>   行为；W1 数字见 `specs/SCALE_BENCHMARK_W1_DELTA.md`）。
> - 修后：本 Track 的分支 `EnglandLobster/w2a-track-s2` 的提交（完整报告在
>   `/tmp/opencode/w2a-track-s2-report.md`）。
> - **S2-Part2**（§9）：修前 `EnglandLobster/w2a-integrate @ 34da985e`（S2-Part1 + K/G/B/P/H/C/U/V
>   合入后），修后 `EnglandLobster/w2a-track-s2-part2`；同一条命令加 `--seeded-ids`，修前/修后
>   **同时**跑（成对），报告在 `/tmp/opencode/w2a-s2-part2-report.md`。
> - 机器：AMD Ryzen 7 8745H（16 核 / 28 GiB，共享机）、Linux、Node v24.19.0。
> - 网格命令：`VITEST_MAX_WORKERS=1 nice -n 19 node scripts/bench-scale-grid.mjs --counts
10,100,300,1000 --days 1 --profile town-v2 --life [--group-commit]`；每个规模一个独立进程，
>   堆上限 6,144 MB；`--group-commit` 只影响修后（修前没有该策略键）。
> - 所有基准单进程、`nice -n 19`、RSS < 4 GiB；3,000 人是受控单次，单独报告。

## 0. 这一 Track 改了什么（按 D15 顺序）

| 步骤 | 改动                                                                                                                                                                                                                                                                                                  | 位置                                                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a)  | 修前 N=1,000 一次 `--cpu-prof` 剖析，拆出 fsync、规范序列化、解析、apply、整表复制占比                                                                                                                                                                                                                | 本文 §1                                                                                                                                                         |
| (b)  | **单次权威 apply**：reducer 中按 JSON 文本比较记录的地方换成**规范比较器**（键序无关）；提交只有一个规范形态，被接受的规范文本直接应用，不再做多余的序列化往返（见 §8 对“预览态晋升”的偏离说明）                                                                                                      | `journal.appendSealed`、`state.ts`、`materials/events.ts`、`premises/state.ts`、`society/governance.ts`、`commerce/model.ts`、`world/productiveCompensation.ts` |
| (c)  | **序列化一次**：一次规范序列化同时产出日志行、哈希链输入与回执（`sealCommit`）                                                                                                                                                                                                                        | `jsonCommitments.ts`、`journal.appendSealed`                                                                                                                    |
| (d)  | **组提交** `journal-group-commit-v1`（默认关闭）：一次时间推进与一个工具调用窗口内的提交合并一次 fsync；回执只在组落盘后发出；新镇在 manifest 记 `journalPolicy`，旧镇逐提交字节不变；崩溃注入测试证明只丢未确认尾记录                                                                                | `journal.runInCommitGroup`、`runtime.advanceTime/finishTurn/runInCommitGroup`、`manifest.ts`、`types.ts`、`runProfile.ts`                                       |
| (e)  | **compaction 谓词预检：实现后回退**。只比较世界切片的谓词会接受旧检查拒绝的 compaction 形态，事件数与日志字节随之变化（N=100：166,089 vs 168,072 事件、171.5 vs 172.9 MB）；换成“世界 + 非世界切片”的等价谓词则要再做一次全状态 apply，4× 慢于旧检查。字节门优先，回退到原试探 apply；证据与取舍见 §5 | —（回退）                                                                                                                                                       |
| (f)  | **整表复制拆除（S2-Part2 已落地）**：提交级草稿、journal 谱系（`turns`/`memories` 接受后原地写）、线性推进与批内草稿；状态仍是普通对象，日志与快照字节不变。S2-Part1 当时未落地的理由见 §5，落地方式与证据见 §9                                                                                       | `sim-core/tableDraft.ts`、`state.ts`、`journal.ts`、`worldEventBatch.ts`、`timeSettlement.ts` 等（§9.2）                                                        |

日志字节与快照格式都未变（`snapshotJson` 未改）；实时态与重放态规范相等
（`liveStateIsReplayState.test.ts`）。

## 1. (a) 修前 N=1,000 剖析

样本：N=1,000、`--days 1 --profile town-v2 --life --breakdown`、`node --expose-gc --cpu-prof`
（进程总采样 2,818.0 s：全日引擎 + 创世重放 + 夹具；剖析器本身有开销，因此本节的**占比**是
结论，绝对秒数只作量级）。同一次运行：引擎 1,803 s、推进均值 6,245 ms、创世重放 982 s、
提交 149,810、事件 1,619,116、journal 1,648.3 MB、maxRSS 1,739 MB。该次运行与并行测试共享
机器，且带 `--cpu-prof`，所以**不**作为“修前”计时基线；计时基线用 W1 同机记录
（引擎 1,292.59 s、推进均值 4,408.79 ms、创世重放 902.26 s）。

复现：`node --expose-gc --cpu-prof --cpu-prof-dir <dir> scripts/bench-scale.mjs --count 1000
--days 1 --profile town-v2 --life --breakdown`，再 `node scripts/analyze-cpuprof.mjs

<dir>/CPU.*.cpuprofile`。V8 self time 拆分（按函数与所属热路径归档）：

| 类别                                   |                                                  占比 | 说明                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **整表复制**（`cowRecord` 的对象展开） |                                            **34.27%** | 每提交/每推进步把 `agents`、`moodByAgent`、`activityTimeByAgent`、presence 等按居民分的整表浅拷贝一次；提交数 ∝ N，因此 O(N)·提交数                                                                                                                                                           |
| apply 管线中的领域计算（内联）         |                                                ~48.5% | 其中 `applyElapsedStudyEvent` 24.72%（主要来自创世重放时逐事件复制 study 会话表）、`derivePresenceAfter` 5.53%、`writable`（回合表）4.15%、`applyWorldEventUnobserved` 2.09%、`applyResidentRestEvent` 1.38%、`turnIdsOf` 1.22%、`retireFinishedSessions` 0.96%、`appendExperiences` 0.95% 等 |
| GC                                     |                                                 4.88% | 大表频繁浅拷贝的副产物                                                                                                                                                                                                                                                                        |
| **fsync**                              |                                   **3.54%**（99.8 s） | 每提交一次，与 N 无关但提交数 ∝ N                                                                                                                                                                                                                                                             |
| **规范序列化 + SHA-256**               | **3.26%**（`stableJson` 2.80% + `hash.update` 0.32%） | 修前每提交做 3 次完整序列化：`digest(body)`、日志行 `stableJson(record)`、回执 `stableJson(record.result)`；另有 1 次整提交 `JSON.parse`                                                                                                                                                      |
| **JSON 解析**                          |                           **<0.1%**（未进入采样前列） | 原生 `JSON.parse` 每提交一次；占比小，但不是零成本                                                                                                                                                                                                                                            |
| `applyOpenSocietyEffects` 入口自身     |                                                 0.51% | 其余 apply 成本被内联到上面的领域 reducer                                                                                                                                                                                                                                                     |

结论：**整表复制是第一位**（34.27%），高于 fsync（3.54%）与序列化（3.26%）之和的 5 倍；
这正是 W1 报告预测的“每提交一次整表拷贝”结构。D15(f) 的触发条件成立（见 §5）。

## 2. 前后对比（N = 10 / 100 / 300 / 1,000，1 模拟日）

**共享机警告**：本机同时有其它 Track 的构建/测试在跑（`load average` 在 3–6 之间波动），所以
秒数只能读成量级，不能读成精确加速比。下面的“今日成对”也不是同一负载下的成对；W1 记录（同一
机器、更早的会话）给的是另一个参照点。

今日成对（A/B）：

|     N |         修前引擎秒（今日） | 修后引擎秒（组提交） | 修后/修前 | 修前推进均值 | 修后推进均值 |
| ----: | -------------------------: | -------------------: | --------: | -----------: | -----------: |
|   300 |                     143.15 |                96.42 |     1.48× |    387.65 ms |    325.74 ms |
| 1,000 | 1,469.91（`--no-genesis`） |             1,468.51 |     1.00× |  5,007.65 ms |  5,365.55 ms |

W1 同机历史记录作参照：N=300 引擎 113.18 s、N=1,000 引擎 1,292.59 s、推进均值 4,408.79 ms、
创世重放 902.26 s。**结论只到“没有稳定的结构性提速”**：N=300 的 1.48× 与负载差异同量级，
N=1,000 的同日成对是 1.00×。与 (a) 的剖析一致：占 34% 的整表复制没有拆掉（§5），(b)–(d)
只动序列化、fsync 与少量比较，量级本来就只有几个百分点。

修后网格（`--group-commit`，1 模拟日，含创世重放）：

|     N |   引擎秒 |    推进均值 | 创世重放 s |    提交 |          事件 |  journal MB | fsyncs | 提交/fsync | heap 峰值 / maxRSS MB |
| ----: | -------: | ----------: | ---------: | ------: | ------------: | ----------: | -----: | ---------: | --------------------: |
|    10 |     2.98 |    11.10 ms |       0.86 |   2,332 |        19,520 |        21.6 |    361 |        6.5 |              85 / 301 |
|   100 |    19.47 |    65.61 ms |       8.95 |  16,087 |       168,072 |       172.9 |    436 |       36.9 |             244 / 488 |
|   300 |    96.42 |   325.74 ms |      77.90 |  45,798 |       493,830 |       504.6 |    446 |      102.7 |             399 / 714 |
| 1,000 | 1,468.51 | 5,365.55 ms |   1,168.51 | 149,810 | **1,619,116** | **1,648.3** |    474 |  **316.1** |           319 / 1,815 |

- **提交数、事件数、journal 字节与修前逐项相同**（N=1,000：149,810 / 1,619,116 / 1,648.3 MB；
  N=100：16,087 / 168,072 / 172.9 MB）。这是回退 (e) 之后的结果；带 (e) 的试跑会少 1.2% 事件。
- **fsync 次数下降 316×**（149,810 → 474），超过 10× 门槛。
- **规模门槛未达成**：引擎/推进/创世重放的提速远低于 2.5×/2.5×/2×。原因见 §5。
- 大镇拟合（N≥100，引擎）：指数 **1.2966**、log-r² 0.936。数字上 ≤1.3，但 r² 低、且 N=1,000
  的成对比较没有提速，因此**不作为门槛达成的证据**，只按实测记录。提交/日志字节的指数为
  0.90/0.94，与 W1 的 0.969/0.979 同量级。

## 3. fsync 次数与组提交

`journal-group-commit-v1` 只在**新镇**的 manifest 写入（`journalPolicy`），旧镇（含全部历史夹具与
镇 F/G）不隐式升级，逐提交 `fsync` 的调用序列、日志字节与崩溃窗口不变。

同一提交流上的对照：N=300 逐提交 45,798 次 → 组提交 446 次（**102.7×**）；N=1,000：
149,810 次 → 474 次（**316.1×**）；N=100：16,087 → 436（36.9×）；N=10：2,332 → 361（6.5×）。
回执在组落盘后才返回（`advanceTime`、`finishTurn` 与调用方显式 `runInCommitGroup` 的窗口；
窗口内的结果只是暂定值）。

## 4. 大镇拟合与受控 N = 3,000

> **S2-Part2 更新**：受控 N = 3,000 全日（含创世重放）已完成，见 §9.7。

拟合见 §2（引擎指数 1.2966 / r² 0.936，只作实测记录）。**受控 N = 3,000 全日（含创世重放）
本次未完成**：共享机同时承载其它 Track 的构建/测试（load 3–6），N=1,000 单次已约 25 分钟
引擎 + 19 分钟创世重放；N=3,000 的受控单次日（引擎 + 重放）预计 3 小时以上，超出本会话可占用
的机器时间。不编造，也不把 W1 的 3,000 人 **半天、跳过重放** 数据当成本 Track 的“全日”数据：
W1 的受控数字仍是 `specs/SCALE_BENCHMARK_W1_DELTA.md` §3 的 0.5 模拟日、4,091.84 s 引擎、
5,273 MB maxRSS。

## 5. (e) 与 (f) 的判定：热路径仍在，两项结构改动未落地

> **S2-Part2 更新**：(f) 已在 S2-Part2 落地，且没有触碰下面三条约束（状态仍是普通对象、无嵌套
> 分块、已提交状态在 apply 期间从不被写），见 §9.3。本节保留 S2-Part1 当时的判定记录。(e) 仍按
> 下文回退，未改。

剖析（§1）显示整表复制是第一位成本（34.27%），所以 D15(f) 的触发条件成立；本 Track **没有**
把分块写时复制落地，原因是一条比性能更硬的约束：

1. 状态里的按居民分表（`agents`、`moodByAgent`、`activityTimeByAgent`、presence 等）不只是被
   reducer 读写的普通对象，它们被 `structuredClone` 当作**值**整体克隆：`canonicalWorldComposition.ts`
   克隆世界投影，`canonical*` 工具与十余个端到端测试克隆整个 `OpenSocietyState`。`structuredClone`
   拒绝 Proxy 与任何非普通对象，所以“分块 + 扁平视图”的外壳会让这条已有契约在运行期抛错。
2. 若改成嵌套分块对象，`world.agents[id]` 的读取方式、`Object.keys/entries`、`JSON.stringify`、
   `structuredClone` 与快照字节都会变；这与 D15(f) 自己要求的“序列化展平、快照字节逐字节不变”
   冲突，也不是本 Track 的独占范围能改的表示契约。
3. 原地写 + 撤销日志（in-place apply with undo）能到 O(变更数)，但会破坏“预览态不污染已提交态”
   与 `balanceOfPayments` 的 before/after 事实来源，超出 D15 允许的改动。

因此本 Track 如实把“分块 COW”列为**未交付项**：它有明确的触发证据、明确的阻塞点（状态表示契约
由跨 Track 的 `structuredClone` 与快照字节钉住），需要一次带表示版本迁移的独立决定。已交付的
(b)–(d) 不动状态形状，日志与快照字节保持不变。

**(e) compaction 谓词预检：也列为未交付（实现后回退）。** 实测两种更便宜的谓词都不满足
“接受集不变”：

1. 只重放世界事件、只比较世界与边界流：N=100 的 1 模拟日里，compaction 被接受得更多
   （事件 166,089 vs 168,072，journal 171.5 vs 172.9 MB），因为旧检查比较的是整个
   `OpenSocietyState`（含非世界切片，且 `working` 是按 cadence 分批 apply 的）。回退后事件数与
   日志字节与修前逐项相同。
2. 世界谓词 + 对非世界 effects 再做一次 apply（复刻旧接受集）：结果正确，但那个镇的
   `w1RuntimeEntry` 用例从 6.5 s 变成 ~35 s，说明“预检”反而比它替换的试探 apply 更贵。

结论：compaction 的接受集是由“整 society 状态试探 apply”定义的既有语义，任何更便宜的谓词都会
改变接受的形态；字节门（提交数、事件数、日志字节不变）优先，所以回退。要真正省掉这次 apply，
需要把 compaction 的接受条件变成显式的、版本化的契约（例如只允许 `settleAtEnd` 一种形态，并把
`working` 改为合并 apply），那是跨 Track 的语义变更。

## 6. 零漂移与崩溃注入证据

- 历史夹具（`v0HistoricalTown`、`v0TablePins`、`v0FoundingGolden`）、镇 F/G 夹具、金样镇 v2：
  日志字节不变；实时态与创世重放态规范相等（`liveStateIsReplayState.test.ts` 用 `stableJson` 比较）。
- `journalGroupCommit.test.ts`：一个组一次 fsync；组内回执可被重放读回同一值；关闭策略时逐提交
  一次 fsync 且写入的提交体逐项相同（哈希链因 manifest 不同而不同，这是新镇与旧镇的 manifest
  差异，不是格式差异）；崩溃（记录被截断）只丢未确认尾记录，已确认组与更早提交全部保留，恢复后
  状态摘要等于该记录之前的摘要。
- `residentProductsOff.test.ts` 的 `state`/`journalRecords` 双摘要仍与历史钉住值一致：修后代码在
  特性关闭的镇上，状态与日志记录与修前逐字节相同。

## 7. 偏离 D15 字面的两处，与理由

1. **“被接受的预览态直接晋升为新状态”没有落地。** 试过：让 `journal` 直接应用调用方构造的提交
   （`applyOpenSocietyCommit(current, record)`，不走任何序列化）。结果 `residentProductsOff.test.ts`
   的两个历史钉住摘要都变了（状态与日志记录），而该镇所有相关特性都是关闭的。说明记录的插入顺序
   不止影响“按 JSON 文本比较”的那几处：事件文本被引用进经历、以及若干求和/遍历会读到键序。
   因此正确且字节不变的形态是**每个提交只有一个规范序列化，应用它的同一份规范文本**：仍然解析一次，
   但不再有第二次序列化、也没有“代码序状态”这种第二形态。`fsync` 与组提交的收益不依赖这一步。
2. **(e) 谓词预检与 (f) 分块 COW 未落地**（§5）：前者会改变 compaction 接受集（事件/字节变化），
   后者被 `structuredClone` 与快照字节钉住；两项都需要跨 Track 的语义/表示版本变更。

## 8. 真实限制

> **S2-Part2 更新**：下面第一条里的“S2 门槛未达成”已由 §9 的成对网格改写：引擎/推进/创世重放
> 三条门槛与 N=3,000 全日见 §9.5–§9.7；大镇口径的拟合指数仍略高于 1.3（§9.6）。

- 共享机负载 3–6，所有秒数只作量级；只有“提交/事件/日志字节逐项相同”“fsync 316×”“S2 门槛
  未达成”这三条是稳的。N=3,000 全日含创世重放未完成（§4）。
- 剖析覆盖整个进程（引擎 + 创世重放 + 夹具），所以 `applyElapsedStudyEvent` 的 24.72% 主要是
  重放路径；引擎单独的热路径份额会不同。没有把占比当成引擎独占份额。
- 证据等级“脚本”：没有模型、没有真实社会行为；不外推为真实运行结论。

## 9. S2-Part2：拆掉整表复制与重复 apply（D15(f) 落地）

> 修前：`EnglandLobster/w2a-integrate @ 34da985e`（S2-Part1 + K/G/B/P/H/C/U/V 合入后）。修后：
> `EnglandLobster/w2a-track-s2-part2`。证据等级仍是**脚本**。

### 9.1 剖析给出的真实结构（为什么 70% 是复制）

S2 §1 的剖析里“整表复制 34%”与“apply 内 study/presence/turns/rest 复制 ~36%”不是两件事，而是
同一个结构的两面：

1. **有序提交每个包一个草稿。** town-v2 的时间推进带 `effectOrder`（有序程序效果），
   `applyOrderedProgramEffects` 把每个事件当成一个包，逐包调 `applyUnorderedSocietyEffects`，而
   后者每次自开一个 `projectionDraft`。一次推进有 O(N) 个事件，每个包首次写 `agents`、
   `activityTimeByAgent`、`moodByAgent`、study/rest 会话表时都整表复制一次：**每次推进
   O(N²)**。剖析里 `cowRecord ← updateAgent` 19%、`cowRecord ← study` 13% 主要来自这里。
2. **study 一个事件做三次 apply。** `elapsedStudyEffects` 与 `studyAccountingTransactions`
   为了“校验”各调一次 `applyElapsedStudyEvent`，每次都 `{...activeByActor}`、
   `{...sessions}`：一个 study 事件 6–7 次 O(N) 复制，`applyElapsedStudyEvent` 自身 24.7%。
3. **每个包都扫全镇。** `derivePresenceAfter` 每包遍历全部在途 `transitByAgent`（5.5%）；
   `applyOrderedProgramEffects` 每次 apply 都给每个包算一次效果承诺 SHA-256（只有程序执行才用得
   到）；中断检测每次提交都把全部居民按 `localeCompare` 排序两遍。
4. **每次提交的 O(N) 表。** `turns`（每居民两条）几乎每次提交都变，`writable` 整表复制 4.2% +
   `turnIdsOf` 重建索引 1.2%；`memories` 同理。
5. **两处“线性链”没有复用自己的复制。** `withWritableTables` 文档说“首次复制后加入本推进的
   owned 集合”，代码却只加入了草稿——每一步推进又整表复制一次；compaction 的
   `settleBeforeDependents` 逐事件 `applyWorldEvent`，不开草稿，每个事件整表复制一次；时间推进
   决策里的读模型折叠（`events.reduce(applyWorldEvent, …)` 与 `WorldEventBatch` 的整投影事件）
   同样不开草稿。

### 9.2 改了什么（全部不改状态形状、键序、日志与快照字节）

| 改动                                                                                                                                                                                                                                                                                                                                       | 位置                                                                                                             | 复杂度变化                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **提交级草稿**：一次 `applyOpenSocietyEffects`/`applyOpenSocietyCommit` 只建一个草稿，有序包、`worldSequenceThrough` 包裹与收尾元数据共用；草稿只在世界事件循环内对 reducer 可见，包与包之间的校验/预览仍按旧方式复制                                                                                                                      | `state.ts`（`applyEffectsInDraft`）、`sim-core/tableDraft.ts`（`createProjectionDraft`/`withProjectionDraft`）   | 每推进 O(N²) → O(N + 事件)              |
| 草稿原语下沉到 `sim-core`，`world/projectionDraft.ts` 原路径重导出；**身份索引登记** `registerTableIndex`：草稿原地写某表时从所有登记的 `WeakMap` 索引里逐出该表（会话 `byActor`、占用、教育分数与资格、地域、产线、上下文、附近、住房屋顶等身份索引）                                                                                     | `sim-core/tableDraft.ts`、各索引模块                                                                             | 原地写后索引永不过期                    |
| study/rest 归约器：校验与构造拆开（`assertElapsedStudyEvent`），`elapsedStudyEffects` 只校验；会话表与 `activeByActor` 走 `cowRecord`；世界归约器把唯一一次 apply 挪到所有读“事件前会话表”的校验之后                                                                                                                                       | `society/elapsedStudy.ts`、`residentRest.ts`、`sessionRetention.ts`、`world/projectionReducers/residentStudy.ts` | 每事件 6–7 次 O(N) → 每提交 ≤1 次       |
| presence：在途行程只读本提交 `AgentLocationChanged` 涉及的人，且在世界事件应用**之前**读（草稿可能原地写行程表）                                                                                                                                                                                                                           | `nearby/nearbyIndex.ts`（`presenceTransitsBefore`）                                                              | 每包 O(在途) → O(本包事件)              |
| 效果承诺 SHA-256 惰性计算：只有程序执行需要时才算，值不变                                                                                                                                                                                                                                                                                  | `programTransactionReplay.ts`                                                                                    | 每包一次哈希 → 0                        |
| **提交谱系 `CommitLineage`**（独占可变 + 接受/丢弃）：journal 的已提交链（重放与实时）把 `turns`、`memories` 两张表跨提交原地写；一次提交只**记录**改动，journal 在提交被接受（写盘成功）后 `accept` 才写入，被拒则 `discard`，表逐键（含键序）不变；`turns` 的按居民索引随写更新                                                          | `state.ts`、`journal.ts`（`replay`/`appendSealed`/`verifyFromGenesis`）                                          | 每提交 O(N) → O(改动条数)               |
| 线性推进链复用自己的复制（`withWritableTables` 下的新副本加入 owned 集合，实现文档原意）                                                                                                                                                                                                                                                   | `sim-core/tableDraft.ts`                                                                                         | 每步 O(N) → 每推进 O(N)                 |
| compaction `settleBeforeDependents` 的“记录链”开一个专属草稿（只在本链 apply 时可见，不影响 `truth` 批与对比）；若某事件在链上失败，用已记录事件从已提交世界重建链再结算，保证与旧逐事件复制逐值相同                                                                                                                                       | `timeSettlement.ts`                                                                                              | 每事件 O(N) → 每推进 O(N)               |
| `WorldEventBatch` 的整投影事件在没有外层提交草稿时共用**每次 `apply` 调用一个**草稿（调用结束即弃，较早返回的投影不会被之后的调用改写；窄化写仍用批自己的 owned 表）；compaction 的 `truth` 批只在 `done` 时被读，用 `draftUntilDone` 让草稿活到 `done`；时间推进决策里的两处 `events.reduce(applyWorldEvent, …)` 读模型也放进一个自有草稿 | `world/worldEventBatch.ts`、`world/handlers/timeAdvance.ts`、`timeSettlement.ts`                                 | 每事件 O(N) → 每次调用 O(N)             |
| 中断检测先筛后排：`body-threshold` 只看生理记录对象变化了的人，`daily-reflection` 先判定到点的人，再按原比较器排序；输出与顺序不变                                                                                                                                                                                                         | `interrupts/sources.ts`                                                                                          | 每次提交 O(N log N) → O(N) + O(k log k) |

**契约变化（唯一一条，已写进 `journal.state` 与 `CommitLineage` 文档）**：被 journal 取代的旧
状态对象与新状态共享 `turns`、`memories` 两张表，读者应从当前 `journal.state` 读，不要跨提交持有
旧状态去读这两张表。审计：运行时、居民 CLI、分区执行、观测都按调用时的 `runtime.state` 读；
观测历史、指标与离线重放有自己的链，不传谱系，仍逐提交复制。其它所有表仍是“提交首写复制”，已
提交状态在 apply 期间从不被写。

### 9.3 为什么不再需要 Proxy/分块（回应 §5）

§5 的三个阻塞点都没有被绕开，而是不再相关：状态仍是普通对象（`structuredClone`、
`JSON.stringify`、快照字节不变）；没有嵌套分块；“原地写 + 撤销”只用在两处——提交内的草稿（已提交
状态从不被写，被拒的提交丢掉草稿即可），以及 journal 谱系的 `turns`/`memories`（改动**延迟到接受时
才写**，被拒时什么也没写，所以不需要会改变键序的撤销）。`balanceOfPayments` 的 before/after 只读
世界对象上的 `moneySupply` 标量，世界对象每个事件都是新对象，不受原地写影响。

### 9.4 零漂移证据

- **成对逐字节比较**（新增 `bench-scale.mjs --seeded-ids`：请求 ID 用计数器代替 `randomUUID`，
  两个构建跑同一条命令即提交同一个 journal）：N = 10 / 100 / 300 / 1,000 的修前/修后
  `journal` 链头哈希（哈希链覆盖每个提交字节）、状态 `digest`、状态 `JSON.stringify` 的 SHA-256
  （含键序，即快照字节）、创世重放后状态的 JSON SHA-256 **全部相同**（表见 §9.5）；
  修后 `--verify`（`verifyFromGenesis`，谱系重放 + 快照比较）在 N=10/100/300（最终构建）与
  N=1,000（最终构建前一版，链头哈希相同）通过。
- 新增 `commitDraftLineage.test.ts`：脚本化 town-v2 life 小镇（有序效果、study、rest、移动、
  消息、回合）写出的真实 journal，按三种方式应用并比 `snapshotJson`（含键序）：逐提交写时复制链
  （且断言每次提交前的状态未被写）、journal 谱系链、旧的“每包一个草稿”形态；三者与实时态完全
  相同；谱系的 `discard` 让共享表逐字节不变。新增 `sim-core/tableDraft.test.ts` 覆盖草稿复用、
  非激活草稿、索引逐出、线性推进 owned 集合。
- 既有钉住测试全部通过：`v0TablePins`、`v0HistoricalTown`、`v0FoundingGolden`、
  `residentProductsOff`、`liveStateIsReplayState`、`projectionDraftEquivalence`、
  `journalGroupCommit`（组提交与崩溃注入）、`w1Applier`、`timeSettlement`、
  `timeAdvanceOutcome`、K/G/B/P/H/C/U/V 金样镇重放。

### 9.5 成对网格（修前 `34da985e` vs 修后，同一命令，同时运行）

命令：`node scripts/bench-scale-grid.mjs --counts <N> --single 0 --days 1 --profile town-v2
--group-commit --seeded-ids`（life 默认开），每个 N 修前与修后**同时**各起一个独立进程（16 核机器，
各占一核），等两者都结束再跑下一个 N；整体 `nice -n 19`、堆上限 6,144 MB。最后一组（下表）运行
期间另有受控 N=3,000（§9.7）与其它 Track 在跑，`loadavg` 3.2–4.4（18:26–19:14 每分钟采样）。

|     N | 修前引擎 s | 修后引擎 s |      倍率 | 修前推进均值 ms | 修后推进均值 ms |      倍率 | 修前创世重放 s | 修后创世重放 s |      倍率 |
| ----: | ---------: | ---------: | --------: | --------------: | --------------: | --------: | -------------: | -------------: | --------: |
|    10 |       3.19 |       2.98 | **1.07×** |           11.87 |           10.59 | **1.12×** |           0.91 |           0.78 | **1.18×** |
|   100 |      21.64 |      16.86 | **1.28×** |           72.16 |           52.27 | **1.38×** |           8.96 |           4.82 | **1.86×** |
|   300 |     104.85 |      53.49 | **1.96×** |          349.72 |          151.35 | **2.31×** |          60.73 |          16.20 | **3.75×** |
| 1,000 |   1,522.60 |     374.63 | **4.06×** |        5,594.13 |          762.35 | **7.34×** |       1,089.21 |         139.59 | **7.80×** |

逐字节一致（每格修前 = 修后；创世重放态 = 实时态）：

|     N |    提交 |      事件 |  journal 字节 | fsyncs | journal 链头哈希    | 状态 JSON SHA-256   | 创世重放 JSON SHA-256 |
| ----: | ------: | --------: | ------------: | -----: | ------------------- | ------------------- | --------------------- |
|    10 |   2,332 |    19,520 |    21,617,622 |    361 | `449776ad1152a200…` | `734b3257322cbbb7…` | `734b3257322cbbb7…`   |
|   100 |  16,087 |   168,072 |   172,885,260 |    436 | `92f780297ab4d419…` | `71f8a5ec8b3f3d33…` | `71f8a5ec8b3f3d33…`   |
|   300 |  45,798 |   493,830 |   504,589,733 |    446 | `06e3c79a54a66306…` | `4337f81f4a9cec5a…` | `4337f81f4a9cec5a…`   |
| 1,000 | 149,810 | 1,619,116 | 1,648,301,765 |    474 | `93bd6c75c67787cd…` | `38efb5c498936d53…` | `38efb5c498936d53…`   |

提交数、事件数、journal 字节、fsync 次数与 S2-Part1 网格（§2）逐项相同。

- 另一组成对（同一方法，修后是本分支中间构建 `b588cbd9`，load 1.4–4.2）：N=1,000 引擎
  1,481.42 → 389.51 s（3.80×）、推进均值 5,448.38 → 912.03 ms（5.97×）、创世重放
  1,262.63 → 121.96 s（10.35×）；N=300 105.80 → 52.83 s（2.00×）。两组同量级。
- 单独跑（无并发对照，load 1.5–3）：修后 N=1,000 引擎 316.27 s、推进均值 761.54 ms、创世重放
  95.54 s、`verifyFromGenesis` 101.7 s，链头哈希同上。
- 对照 RFC §10 的 W1 参照（引擎 1,292.59 s、推进 4,408.79 ms、重放 902.26 s）：修后（上表）
  3.45× / 5.78× / 6.46×；对照同时运行的修前：4.06× / 7.34× / 7.80×。**引擎 ≥2.5×（≤520 s）、
  推进 ≥2.5×、创世重放 ≥2× 三条都达成**；N=10–300 不回退（1.07×–1.96×）；fsync 316× 不变。
- 内存：修后 N=1,000 heap 峰值 397.6 MB（修前 477.0）、maxRSS 2,063.5 MB（修前 1,768.5；同时运行，
  页缓存与 GC 时机不同，只作量级）。

### 9.6 拟合指数（引擎秒对 N 的 log-log 最小二乘）

| 口径                                                            |   修前（同时运行） |                   修后 |
| --------------------------------------------------------------- | -----------------: | ---------------------: |
| 全部 4 点（N=10–1,000；S2-Part1 §2 报告的 1.2966 就是这个口径） | 1.2912（r² 0.940） | **1.0171**（r² 0.963） |
| 大镇 N ≥ 100（`fitsLarge`）                                     | 1.8533（r² 0.985） | **1.3510**（r² 0.986） |

推进均值的大镇指数 1.8960 → 1.1668，创世重放 2.0897 → 1.4672。按 S2-Part1 用过的口径（全部点），
指数 ≤ 1.3 达成；按更严格的大镇口径是 1.35，**略高于 1.3，如实记录为未达成**。剩下的超线性项是
“每提交一次的首写复制”（见 §9.8），提交数本身 ∝ N^0.90。

### 9.7 受控 N = 3,000 全日（含创世重放）

命令：`node --expose-gc scripts/bench-scale.mjs --count 3000 --capacity 3000 --days 1 --profile
town-v2 --life --group-commit --seeded-ids`，`nice -n 19`、堆上限 10,240 MB、修后最终构建；**与 §9.5
的成对网格和 §9.8 的剖析同时运行**（18:26–19:27，loadavg 2.1–6.6），不是安静机器上的单次。

| 项                 |                      N = 3,000（1 模拟日，含创世重放） |
| ------------------ | -----------------------------------------------------: |
| 引擎秒             |                                               2,754.47 |
| 推进均值           |                                            5,458.65 ms |
| 创世重放           | 689.64 s（446,840 提交，重放态 JSON SHA-256 = 实时态） |
| 引擎 + 创世重放    |                                  3,444.1 s（57.4 min） |
| 快照重开           |                             1.71 s（快照后 19 个提交） |
| 提交 / 事件        |                                    446,839 / 4,890,491 |
| journal            |               4,973.2 MB，fsyncs 529（845 提交/fsync） |
| heap 峰值 / maxRSS |                                  595.9 MB / 4,746.1 MB |

- **全日含创世重放受控单次完成**；57.4 min 高于 RFC §10 的 45 min 目标（与其它基准并发，只作实测记录）。
- 对照 W1 的 3,000 人受控单次（**半天、跳过重放**：引擎 4,091.84 s、maxRSS 5,273 MB）：本次是
  **全日**、引擎 2,754.47 s，同等模拟时长的引擎时间约为 W1 的 1/3，maxRSS 更低。
- N=1,000 → 3,000 的引擎增长是 7.35×（指数约 1.8）：3,000 人仍是单区（`--life` 默认一个区），
  每提交的首写复制（§9.9）与区内按地点的表都随 N 变大，所以 3,000 人的单位居民成本仍高于 1,000 人。
  万人级仍只外推，不写成承诺。

### 9.8 剖析前后对比（N=1,000，`node --cpu-prof`，占比是结论、秒数含剖析器开销）

修前：§1 的剖析（S2-Part1 之前的代码，apply 管线与 `34da985e` 相同；那时还是逐提交 fsync）。修后：
本分支最终构建，同一命令 + `--seeded-ids`，`node scripts/analyze-cpuprof.mjs` 汇总（新增按阶段拆分）。
同一次修后剖析运行：引擎 314.32 s、推进均值 635.94 ms、创世重放 110.10 s，链头哈希
`93bd6c75…`（与 §9.5 相同）。

| 项（V8 self time）                                                        |   修前 s（占比） |                修后 s（占比） |
| ------------------------------------------------------------------------- | ---------------: | ----------------------------: |
| 进程总采样                                                                |          2,818.0 |                     **425.9** |
| 阶段：引擎（bench `timed` 步）                                            | 1,547.7（54.9%） |                255.2（59.9%） |
| 阶段：journal 打开（快照/创世重放）                                       |   937.7（33.3%） |                103.7（24.4%） |
| `cowRecord`（首写整表复制）                                               |  964.7（34.23%） |                71.6（16.82%） |
| `applyElapsedStudyEvent`（study 表复制与三次 apply）                      |  696.7（24.72%） |                  1.3（0.31%） |
| `derivePresenceAfter`（每包扫在途行程）                                   |   155.9（5.53%） |                  1.5（0.36%） |
| `writable` + `turnIdsOf`（回合表复制与索引重建）                          |   151.4（5.37%） |                  0.1（0.02%） |
| `applyResidentRestEvent` / `retireFinishedSessions` / `appendExperiences` |    92.9（3.29%） |                  2.0（0.49%） |
| `changedTable`（预览 apply 对 `turns`/`memories` 的复制，谱系外）         |                — |                 18.3（4.30%） |
| `upsert`（`residents` 每提交复制）                                        |    14.7（0.52%） |                 13.7（3.22%） |
| `presenceIndexFromResidents`                                              |    10.3（0.36%） |                  6.8（1.60%） |
| GC                                                                        |   137.4（4.88%） |                 22.4（5.26%） |
| 规范序列化（`stableJson`）                                                |    78.8（2.80%） |                 17.2（4.03%） |
| fsync                                                                     |    99.8（3.54%） | 2.4（0.56%，S2-Part1 组提交） |

上表复制类各行（`cowRecord` 到 `upsert`）合计：修前 2,076.3 s（73.7%），修后 108.5 s（25.5%），
绝对量降为 1/19。剩下的复制几乎都是“每提交一次”的首写（世界表、`residents`、预览里的 `turns`/`memories`），
不再随事件数放大；`applyWorldEventUnobserved` 的 48.1 s（11.3%）是内联进分派函数的各 reducer 本体
（每事件 O(字段数) 的对象展开），与 N 无关。

### 9.9 没做的事与下一步

- **世界表跨提交原地写没有做。** 每次提交（与运行时为中断检测/护理做的预览 apply）对第一张被写
  的世界表（`agents`、`activityTimeByAgent`、study/rest 会话表、`residents` upsert、presence 索引
  重建）仍各复制一次：这是剩下的 O(N)/提交，也是大镇指数停在 1.35 的原因。把世界表放进 journal
  谱系需要两件事：`recordPublicFacts`/`recordArchiveFacts`/`recordReviewFacts` 读“提交前状态”的
  地方改成在 apply 前预取（与本次 presence 的做法相同），以及运行时预览改用谱系的只读叠加；两者都
  跨 Track，留给下一步，不在本 Track 冒字节风险。
- **“预览态直接晋升”仍不做**（§7 的理由不变：调用方插入序 ≠ 规范序，会改快照字节）。
- (e) compaction 谓词预检仍按 §5 回退。
- 证据等级“脚本”：没有模型、没有真实社会行为；共享机，秒数只作量级，倍率以“同时运行的成对”为准。
