# 居民身体层 v1（`resident-body-v1`）

基线：Stage 1 Wave 2（`EnglandLobster/stage1-integrate`）。证据等级：**`脚本`**。本文件说明已实现的
执行器、条款守卫、惯性、打断钩子和人读时间的契约与不变量；真实模型运行门槛由主人在合入后单独跑 A/B，
这里不预支。

## 1. 一个执行器，三种来源

大脑写的意图（`body.plan`）、居民亲自写下的惯性（`routines.*` 到点时产生的出勤）、以及 body 镇里
旧的 `schedule.plan`，都编译成同一种 `BodyIntent`：

- 只有一条执行链（`apps/worker/src/openSociety/body/bodyExecutor.ts`）；
- 每一步都是居民身份下的一次**普通** `invoke`（`{ body: true }`，不需要当次机会）；
- 身体从不自己决定对手、价格、数量、目的地或交通方式，也不新增世界事件（唯一新增事件是候车取消的
  `PublicTransitRideCancelled`）。

因此"身体链 ≡ 大脑在同样时刻逐步发同一批命令"在构造上成立；金标准测试只证明没有旁路。

## 2. 核心不变量

1. **条款守卫**：提交时把每腿的实质条款拍成快照（exact：对手/报价、商品、数量、单价、地点、订单状态、
   站点对；bounds：`maxFare`、`minCurrencyOut`、`maxCurrencyIn`、`maxTotal`、余额）。每个提交步前重算
   比对；版本号只在核对通过后由守卫填写并显式传给命令。不同即停在提交前，附稳定拒因和现场事实
   （`state-drifted`、`terms-changed`、`price-out-of-bounds`、`out-of-stock`、`seats-full` 等）。
2. **先持久化再执行**：`body.prepared` 先记录完整待执行请求，再 `invoke`，再 `body.progressed`。
   请求号只由（居民、意图 ID、`createdRevision`、腿、步、阶段）派生；三个崩溃点重开后零重复副作用、
   零 `request-id-conflict`。
3. **停惯性 ≠ 退出手头的事**：`routines.pause/cancel` 只改未来出勤，不碰正在跑的意图或活动；
   `body.stop/cancel` 只退出手头的事，经既有 `world.stop_rest/stop_study/stop_work`、`production.leave`
   或 `transit.cancel` 结算，不碰惯性。步行/乘车中退出到站才生效。有对手方的托管（已付款订单）不被
   身体撤回。
4. **守恒**：身体代码不写 `createMoneyTransfer`、不改余额；车费与订单托管只经所属领域事件移动。
5. **确定性回放**：reducer 不读墙钟、随机数或外部服务；时间只来自 simulation clock；开局重放 = 实时状态。
6. **开关默认关闭**：`body`、`routines`、`interrupts`、`readableTime`、`transitRideCancel` 全部显式启用，
   不并入 `TOWN_V2_FEATURES`。未开启的镇 manifest、世界策略、上下文、日志与投影键集合逐字节不变。

## 3. 打断钩子与检查点

`resident-interrupts-v1` 是唯一能唤醒进行中活动的入口：

- 信号源登记 `type + urgency(immediate | next-checkpoint)`；现有源：`body-threshold`、`wage-unpaid`、
  `wage-voided`、`addressed`、`daily-reflection`、`food-out`、`self-condition`。
- 钩子负责去重、节流、持久化与计算送达时刻；immediate 不受每日检查点预算限制。
- 长活动按 `checkpointIntervalMs` 切安全点；`nextBodyBoundary` 同时包含待送达信号、自省点、阈值穿越
  预测与惯性时刻，`advanceTime` 与 `planResidentRound` 都不会一步跨过。
- 交接延迟上限：`checkpointIntervalMs + wakeGrid.quantumMs`；步行/乘车段为该段剩余时长 + 量子。

## 4. 人读时间（`resident-readable-time-v1`）

- 上下文出现 `clock: { now: "Day N · HH:MM", nowMs, dayLengthMs, note }`；`Day N` 从 1 起，按镇日历
  `calendar.dayLengthMs` 计算，不假设 24 模拟小时。
- `withTimeLabels` 只给 `clock`、`action.*` 的结束/到达/发车时刻、`reminders[].at` 以及 body/routines/
  interrupts 内的时刻加 `…Label` 兄弟字段；原毫秒值不变。
- `schedule.wait` 定的时刻已经过去时不拒绝：居民想的是“到那时醒”，马上醒；手头有事就等事情结束，
  在路上就等到达。只写钟点时，指这次醒来之后的第一个该钟点。`reminder-must-be-in-future` 和看不懂的
  时间附带 `{ now }`（镇上时间）。
- `schedule.wait/remind` 接受可选 `untilTime/atTime`（与整数毫秒二选一）；未开启 readable time 的镇
  拒绝 `readable-time-not-enabled`。`body.plan/preview` 的 `validUntil` 同样接受 `Day N · HH:MM` /
  `HH:MM`（`parseTownClock`），旧整数毫秒仍然可用。

## 5. 开关与依赖

| 开关                | 版本                          | 依赖                       |
| ------------------- | ----------------------------- | -------------------------- |
| `body`              | `resident-body-v1`            | `interrupts`               |
| `routines`          | `resident-routines-v1`        | `body`                     |
| `interrupts`        | `resident-interrupts-v1`      | `messageWake` + `wakeGrid` |
| `readableTime`      | `resident-readable-time-v1`   | 镇日历                     |
| `transitRideCancel` | `town-transit-ride-cancel-v1` | `transit`                  |

`TOWN_V2_BODY` 是四件套伞形；`townV2BodyFeatures(districts)` 在两区以上自动加 `transitRideCancel`。
CLI：`pnpm residents init --body`（两区以上自动叠加候车取消）。

## 6. 能力目录

目录升到 `open-capabilities-v90`：`body.plan/preview/status/cancel/stop`、`routines.set/confirm/pause/
resume/cancel/list/reflection`、`transit.cancel` 正式进入共享目录与命令树（`body`/`routines` 归"身体与
日常生活"区，`transit.cancel` 归公交）。直接函数保留 `schedule_plan`，新增 `body_plan`、`body_stop`、
`routines_set`；提示词升到 v16，WAKE 行在上下文有 `clock` 时渲染
`WAKE: simulationTime N (Day 3 · 14:05), town revision R`。

## 7. 证据

- `apps/worker/src/openSociety/body/body.test.ts`：条款、崩溃点、停止、候车取消、阶段时间线。
- `apps/worker/src/openSociety/body/equivalence.test.ts`：G1–G7，同一 manifest 与同一请求号下
  `digest(A.world) === digest(B.world)`、世界事件序列逐字节相同、货币守恒、开局重放一致。
- `apps/worker/src/openSociety/routines.test.ts`、`interrupts.test.ts`、`readableTime.test.ts`。
- `apps/residents/scripts/verify-body.mjs`（`pnpm --filter @aivilization/residents verify:body`）：两区镇，
  一人通勤+进食惯性、另一人班中发私信，跑两个模拟日；断言惯性覆盖时段零 `activity-completed` 唤醒、
  私信在检查点送达、自省每日一次、货币守恒、重放一致、`brain-call-mix.mjs` 可解析。

## 8. 已知边界

- 目前只接在显式启用的开放居民实验与 worker；canonical planner、分区 authority 与跨主机迁移尚未接入。
- 惯性模板只覆盖 `eat/sleep/commute-work/watch`；`open-shop` 是保留扩展。
- 阈值预测不建模计时生产中的材料体力；提交边界仍能捕获其中发生的穿越。
- 旧 `resident-action-plans-v2` 保留给未开 body 的镇；body 镇里 `schedule.plan` 走同一执行器。

## 9. 崩溃恢复与审查修复（Codex Sol P1/P2）

- **恢复屏障**：重新打开的镇在推进时间、开始机会或接纳新命令前先排空 `prepared` 的 `pending`
  步。日志已有该请求回执的直接按回执落账，不受后续忙闲阻塞；未调用过的步先重检有效期与条款，
  过期或失配立即停链，绝不在过期后执行。
- **终态唤醒同一提交**：完成/停止的最终意图与唤醒写在一个 `body.*` 提交里，请求号包含
  `createdRevision`；同名意图 ID 复用不再冲突，进度与唤醒之间崩溃也不会丢唤醒。
- **本链活动引用**：意图持久化 `started`（rest/study/work/production/ride/move 及启动时刻/预留），
  `body.stop` 只停止本链启动且仍匹配的活动；其他独立活动返回 `other-activity`，不谎报空闲，
  也不取消后续订座。
- **绑定与 raw 步**：`buy-counter`/`deliver` 在绑定时校验调用方读到的 revision；`schedule.plan`
  的 raw 步按真实条款绑定（无金额边界的 `world.trade` 拒绝，显式数值参数绝不被补齐覆盖），
  study 腿绑定地点、提供方与学费上限。
- **公交路线**：出行模式写入绑定条款并在整条腿中保持；上车前核对实际所在站，到站后核对实际落点，
  步行退路同样受 `maxWalkLegMs` 限制。
- **检查点预算**：`maxPendingSignals` 只限制待看通知，immediate 信号保留独立容量；预算按实际
  检查点唤醒/不同送达时刻计数，而不是每条通知；`wage-voided` 按会话稳定键合并累计损失。
  默认 12 次/日足以在未拨款公共劳动班次下送达每日自省与私信。
- **第二轮审查补充**：过期 pending 以 `stopIntent(...,'expired')` 提交真实 stopped 意图；raw 步按
  各命令权威参数名（如 `world.work.laborSeconds`）绑定；多腿意图维护规划起点，使
  `go school → study` 与往返 auto 按各腿起点绑定；执行结果不会覆盖刚触发的 immediate 停链；
  旧快照缺失的 `interruptClock` 在恢复/校验时按 manifest 规范化；`body.stop` 用精确会话/订座 ID
  匹配，并覆盖 `gather` 创建的 production 会话与旧日志的兼容推断；预算只统计真正由检查点信号
  引起的唤醒。

## 10. 输入层 v2（`body-input-v2`，W5 块Ⅲ，RFC W5 §7.3）

证据等级：**`脚本`**（语料是真实模型写下的输入，按原样回放，无模型）。建镇时选择
（`init --body-input-v2`，写进 `policy.body.inputTolerance`）；没选的镇仍是 W4 的严格形状，逐字节不变。

**只改形状，不改条款。** 输入层在严格结构检查之前把居民写下的腿改写成规范形状，之后的步行耗时、
`maxWalkLegMs`、检查点上限、`validUntil` 上下界、`maxLegs` 与全部金额同意照旧检查。每处改写都写进回执
`normalized`（`body.plan` 成功、`body.preview` 与拒绝的 `data`），居民能看到自己被怎样理解。

- **N1 `travel` 标量**：`"walk"` → `{mode:'walk'}`；`"auto"`、`true`、`{}` → `{mode:'auto', maxFare:0,
ifUnavailable:'walk', walkUpToMinutes:⌊maxWalkLegMs/60000⌋}`（`maxFare:0` = 不付任何车费）；
  `"transit"` → `{mode:'transit', ifUnavailable:'stop'}`，缺 `maxFare` 仍报 incomplete：**金额同意永不代填**。
- **N2 恢复 `kind`**，只认明说的三种：`type`/`action` 的值是腿种类；`"<kind>": true` 标志（或
  `go: "<地点>"`）；只有一种腿有的字段（`travel` go、`maxCurrencyIn` buy-outside、`minCurrencyOut`
  sell-outside、`sourceId`/`forSeconds` gather、`offerId` buy-counter、`orderId` deliver、`productionId`
  produce、`occupationName` work）。只写了 commodity + quantity 这类不唯一的腿不猜，拒绝时列出 `candidates`。
- **N3 同一意图里的库存**：`fetch` 缺 `stockId` 时，取本意图前面腿明写的唯一本人库存；或前面同一地点
  的 `gather` 放产出的那个本人库存——此刻已有且唯一则直接补上，否则记为 `stockFromLeg`，到这条腿执行时
  按 `stocks.withdraw` 的同一规则（本人在此地、未关闭、货够的库存，按 ID 取第一个）绑定。货不够、
  人不在、没有库存都照样停（`out-of-stock`）。
- **N4 对症的拒绝**：`example` 按所写种类各给一条规范腿；`corrected` 是已规范化、只差金额或 id 的意图；
  超腿数附 `splitAt`；地点、来源或库存漂移附 ≤ 5 个同类 `candidates`（含所写 id 的排前，按字典序），
  **永不自动绑定**。
- **预览显示**：v2 镇里已绑定为步行的腿在 `body.preview` 中按步行显示（W4 把它显示成一次失败的公交尝试）。

**语料回放**（`specs/data/w5-body/item27-body-refusals.json`，Harness v2 soak 镇 `town-metro-v4-h2` 中全部
35 次被拒的身体规划，29 次 `body_plan` + 6 次 `town body preview`，取自居民会话原文；工具参数层的
`unknown-argument` 不是身体意图拒绝，不计入）。首因按规则分类：R1 标量 `travel` 23、R2 缺 `kind` 6、
R3 `travel: {}` 2、R4 超腿数 1、R5 id 前缀写错 2、R6 `fetch` 缺 `stockId` 1；形状类 33 次。
（RFC 表里是 22/8/1：同时缺 `kind` 的 R1 与 `{}`+缺 `kind` 的那次归类不同，合计相同。）

| 回放（metro-v4 n500 + life 层，按原模拟时刻） |                                                                     形状类拒绝 | 其余                                                                                         |
| --------------------------------------------- | -----------------------------------------------------------------------------: | -------------------------------------------------------------------------------------------- |
| 键关闭                                        |                                                                             33 | 35 条拒因与 W4 原样逐条相同                                                                  |
| 键开启                                        | **4**（#1 超腿数、#17/#35 只有 commodity+quantity 的腿、#24 `transit` 缺票价） | 26 条通过形状与世界检查；5 条 `state-drifted`（来源 id 缺 `source-` 前缀，附正确 id 为候选） |

护城河测试：`body/bodyInputV2.test.ts`（语料两种开关、N4 数据、`normalized` 回执、`gather → fetch`
的延迟绑定真跑到取货、按写下的 12 吨取货仍因只采到 11 吨而停、`validUntil` 上界不变）；验收脚本
`pnpm --filter @aivilization/residents verify:body` 对编译产物再跑一次语料。真跑 R1/R2 的拒绝率门槛
（≤ 15%）由 W5.F 之后的真跑给出，本节不预支。`tool-diagnostics-v1` 现在把 `valid: false` 的 body 预览
记为拒绝（Item 27 的 6 次预览拒绝原先被算作成功）。
