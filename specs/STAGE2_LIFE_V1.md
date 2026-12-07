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
