# W0 Track B：定义期静态体检报告（`definition-audit-v1`）

> **证据等级：`静态`。** 本报告只来自定义数据、已建镇目录中记录的生效条款和纯函数计算；没有启动居民、没有调用模型、没有推进模拟时间，也没有产生任何运行结论。
>
> **v0 冻结。** `packages/content/**`、`TOWN_DEFINITION_V0` 与 `assertTownDefinition` 一字未改（v0 摘要仍为
> `aivilization-v0@8803aedc95f300d70831824e60dd4c923897eb5f87774d85422114766a11d019`）。v0 的体检发现**不修 v0**，
> 全部作为 W1 县城切面（新定义 id）的标定输入。体检只报告、不抛错，不改变任何镇的加载行为。

## 1. 输入与命令

| 输入                    | 内容                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0`                    | 内置 `TOWN_DEFINITION_V0`，不附带生效条款；定义摘要 `aivilization-v0@8803aedc…d019`。                                                                                                       |
| `town-v2 --life` 镇目录 | 以 `town-v2` profile + `--life` 初始化、`settled`、10 名居民的临时镇目录；定义仍为 v0，生效条款记录在 manifest 的 `worldPolicies`（含 `laborPay.referenceSeconds = 28800`）。镇目录不提交。 |

真实执行命令（在仓库根目录，构建后）：

```sh
node apps/residents/dist/cli.js init \
  --root /tmp/opencode/w0-track-b-town-v2/town \
  --profile town-v2 --life --initialization settled --count 10 \
  --seed w0-track-b-audit

node apps/residents/dist/cli.js definition audit v0
node apps/residents/dist/cli.js definition audit --root /tmp/opencode/w0-track-b-town-v2/town
```

`definition audit` 的输入三选一：`v0`、定义文件、或 `--root DIR`（只读 `manifest.json`，不持写锁，镇运行时也可读）。`--json` 输出同一份报告；默认输出文本。

### 生效条款的解析

- **外部参考价**：每个可交易商品（`marketed !== false`）的初始做市池 `currencyReserve / commodityReserve`。replicated-districts 的每个街区 endowment 相同，价格比与街区数无关；explicit-areas 按带 gateway 的 settlement 汇总。v0 为每单位 10。
- **两侧加价**：沿用定义中的 `economy.outsideTrader.halfSpread`（v0 为 0.25）。进口按买价 `spot × 1.25`，出口按卖价 `spot × 0.75`；没有 outside trader 的定义价差为 0，报告照实记录。
- **参考工资**：只有生效条款声明 `laborPay.referenceSeconds` 时才有。取职业目录中最低 `baseWage`（v0 的 Cleaner，250/参考期），折算为每小时：`baseWage × 3600 / referenceSeconds`。town-v2 目录为 **31.25 元/小时**；裸 v0 没有这一维，工资成本为 0，相关套利发现降为 `warn`。
- **工时**：经济配方时间按材料条款的换算进入真实工作秒：`recipe.timeCostSeconds × recipeTiming.workMsPerRecipeSecond / 1000`（v0 为 1 配方秒 = 60 工作秒）。
- **场所成本**：一个工作站的材料（按进口买价）+ 建造工时（按参考工资），乘以 `maintenanceFraction`，再按 `wearIntervalMs` 摊销为每秒维护成本。

## 2. 规则清单

| 规则 id                                   | 严重级       | 所有者            | 检查内容                                                                                                          |
| ----------------------------------------- | ------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| `economy.recipe-cycle`                    | error        | economy           | 工序图（output → input）无环；有环即无法完成生产计划。见证为 `A -> B -> A`。                                      |
| `economy.unit-mismatch`                   | error        | economy           | 同一配方里的商品要么都声明 display unit，要么都不声明；混合维度没有一致的数量方程。                               |
| `economy.single-recipe-arbitrage`         | error / warn | economy           | 单工序：按进口买价买入输入、按出口卖价卖出输出，扣除工时与场所维护后的无风险利润不得为正。无参考工资时为 `warn`。 |
| `economy.recipe-arbitrage-cycle`          | error / warn | economy           | 工序环：按环上的投入数量递推 seed 与各工序运行次数，材料增益 + 价差产生的利润不得为正。无参考工资时为 `warn`。    |
| `economy.recipe-arbitrage-unpriced`       | info         | economy           | 输入没有外部参考价（无法从外部买入），单工序套利不检查；不假装其成本为 0。                                        |
| `society.terminal-demand-unreachable`     | error        | society           | 每种终端需求（`satiety` 或 `consumption`）至少有一条可行来路：本地工序链或外部进口。                              |
| `society.demand-reference-unreachable`    | error        | society           | 安全网篮、教育投入库存、职业阶梯前置商品等被点名的商品同样必须可达。                                              |
| `society.demand-deadlock`                 | error        | society           | 上述需求只能通过自环/环依赖获得；见证给出被阻塞的链条。                                                           |
| `society.terminal-demand-empty`           | info         | society           | 没有终端需求可检查（不是错误）。                                                                                  |
| `materials.recipe-input-unsourced`        | error        | materials         | 每个加工输入必须来自原料配方、可完成的加工配方或外部市场。                                                        |
| `materials.processing-output-unreachable` | error        | materials         | 加工输出必须能从原料或外部市场到达。                                                                              |
| `materials.no-raw-sources`                | warn         | materials         | 没有原料配方时，`per-raw-recipe-per-settlement` 不会建立任何原料源。                                              |
| `premises.material-unknown`               | error        | premises          | 建造/设施点名的材料必须在商品目录中。                                                                             |
| `premises.material-unsourced`             | error        | premises          | 建造/设施材料必须可生产或可进口。                                                                                 |
| `premises.fixture-materials-empty`        | info         | premises          | 某一设施类型不需要材料时，其维护成本只剩建造工时。                                                                |
| `definition.reference-wage-missing`       | warn         | world（生效条款） | 生效条款没有劳动参考期；工资按 0 计，套利发现降为 `warn`。                                                        |
| `definition.unpriced-physical-costs`      | info         | world（生效条款） | 配方的 `energyCost`/`satietyCost` 没有货币价格，成本只计材料、工时与场所维护。                                    |

## 3. v0 真实体检结果

- 报告摘要：`0 error / 9 warn / 1 info`。
- 报告内容摘要：`e8755a3d061c0019cc1f57204b01b83f00112de5d2ee115bc197dd829586a19f`。
- 结构类规则（工序有环、单位错配、需求不可达、材料/场所引用）**均无发现**；全部发现集中在“无参考工资 + 外部参考价”这一维。
- 8 条 `single-recipe-arbitrage` 全部是**原料配方**（无输入、只消耗工时/体力/场所）：按外部买价买输入为 0，按外部卖价卖出的 7.5 高于加工成本。加工配方按“进口输入 + 本工序工时/场所”计算均不盈利，因此不在单工序口径下重复报出；原料环节的利润已经是根因。

| 严重级 | 规则                                 | 定义路径                             | 成本     | 出口收入 | 单件利润 |
| ------ | ------------------------------------ | ------------------------------------ | -------- | -------- | -------- |
| warn   | `definition.reference-wage-missing`  | `policies.laborPay`                  | —        | —        | —        |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Apple]`       | 0.000217 | 7.500000 | 7.499783 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Copper Ore]`  | 0.001302 | 7.500000 | 7.498698 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Fish]`        | 0.006510 | 7.500000 | 7.493490 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Iron Ore]`    | 0.001736 | 7.500000 | 7.498264 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Rice]`        | 0.001736 | 7.500000 | 7.498264 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Silicon Ore]` | 0.002170 | 7.500000 | 7.497830 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Wheat]`       | 0.001302 | 7.500000 | 7.498698 |
| warn   | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Wood]`        | 0.000868 | 7.500000 | 7.499132 |
| info   | `definition.unpriced-physical-costs` | `economy.goods.recipes`              | —        | —        | —        |

可复现见证（示例，Apple）：`produce Apple: buy inputs at the outside ask for 0.000000 () + 0.000000 labour (6 work-seconds, labour not costed (no reference wage)) + 0.000217 premises = 0.000217; export at the outside bid for 7.500000; profit 7.499783 per unit`。

## 4. `town-v2 --life` 镇目录真实体检结果

- 生效条款：`laborPay.referenceSeconds = 28800`，参考工资 `31.25 元/小时`（Cleaner baseWage 250）。
- 报告摘要：`8 error / 0 warn / 1 info`。
- 报告内容摘要：`95876cd70da98e5db17751b501e06b7b2d423da7a2d4f9f058cd0d4a15ce8755`。
- 仍然是同一组 8 条原料配方；加工配方按进口输入计价后不再盈利，所以有效工资把“无参考工资”的 warn 升级为 error，但没有新增加工环节的套利发现。

| 严重级 | 规则                                 | 定义路径                             | 成本     | 出口收入 | 单件利润 |
| ------ | ------------------------------------ | ------------------------------------ | -------- | -------- | -------- |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Apple]`       | 0.052309 | 7.500000 | 7.447691 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Copper Ore]`  | 0.313856 | 7.500000 | 7.186144 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Fish]`        | 1.569282 | 7.500000 | 5.930718 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Iron Ore]`    | 0.418475 | 7.500000 | 7.081525 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Rice]`        | 0.418475 | 7.500000 | 7.081525 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Silicon Ore]` | 0.523094 | 7.500000 | 6.976906 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Wheat]`       | 0.313856 | 7.500000 | 7.186144 |
| error  | `economy.single-recipe-arbitrage`    | `economy.goods.recipes[Wood]`        | 0.209238 | 7.500000 | 7.290762 |
| info   | `definition.unpriced-physical-costs` | `economy.goods.recipes`              | —        | —        | —        |

可复现见证（示例，Apple）：`produce Apple: buy inputs at the outside ask for 0.000000 () + 0.052083 labour (6 work-seconds, labour @ 31.250000/hour) + 0.000226 premises = 0.052309; export at the outside bid for 7.500000; profit 7.447691 per unit`。

## 5. 解释与 W1 标定输入

1. **结构是干净的。** 两份输入都没有工序环、单位错配、终端需求不可达、材料/场所引用断裂。问题只在“外部参考价 vs 单位劳动时间”这一维。
2. **v0 的 9 条 warn 全部由“定义本身没有参考工资”造成。** 裸 v0 的配方工时按 0 计，8 个原料配方能以接近 0 的货币成本生产并按出口价 7.5 卖出；RFC 要求这种情况出 `warn` 而非 `error`，本报告照办。定义文件（`definition audit FILE`）同样如此。
3. **town-v2 目录的 8 条 error 是真实的标定信号。** 有效工资 31.25/小时、1 配方秒 = 60 工作秒时，原料配方仍有 5.93–7.45 的单件利润（Fish 最低，因为其 180 工作秒的工时成本最高）。加工配方在“进口输入 + 本工序工时/场所”口径下不盈利；如果先自产输入再加工，利润来自原料环节，而不是加工环节。因此 W1 应当：
   - 提高原料配方的 `timeCostSeconds` / `workMsPerRecipeSecond`，让原料单位劳动时间与商品参考价同量级；
   - 或降低新定义的外部参考储备（`marketCurrencyReserve / marketCommodityReserve`）；
   - 或收紧 `outsideTrader.halfSpread` / 改用 `external-trade-v2` 的锚定价；
   - 若 W1 给 `energyCost`/`satietyCost` 货币化，原料利润会进一步收窄；当前审计把这项列为 `info`，不假装它们是免费的。
4. **本检查是“参考价、单工序/单环”的口径。** 它不模拟 `external-trade-v1` 的滚动净出口平衡和 √balance 冲击，也不模拟数量滑点；因此它证明的是“在定义参考价上的单件/单环边际”，不是“无限量套利”。若 W1 需要“任意数量都无套利”，应在同一规则集上追加数量路径检查，而不是把本报告读成运行结论。
5. **v0 冻结。** 以上发现不修改 `packages/content/**` 或任何 v0 表；`assertTownDefinition` 行为与 v0 摘要未变（见 §6）。

## 6. 确定性与零漂移证据

- **同一输入逐字节相同**：`definition audit v0 --json` 连续两次输出 `cmp` 相同；`auditTownDefinition` 的单元测试直接比较 `JSON.stringify(report)` 与报告摘要。
- **发现排序稳定**：按严重级（error → warn → info）、规则 id、定义路径、见证字符串排序，比较使用 UTF-16 code unit，不依赖 locale。
- **内容寻址**：报告摘要是报告本身（不含 `digest` 字段）的 canonical JSON sha256；同一输入两次得到同一摘要。
- **加载零漂移**：`packages/world/src/definitionAudit.test.ts` 断言 `assertTownDefinition(TOWN_DEFINITION_V0)` 仍不抛错，且
  `townDefinitionDigest(TOWN_DEFINITION_V0) === 8803aedc95f300d70831824e60dd4c923897eb5f87774d85422114766a11d019`；
  未修改 `assertTownDefinition`、`packages/content/**`、能力目录、Skill、manifest/state/applier。
- **v0 报告摘要**：`e8755a3d061c0019cc1f57204b01b83f00112de5d2ee115bc197dd829586a19f`（裸定义）。
- **town-v2 报告摘要**：`95876cd70da98e5db17751b501e06b7b2d423da7a2d4f9f058cd0d4a15ce8755`（该临时目录的生效条款）。

## 7. 限制与非目标

- 只做静态规则：不启动居民、不调用模型、不推进时间、不写镇目录；不改变任何门禁（W0 不启用 `init` 的零 error 开关）。
- 不覆盖外部贸易滚动平衡、数量滑点、能源/饱食度的货币价格；这些在报告里显式列为 `info` 或限制。
- 参照工资取目录最低 `baseWage`（保守口径）；如果 W1 定义有明确的“非技能劳动参考工资”，应把它放进生效条款而不是继续用最低工资代理。
- 只检查定义与生效条款；v0 的发现不作为“v0 坏了”的结论，只作为 W1 新定义（县城切面）的标定输入。
