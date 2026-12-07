# 阶段 2：人间生活、口碑与城市 App（`--life`）

状态：实现合入 `EnglandLobster/stage2-integrate`；证据等级 **`脚本`**。本文件只写契约与边界，机制取舍见
`specs/STAGE2_RFC`（阶段 2 RFC）与 `specs/SOCIETY_STATUS.md`。

## 开关与版本

| 能力               | 策略版本                | 开关                 | 硬依赖                              |
| ------------------ | ----------------------- | -------------------- | ----------------------------------- |
| 身边所见与当面说话 | `resident-nearby-v1`    | `--nearby`           | interrupts/body                     |
| 心情、压力、生病   | `resident-mood-v1`      | `--mood`             | interrupts/body                     |
| 六个城市 App 门面  | `city-apps-v2`          | `--city-ledgers`     | public-registries、attested-reviews |
| 附事实统一口碑     | `attested-reviews-v1`   | `--attested-reviews` | public-registries、market-street    |
| 关注               | `resident-follow-v1`    | `--follow`           | public-registries                   |
| 家庭原语           | `household-registry-v1` | `--household`        | 无（继承段在 vitality 下生效）      |

`--life` 是 `--body` + 六项能力 + 其读取的 public-registries/market-street。伞形不进 `TOWN_V2_FEATURES`
或任何 profile；新镇不开这些开关时 manifest、状态、日志字节与阶段 1 相同。目录为
`open-capabilities-v91`，提示词为 `resident-agent-prompt-v17`；v1–v16 快照与 `packages/content` 不变。

## 不变量

1. **守恒**：分摊、照护代付、继承、看诊都走既有复式/收费/遗产路径；一次提交全成或全不成。
2. **重放**：到场索引、关注游标、口碑存储都只由已提交事实派生；重开日志与实时状态逐字节一致。
3. **零分数泄漏**：任何居民上下文、工具结果、路牌、身边所见和错误信息都不出现平均星、评分、排名或推荐；
   心情与压力只出现在本人 `self` 与本人信号里。
4. **隐私**：唯一 `FactRef` 解析器是事实入口，公开投影是白名单；非当事人拿不到金额、病情、工资、私信、
   当面正文或家庭协议细节。
5. **不越界**：代码不撮合、不自动建立/解除家庭、不自动送医或代付、不替人写评价。
6. **零漂移**：`packages/content`、`TOWN_V2_FEATURES`、`TOWN_V2_BODY`、`resident-context-memory-off.json`、
   提示词 v1–v16 不变；未开阶段 2 的镇无新上下文键。

## 接线点

- 上下文：`context.ts` 仅在对应策略存在时加入 `nearby`、`follow`、`household`、`reviews` 块；`mood` 只在
  请求者本人的 `self`；`city-apps-v2` 路牌经既有 `lifeInbox.cityApps.signposts`。
- 中断源：`INTERRUPT_SOURCES_V1` 逐字不变；`interruptSourcesFor(policy)` 按开关追加 `in-person`、`illness`
  与 `household-care`（照护源在 mood 病程下同样触发，正文只说“家人可能需要照护”）。
- 口碑：城市 App 的 `city.review` 与 `reviews.attach/reply` 共用同一写端口与 `reviewEvents`；点评、市集、
  职场读取同一记录、同一 ID 与修订号。
- 关注路牌：`followSignpostLine(state, actorId)` 使用 T1 的真实游标，只读公开帖子、评价与回复。
- 度量：`brain-call-mix.mjs` 从日志统计 `stage2.{faceToFace,clinic,reviews,follow,household}`；未开机制的镇全为 0。

## 验收脚本

- `apps/residents/scripts/verify-life.mjs`（`pnpm --filter @aivilization/residents verify:life`）：同处当面说话、
  过劳生病并自己看诊、看诊事实评价与被评方回复、跨三 App 同一记录、关注、伴侣登记与费用分摊、死亡后顺位
  继承；断言守恒、重放字节一致、零分数泄漏，并直接调用 `brain-call-mix.mjs` 断言阶段 2 指标非零。
- `apps/worker/src/openSociety/stage2LifeIntegration.test.ts`：跨 App 同记录、隐私与零分数扫描、多模块联动重放。
- `apps/worker/src/openSociety/nearby/nearby.test.ts`、`mood.test.ts`、`attestedReviews.test.ts`、
  `cityApps.test.ts`、`household.test.ts`：各 Track 的局部不变量。

## 仍待完成

- 真实模型链路验收与阶段 2 treatment/control 门槛另行运行；本阶段不据此下真实运行结论。
- 关注公开话语查询当前按全量公开文本过滤；更大规模需要按作者/时间的派生索引。
- 家庭继承只分现金；实物、建筑、企业控制仍走既有 custody/遗留路径。
- 命令树和提示词 v17 目前是静态全局版本；未按镇动态双版本切换（详见 Wave 2 报告）。
- canonical / 分区 authority 接入与跨主机部署不在本阶段。

## Codex Sol 审查修复（r1）

- **D7 storefront**：`offers.storefront` 在 `city-apps-v2` 镇对非卖家只返回同一授权匿名登记页；卖家本人仍看自己的完整登记行。未开 D7 的旧镇保持旧投影。
- **家庭隐私**：`household.sign/revoke/agreements` 对非成员的有效 ID 与不存在的 ID 都返回 `household-agreement-not-found`。
- **家庭结算**：条款金额、上限、照护支付统一为整数微单位；非法/子微单位在签约或支付入口拒绝；0 份额成员也得到 0 额结算行。居民余额不四舍五入，扣款按实际微单位从原始余额减去。到期结算在推进边界前、cached advance 重试和重启后的下一次推进幂等排空。
- **照护不是看诊**：`household.care` 与到期代付写 `HouseholdCareTransferred`，把现金直接从照护人转给登记受益人（复式守恒）；FactRef 不把代付记为可评看诊事实，`brain-call-mix` 只统计真实看诊收费（含 `PublicCareCharged` 与设施费）。
- **门面开关**：`city.act` 在改写/幂等之前检查 `cityLedgers`；`city.review` 同时要求 `cityLedgers` 与 `attestedReviews`。`personal-cash` 继承资源只在显式 household 结算路径可见。
- **劳动桶**：非整点推进的 `MoodChanged` 比较上次已持久桶，单次 2 分钟（前 1 分钟劳动）与两次 1 分钟推进得到同样的 `recentLaborMs`。有薪劳动按已接受的固定时薪/报价支付，`resident-mood-v1` 效率乘子只作用于生产与学习产出，不事后缩水工资。
- **中断预算**：醒着的 `in-person` 仍即时送达，但与 `addressed` 共用每日社交唤醒预算；耗尽只计 `suppressed`，不再打断。`next-checkpoint` 先合并同一 `deliverAt` 预约再判上限，`body-threshold`/`illness`/`food-out` 应急通道独立。照护信号 key 使用家庭/患者/发作的私有哈希代际，康复后再次生病是新键。
- **关注游标**：游标为 `floorAt` + 已确认位置集合；订阅时对齐最新一条，分页逐条确认并收敛；同刻新帖仍是新内容。`newReviewsOfMe` 先按提交顺序选未读，再做展示排序。
- **App 限域**：城市 App 评价读写经唯一 `filteredReviewEntries`（内部 `resolveReviewFact` + `projectFactRef`）；market 只读/写 `order`，work 只 `employment`，government 只 `office-act`/`ruling`/`registry`，reviews 为总账。分账与总账返回同一 ID 与修订号。
- **P2**：`follow.read` 使用 `{items,total,start,end,revision}`；`city.query life follow` 复用 T1 公开话语源（含回复）；`HouseholdSettlement.kind` 可选以兼容旧日志；伴侣上限只计在世伴侣；同时死亡从同一资格快照结算。

## Codex Sol 审查修复（r2）

- **历史家庭协议**：微单位严格准入只作用于新签约；已落盘的非微单位金额/上限在结算时确定性取整，绝不让推进抛错。新 `intervalMs` 至少 60 秒。到期结算按批次循环排空，终止协议不再丢掉 1,000 期以后的部分。缓存推进先校验请求指纹，再执行恢复排空。
- **钱包与历史照护上限**：钱包可付额不再加 epsilon；请求超过实际可付额直接拒绝，余额不可能为负。历史照护付款先按实际金额求和，再换算已用微单位，累计可跨过子微单位上限。
- **照护入账**：新增 `HouseholdCareTransferred` 世界事件，照护款从照护人直接转入登记受益人，双方余额与货币守恒；不再向外部医疗记一笔无看诊的费用。
- **遗嘱**：`household.will` 通过正常居民入口创建/修订/应答/撤回/查询个人现金遗嘱；启用时把 `personalCash` 持久化在继承执行策略中，准入、核验、死亡/迁出与重放一致；未启用 household 的旧镇仍拒绝 `succession-owning-sources-required`。
- **固定工资**：企业、公共劳动与旧式 `AgentWork` 均按事前接受的固定时薪/报价支付；效率乘子只用于生产/学习产出，不追溯扣减工资。
- **社交预算对称**：醒着 `in-person` 与 `addressed` 共用同一个“已预约社交唤醒时刻”集合；同一时刻合并，新时刻按日上限计；Stage 1 镇保持原送达语义。照护发作改为持久化的不透明 `sequence`，康复后第二次独立不适产生新键。
- **关注分页**：订阅高水位取最新一条；按页确认位置集合，55 条积压按 10 条/页可收敛到 0 未读；`offset > total` 的 `start/end` 钳制到 `total`。
- **关闭态零漂移**：`advanceTime` 无恢复工作时原样返回缓存回执；检查点合并/社交分轨只在 Stage 2 策略开启时生效，Stage 1 cap=1 行为与旧版一致。

## Codex Sol 审查修复（r3）

- **定期照护**：多期计划始终从工作余额表读取并回写付款人与受益人双方；`HouseholdCareTransferred` reducer 校验正数、不同主体、当前余额等于 before、双方增减等于 amount、付款人余额非负。
- **历史上限与浮点钱包**：剩余上限按 `cap - 实际累计支出` 后再向下取整；钱包可付微单位按“换算值不得超过原余额”逐微递减，工具层正常拒绝不足，不再抛 reducer 异常。
- **家庭到期边界**：下一个家庭到期时刻进入 `advanceTime` 的边界选择；同刻先结已到期义务再处理死亡/遗产；批排空不再静默丢期，未结清则拒绝关闭。
- **遗嘱**：`personalCash` 有兼容历史退出的显式激活路径；首次在已有死亡记录后创建遗嘱可成功；授权读完整暴露正文、接受/到期/执行窗口、所有权事实与触发条件。
- **社交预算**：被抑制的待送达通知带 `budgetSuppressed`，不再被当作真实唤醒预约；Stage 1 分支恢复 `next-checkpoint` 门控，生理 immediate 危急信号不被日预算抑制。
- **照护发作**：每个改变生理/病程的命令提交与时间推进批次都会同步检测 episode 转移；同一模拟时刻恢复后再次不适产生新 sequence 与新不透明 key。
- **关注**：兼容数字、R1 `{at,ids}`、R2 `{floorAt,acked}` 三种游标；`follow.read` 在响应预算内裁剪可见条目并只确认实际返回项。
- **P2**：`brain-call-mix` 新增按提交/就诊去重的 `consultations`，保留收费笔数与营收。

## Codex Sol 审查修复（r4）

- **可表示照护转账**：提交前与 reducer 同时要求付款人余额严格下降、受益人余额严格上升、双方变动等于 amount 且在浮点可表示范围内；受益人余额过大导致 `before + amount === before` 时返回 `household-care-unrepresentable-amount`，不扣款。
- **整数微单位上限**：新签条款同时记录 `amountMicros`/`capMicros`；剩余上限为 `capMicros - 精确付款微单位 - ceil(历史非对齐付款总和 × 1e6)`，不再用二进制浮点减法。
- **照护边界资格**：`nextHouseholdDueAt` 跳过已耗尽 cap 的 payment-limit、成员离场或关系结束的协议，避免空转边界；与 settlement 的资格判断一致。
- **Stage 1 结构**：`budgetSuppressed` 只在 Stage 2 社交预算策略开启时写入；Stage 1 pending 对象逐键保持旧结构。
- **照护发作原子性**：命令提交和推进在落盘前用同一后置状态派生 episode 转移并合并进同一 `effects`，不再依赖第二个提交；崩溃后重开不会丢恢复。
- **follow 响应预算**：`follow.read` 使用该镇真实 `maxResultChars` 对完整 JSON 外层响应逐条预算；单条装不下时返回可寻址引用且不标已读。

## Codex Sol 审查修复（r5）

- **共享照护转账校验**：`@aivilization/world` 的 `validateHouseholdCareTransfer` 同时用于自愿照护、定期照护和 reducer；要求双方实际变动均非零且与授权金额在 1e-9 内一致，不可表示时写入前拒绝/跳过。
- **历史上限纯浮点保守向下**：新条款/付款持久化 `capMicros`/`amountMicros`；只要历史记录缺少任一整数微单位字段，就按 `cap - 实际累计支出` 的原始浮点结果向下取整，不把 cap 进位、不把容差内分数归整。
- **仅 household 镇**：`afterBase` 与 `domainChanged` 都考虑 household，命令同提交落账照护恢复。
- **follow 最终预算**：页面预算包含最终 `readThrough` 元数据；`follow.read` 的截断安全网会在 runtime 替换响应时丢弃该次游标写入。

## Codex Sol 审查修复（r6）

- **照护上限 BigInt 十进制**：每个有限 Number 解析为精确十进制 `{mantissa, decimals}`，按共同最大 decimals 统一整数相减后再整除为微单位。0.3−0.2 精确 0.1，`4.9999999999999996e-6` 精确 4 micros，历史 0.0000006/0.000002−0.0000010000005/0.000001−0.0000004 均为 0。
- **follow 完整最终预算**：逐条试装时同时构造真实最终 `readThrough` 与全部外层字段，直接以 `JSON.stringify(candidate).length` 对照该镇真实 `maxResultChars`；只确认实际装入并返回的条目，runtime 截断安全网继续丢弃游标效果。

## Codex Sol 审查修复（r7）

- **自适应十进制指数**：每个有限 Number 解析为精确 `{mantissa, decimals}`（支持科学计数法到 5e-324），以 cap/付款的最大 decimals（至少 6）统一整数加减，仅最后除以 10^(maxDecimals-6) 向下取整一次。
- **follow 引用回退预算**：单条超限或空页也按完整 `JSON.stringify` 预算，依次尝试完整引用、精简外层、最小 `{id,authorId,kind,at}` 可寻址引用，确保 350 字符上限下仍返回引用且不标已读。

## Codex Sol 审查修复（r8）

- **大量历史付款**：`maxDecimals` 改为普通循环计算，避免 150,000 条付款触发函数参数栈上限；`nextHouseholdDueAt` 在该规模下仍返回正确边界与 0.85 可用额。
- **follow 末级回退预算**：引用回退与空页的所有候选（完整引用、精简外层、`{items:[id],total,start,end,revision}`、`{items:[id]}`、`{items:[]}`）都经真实 `JSON.stringify` 预算；极小预算下也返回可寻址引用或 12 字符空体，不触发 runtime 通用截断。

## Codex Sol 审查修复（r9）

- **follow ID-only 阶梯**：引用回退按完整引用 → 精简引用 → `{items:[{id}],total,start,end,revision}` → `{items:[{id}],nextOffset}` → `{items:[{id}]}` → `{omitted:1,...}` → `{omitted:1}` 逐级试装；350 字符下 70+230 字长 ID 仍可返回地址与分页，占用页绝不以空列表冒充。
- **预算耗尽类型化拒绝**：所有候选（有帖与空列表）均无满足 `maxResultChars` 的对象时返回 `follow-read-budget-too-small`，不抛 TypeError、不返回 undefined、不写游标。
