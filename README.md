# AIvilization Town

简体中文 | [English](README.en.md)

**一座由大模型居民自己长起来的县城。** 每个居民从第一个 token 起就是镇上过日子的人，不是在演某个角色。经营和社会上的决定（雇谁、怎么定价、借钱给谁、投票给谁、要不要进城打工）都由有话语权的居民自己拍板。引擎只管物理和账本上的事实：时间、身体、距离、库存、钱、合同和它们的后果，从不替任何人用公式做决定。也没有人替居民“调平衡”：店铺两两竞争，欠债会到期，公家的钱会花光，失业是结果，不是指标。

- **电子鱼缸。** 只读的观察端能看到每个居民此刻在哪、在做什么，还有他们的身体、心情、人际关系和最近的经历。居民的原话和已提交的事实放在一起对照，背景是一张实时街道地图，时间轴可以来回拖。
- **对智能体框架（harness）的压力测试。** 真模型运行故意用小号开源模型（Qwen4-35B-A3B）。框架得让小模型撑过好几天的镇上生活，靠不了模型本身的实力。其中一次运行让 150 人的县城走过了 7.7 个模拟日、约 9,600 次居民醒来，期间出生两人、接纳十位新来的人，账上的钱一分不差。
- **一个仿真后端。** 它基于事件溯源（event sourcing），可以确定性重放，所有金额都用整数分记账，整个世界由数据定义：同一套代码既能跑一条 40 人的街，也能跑十个镇的县域。

现在的世界是 `county-town-2024-g2`（档案 `county-g2`）：2024 年华中的一座县城，有 40、150 或 300 位居民。开局写成一份事实实录（住户、企业、租约、欠债、对手），机制见[下面的总表](#机制总表)。商定的架构在 [`specs/SOCIETY_ARCHITECTURE.md`](specs/SOCIETY_ARCHITECTURE.md)，各方面的状态和证据等级在 [`specs/SOCIETY_STATUS.md`](specs/SOCIETY_STATUS.md)。

> **证据边界。** 下面大部分机制是用脚本居民和测试证明的，说明它们走得通、算得对。这和真模型居民主动去用它们不是一回事。`SOCIETY_STATUS.md` 把这两类证据分开记，只有已提交的事件才能说明某件事真的发生了（[`docs/SCIENTIFIC_LIMITATIONS.md`](docs/SCIENTIFIC_LIMITATIONS.md)）。

## 看看小镇

下面的截图都来自只读鱼缸，取自两次真模型运行（Qwen4-35B-A3B）：一次是 150 人的县城，跑了约 2.2 个模拟日；一次是三个各 100 人、互相连通的镇子。屏幕上的每一行字，要么来自已提交的记录，要么是居民自己的原话。

<table>
  <tr>
    <td width="50%"><img src="assets/readme/town-day.webp" alt="白天的冬日小镇，右侧打开每日快报"></td>
    <td width="50%"><img src="assets/readme/resident-day.webp" alt="一位居民的一天，按已提交记录排成时间带"></td>
  </tr>
  <tr>
    <td>白天的小镇：152 位居民、28 家在营企业，右边是当天的每日快报。</td>
    <td>点开一位居民，看这个人的一天：吃饭、出门、和谁当面说了话，每一格都对应一条提交记录。</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/inner-world.webp" alt="居民的内心世界：人生节点、最近几次醒来和本人手记"></td>
    <td width="50%"><img src="assets/readme/perspectives.webp" alt="同一时刻两位居民各自知道什么的对照"></td>
  </tr>
  <tr>
    <td>内心世界：人生节点和最近几次醒来，旁边是居民自己写的自述、门道和打算。</td>
    <td>多方视角：同一时刻，两位居民各自知道什么，最左边是客观记录。</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/market-day.webp" alt="赶集日的集市广场，摊位和在场的人"></td>
    <td width="50%"><img src="assets/readme/county.webp" alt="三镇之间的货流、往返和迁居"></td>
  </tr>
  <tr>
    <td>赶集日天还没亮，集市广场已经支起 8 个摊位，有 13 个人在场。</td>
    <td>三镇连成一片：镇与镇之间的货流、往返和迁居，线宽按实际到达量缩放。</td>
  </tr>
</table>

## 亮点

- **大脑和身体分成两层。** 模型只管需要权衡的事：去哪上班、跟谁做买卖、什么价、信谁。一个意图的条件都定下来以后，身体就用代码去执行，挨家挨户地跑，时间、车费、体力、库存都照实扣。超出写定条件的情况（卖完了、涨价了、钱不够）就停下来交回给大脑。习惯按居民自己写下的容忍度来跑（[架构 §3.3](specs/SOCIETY_ARCHITECTURE.md)，`habit-v3`）。
- **每个居民一段不断的对话，原地压缩。** 每次醒来只追加时间、原因和变化。历史太长时，在同一段对话里分三级缩短（先删旧的大块工具结果，再折叠成摘要，最后是安全的硬上限），这样提示词前缀还能命中缓存，居民也不用从头再来（[`RESIDENT_MEMORY_V2.md` §8](specs/RESIDENT_MEMORY_V2.md)）。
- **按人生来设计的记忆系统。** 有只追加的经历和笔记，有居民用自己的模型做的睡眠整理，还有一条从已提交事实投影出来的人生时间线。记忆是双时间的（什么时候发生、我什么时候知道），更正是追加而不是覆盖，猜测始终标成猜测。还有一本按人记的往来账，记着付款、借贷、工作、官司、消息和见面。回忆是确定性的混合检索：按人名、地点、类似 BM25 的文本匹配、锚点和时间窗，不用向量库（[`RESIDENT_MEMORY_V2.md`](specs/RESIDENT_MEMORY_V2.md)）。
- **按价值构成建模产业。** 一种商品是一个通用的交易单位，带一个 2024 年的县城参考价。配方是生产它的一种做法，投入按真正花钱的价值份额来定（材料、能源、运费、包装）。工时取自真实的单位劳动量，每种商品都有一份用途画像，所以吃的、穿的、建材和工具按用途来匹配，而不是靠名字对照表（`countyTown2024G2/valueLevel.ts`、`useSpace.ts`、`labour.ts`）。
- **真实的时空。** 街道地图是一座真实的县城中心（直径约 1.6 公里），外面 2–4 公里是农田和院落。人沿街道网步行，速度约 1.2 米/秒；两条公交线按道路距离排时刻；农历带集日和节日；还有一个显式的成长时钟，管那些一周的运行里走不完的慢规律，比如怀孕和落户（`map.ts`、`marketCalendar.ts`、`growthClock.ts`）。
- **只摆出行情事实，从不建议价格。** 居民能看到挂牌和成交记录里本片区和邻近片区的房租、地价、房价和生活成本，带日期和样本数。不排名，不打分（`openSociety/marketFacts.ts`）。
- **经济自由，不调平衡。** 老板根据自家店铺显示的事实决定雇多少人。外面的工资和转移支付取自 2024 年的统计数据，不会为了让镇上的账平而去调（[架构附录 H](specs/SOCIETY_ARCHITECTURE.md)，`outwork.ts`）。
- **民意与制度。** 镇长和法官由选举产生，一户一票，任期固定。三分之一的户签名请愿，就能逼出一次全镇投票，罢免官员或推翻某项决定。代码只核对硬条件、数票（`town-voice-v1`）。
- **多个镇。** 一个文明只靠带时间戳的信封把几个镇连起来，信封里装着货物、结算、旅人和公报。每个镇有自己的账本，可以单独重放。预设里有三个各 100 人、禀赋各不相同的二代镇，还有一个十镇路网（[`specs/CIVILIZATION_V1.md`](specs/CIVILIZATION_V1.md)）。

## 扎实的底座

| 底座                     | 保证什么                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 事件溯源账本，确定性重放 | 每一次变化都是只追加、哈希链式账本里的一条已提交事件，配有快照、确定性随机数和内容寻址 ID。`verify-journal` 从创世开始重放一个镇，核对哈希链、索引、快照和状态。文字不会创造事实：帖子和消息挪不动钱、货和人。                                                                                                                          |
| 整数分账本，守恒         | 所有金额都是整数分（`money-cents-v1`），复式记账，只有一种舍入规则，货币总量精确核对，不留容差。                                                                                                                                                                                                                                        |
| 闭环审计                 | `verify:loops`（`apps/residents/src/verifyLoops.ts`）让脚本居民用唯一的 **26 个 `snake_case` 单职责 Coding-Agent-Native 工具**（调试态另带 `submit_feedback`）在一个真实开镇的镇子里走完生活和经营闭环，不用模型。它检查每条闭环都能走完，个人和企业账户都正确、守恒。CI 分片跑它。                                                     |
| 功能开关和接线门禁       | 功能是开镇时选定的带版本开关，已有的镇不会被悄悄升级。`capabilityBoundaries.test.ts`、`kernel.test.ts` 与 `aiNative/aiNativeWorldConsistency.test.ts` 守住工具契约、世界一致性与能力边界；按 ROI 推迟的功能保持关闭。                                                                                                                   |
| 限界上下文（DDD）        | 领域包（`economy`、`credit`、`agreements`、`industry`、`services`、`premises`、`governance` …）只放纯决策和应用函数。`packages/world` 负责跨聚合编排。依赖图由 ESLint 强制（`WORKSPACE_LAYERS`）。                                                                                                                                      |
| 镇子定义即数据           | 商品、配方、职业、地图、开局人口和每个功能的校准，合成一份带版本、内容寻址的 `TownDefinition`。内容有任何改动都是一份新定义（[`specs/TOWN_DEFINITION_REFACTOR.md`](specs/TOWN_DEFINITION_REFACTOR.md)）。                                                                                                                               |
| 规模余量                 | 脚本居民基准（真实运行时和账本，不用模型）覆盖单镇 150–1,000 人，以及 3×100 和 10×100 的文明（[`specs/SCALE_CAPACITY_BUDGET_2026-12.md`](specs/SCALE_CAPACITY_BUDGET_2026-12.md)）。这些是引擎数字，不是真模型社会的证据。                                                                                                              |
| 验证工具                 | `replay-bench` 用当前代码重跑档案里抽样的真实醒来。`fork` / `fork-at` 在某一刻把停下的镇或档案分叉出去。`ablation-bench` 一次只改一个变量。`memory-exam-v2` 拿决策情境考记忆。`decision-trace`、`diversity-report`、`milestone-brief`、`scorecard` 和 `vitality` 是只读报告，`lab` 在成对种子上跑预先登记的实验组。这些工具都不改源镇。 |

## 架构

```mermaid
flowchart LR
  subgraph Brain["大脑：每个居民一个大模型智能体"]
    C["不断的对话<br/>+ 原地压缩"]
    M["记忆：经历、笔记、<br/>人生时间线、按人往来账"]
    T["26 个 snake_case 单职责工具<br/>（调试态 + submit_feedback）"]
  end
  G["模型网关<br/>一个槽位池、自适应并发、<br/>对冲请求、多个端点"]
  LLM[("OpenAI 兼容的<br/>模型端点")]
  B["身体：执行条件齐全的意图<br/>和习惯：出行、取货、结算；<br/>超出条件的交回大脑"]
  W["世界引擎：命令 → 事件 → 投影<br/>领域包：economy、agreements、industry、<br/>premises、governance……"]
  J[("账本：只追加、哈希链式<br/>快照、确定性重放")]
  F["鱼缸：只读观察端<br/>/observer/v1 + /ui/society"]

  C --- M
  C --- T
  C <--> G <--> LLM
  T --> W
  T --> B --> W
  W --> J
  J --> F
  W -- "上下文：事实、菜单、利害" --> C
```

调度器在居民醒来的同时推进镇上的时钟（`wake-window-v1`）。同一个进程里的所有居民、镇子和种子共用网关的槽位池。观察端的分析从不流回居民的上下文；这一点由 ESLint 边界和金丝雀测试把关。

## 机制总表

状态指 `county-g2` 镇里的情况：**开** = 默认打开；**开关** = 有，但要在开镇时用参数或预设打开，`county-g2` 里是关的；**关（ROI）** = 故意不做，或者因为不会改变有意义的决定而关掉。来源：`county-g2` 定义（`packages/content/src/countyTown2024G2/`）和 `specs/SOCIETY_STATUS.md`。

### 居民与记忆

| 机制           | 做什么                                                                                                                   | 状态 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ | ---- |
| 原生居民智能体 | 唯一 **26 个 `snake_case` 单职责 Coding-Agent-Native 工具**（调试态另带 `submit_feedback`），静态工具表与纯文本/表格回执 | 开   |
| 不断的对话     | 每个居民一段对话；醒来只补上变化；三级原地压缩                                                                           | 开   |
| 记忆 v2        | 经历、笔记、睡眠整理、人生时间线、双时间更正、猜测、确定性混合检索                                                       | 开   |
| 按人往来账     | 和每个人打过的每笔交道（钱、借贷、工作、官司、消息、见面），只有本人看得到                                               | 开   |
| 自然感知       | 不用查询就知道自己的身体、天气、身边有谁有什么、消息、约定、家里情况和利害                                               | 开   |
| 像过日子的调度 | 大事会打断，平常事等到正常醒来再说，睡眠受保护                                                                           | 开   |
| 气质和打算     | 由种子生成的自然语言倾向（不打分）；多种时间跨度的打算，碰到相关的人、地点或时间会想起来                                 | 开   |
| 心情与陪伴     | 心情受欠债、家里财务、孤单和相对损失影响；陪伴来自当面交谈                                                               | 开   |
| 利害账与动态   | 用第一人称写清欠了什么、押着什么；上次醒来以后相关各方的公开事实                                                         | 开   |
| 习惯           | 身体上的日常（睡觉、吃饭、通勤、找固定的供货人买东西），在写定的容忍度内跑；有变化就交回                                 | 开   |
| 人类单位       | 居民这一侧的金额用元，时间用“第 N 天 HH:MM”                                                                              | 开   |
| 分级大脑       | 不同角色用不同模型，作为运维元数据记录；分级不带来任何权限（`heterogeneous-brain-v1`）                                   | 开关 |

### 生计与经济

| 机制                           | 做什么                                                                                       | 状态      |
| ------------------------------ | -------------------------------------------------------------------------------------------- | --------- |
| 协议与义务                     | 按模板签的双方协议：借款、担保借款、按揭、买卖、赊销、雇佣、排班、聘用、欠条、承诺、定期付款 | 开        |
| 就业                           | 雇人由老板决定；求职就是一份协议；长期工作按日计薪，在发薪日结算；公岗名额固定               | 开        |
| 熟练度                         | 练得越久，产量和默认工资越高（`work-proficiency-v1`）                                        | 开        |
| 技能等级、学徒、认证、手艺精通 | 一条熟练度就够了                                                                             | 关（ROI） |
| 行情                           | 各片区的房租、铺租、地价、房价和生活成本，带日期和样本数                                     | 开        |
| 对外口岸                       | 按到岸价进出口，含运费和每日深度；现做的饭菜和服务进口不了                                   | 开        |
| 网上买卖                       | 网购和网销、快递驿站、约 3 天送达、平台抽成、退货                                            | 开        |
| 集日和节日                     | 农历集日周期、临时摊位（摊位费交镇财政）、下乡来的买家、节日需求窗口                         | 开        |
| 外客和过路人                   | 饭点和旺季的外来需求；库存和价格合适就在柜台买                                               | 开        |
| 求购与供应                     | 公开的求购和供应；接下来就成了一份普通协议                                                   | 开        |
| 套餐和预付卡                   | 发布、购买、核销、退款、过期                                                                 | 开        |
| 合伙                           | 按各企业章程成立、分红和散伙                                                                 | 开        |
| 县里的转移支付                 | 按 2024 年县级决算，每天按人头拨给镇财政                                                     | 开        |

### 产业与生产

| 机制                 | 做什么                                                           | 状态      |
| -------------------- | ---------------------------------------------------------------- | --------- |
| 价值层商品和配方     | 商品按类别、按县城参考价；配方是一种做法，按价值份额定规模       | 开        |
| 用途空间             | 每种商品一份画像，决定吃、消费、需求、配方投入和建房要求         | 开        |
| 工厂产线             | 企业开好几条产线，按批次开工，有工具、副产品、保质期和时段产能   | 开        |
| 试制、产品登记、专利 | 真实的加工试制会登记新产品；专利可以授权、会过期，也能用来告侵权 | 开        |
| 服务订单             | 一个统一的单据覆盖修理/建造、运输、限时使用权和知识课程          | 开        |
| 易腐品和在田作物     | 易腐库存每天有损耗；租来的田里的庄稼会成熟，也会烂               | 开        |
| 公地                 | 公共林地和鱼塘会再生；镇长可以按配额、收费和押金来管             | 开        |
| 水电                 | 国有的电和水，抄表、收费，欠费变成义务，限量供应会让生产停下     | 开        |
| 垃圾与污染           | 吃饭和生产会产生垃圾；污染会扩散、影响健康；公共收运或付费收运   | 开        |
| 定制场所和加盟       | 通用的按小时场所服务已经覆盖                                     | 关（ROI） |

### 金融

| 机制         | 做什么                                                 | 状态 |
| ------------ | ------------------------------------------------------ | ---- |
| 镇银行       | 存款；贷款每天从账户里还；镇长可以改公办银行的条款     | 开   |
| 民间信贷     | 借款、货物担保借款、带留置权的按揭；违约时债主可以执行 | 开   |
| 债权转让     | 登记后把债权转给另一个债主                             | 开   |
| 公债         | 发债提案、发行、对外配售和认购                         | 开   |
| 保险         | 工伤险和火险；按记录在案的损失事实理赔                 | 开   |
| 破产         | 申请、审查、方案表决、清算和分配                       | 开   |
| 商业银行全套 | 信用货币、流动性窗口、存款保险和银行处置（`metro-v4`） | 开关 |

### 地产与城建

| 机制         | 做什么                                                     | 状态 |
| ------------ | ---------------------------------------------------------- | ---- |
| 街道地图     | 真实的县城中心和城郊、街道网、步行时间、地块               | 开   |
| 公交和电动车 | 两条公交线，有班次和票价；家用电动车走同一张路网           | 开   |
| 土地权属     | 房产证、跟真实房东签的租约、镇上的地租、按居住证的迁入规则 | 开   |
| 卖房         | 买卖协议过户房产证                                         | 开   |
| 批地和许可   | 公地出让、开发许可、建房和入住                             | 开   |
| 片区         | 三个功能片区，有月度序列（房租、营业额、通勤、外来务工）   | 开   |
| 火灾和工伤   | 每天结算一次风险，记录损失                                 | 开   |

### 制度与政务

| 机制                         | 做什么                                                                 | 状态 |
| ---------------------------- | ---------------------------------------------------------------------- | ---- |
| 民意                         | 镇长和法官一户一票选出；三分之一的户请愿就能逼出罢免或撤销投票         | 开   |
| 镇长的权力                   | 税、预算、付款、救济、补贴、行业税、公地规则、镇规、国有企业、银行条款 | 开   |
| 镇规                         | 一张通用的规则表（集日、摊位费、牌局注额……），通过一项公开决定来改     | 开   |
| 行业税和补贴                 | 按销售额每月征行业税；补贴从指定的预算账户出                           | 开   |
| 宪制事项                     | 对宪制事项投票和决定                                                   | 开   |
| 公开统计                     | 每月向所有人发布宏观统计                                               | 开   |
| 区级行政、分级公共服务、征税 | `metro-v4` 的那套制度                                                  | 开关 |

### 司法

| 机制     | 做什么                                                                       | 状态 |
| -------- | ---------------------------------------------------------------------------- | ---- |
| 案件     | 就一份协议、一项义务或一桩过错起诉；答辩；指定的仲裁人或选出的法官裁决；执行 | 开   |
| 法院保管 | 查封的货由法院保管，在逐次降价的司法拍卖里卖掉                               | 开   |
| 专利诉讼 | 未经授权的生产会被发现，可以起诉                                             | 开   |
| 灰色行为 | 留下痕迹、可以被举报的劣质货和偷倒垃圾（已商定设计）                         | 未建 |

### 社会关系与人情

| 机制                             | 做什么                                                                       | 状态      |
| -------------------------------- | ---------------------------------------------------------------------------- | --------- |
| 当面说话                         | 在某地说的话，醒着的旁人都能听到；低声说话只有被点名的人听得到               | 开        |
| 联系方式                         | 当面交换联系方式、共同熟人引荐、带联系方式的告示；发私信要先有对方的联系方式 | 开        |
| 镇广场                           | 广场应用里的公共留言板                                                       | 开        |
| 家庭                             | 开局时的夫妻和亲属已登记；分摊开销的协议；给家人垫钱                         | 开        |
| 人情往来                         | 婚礼、生孩子、升学、搬家、做寿和白事的酒席；请帖；礼金和人情账；婚约         | 开        |
| 最近碰见                         | 最近见过谁、在哪见的                                                         | 开        |
| 类型化约会、群聊、关注、付费订阅 | 说话和协议已经覆盖                                                           | 关（ROI） |

### 日常生活与休闲

| 机制         | 做什么                                                             | 状态                                   |
| ------------ | ------------------------------------------------------------------ | -------------------------------------- |
| 身体         | 饱腹、体力和健康；吃饭和睡觉能恢复                                 | 开                                     |
| 生活需要     | 衣服、鞋、家具、家电和日杂按使用寿命磨损                           | 开                                     |
| 卫生院和学校 | 镇卫生院由医生和护士坐诊（费用交镇财政）；读书提高学历             | 开                                     |
| 休闲         | 免费的聚会（广场舞、散步）、受镇规约束的小额牌局、按小时的场所服务 | 开                                     |
| 童年         | 监护人每天付孩子的抚养费；孩子的心智按轻预算醒来；有工作年龄规定   | 开（粗粒度：没有心智的孩子不模拟身体） |
| 人生历程     | 按生命表变老、退休领养老金、双方同意才生孩子（用压缩的成长时钟）   | 开                                     |

### 多镇与人口流动

| 机制     | 做什么                                                                                                                | 状态 |
| -------- | --------------------------------------------------------------------------------------------------------------------- | ---- |
| 外来务工 | 外地人来镇上打工                                                                                                      | 开   |
| 落户     | 外来人满足居住和工作条件后申请落户                                                                                    | 开   |
| 外出务工 | 居民去外面的目的地，按 2024 年的工资和开销，往家里寄钱、回来，节前回家探亲                                            | 开   |
| 文明     | 镇与镇靠信封相连：按到岸价做贸易（含运费和运力）、迁居、公报（`civ init --preset civilization-2024-g2-v2` 或 `-x10`） | 开关 |

### 观察与鱼缸

| 机制       | 做什么                                                                                                         | 状态 |
| ---------- | -------------------------------------------------------------------------------------------------------------- | ---- |
| 社会观察端 | 只读的 `society-observe`：实时地图和人流、拖动时间轴、五部门资金流、大脑层、居民卡片、小镇图集                 | 开   |
| 一日图集   | 每个居民或地块的一天，都是已提交的条目，可以精确到每次提交来回拖（[`specs/ATLAS_DAY.md`](specs/ATLAS_DAY.md)） | 开   |
| 观察隔离   | 单独的观察者令牌；没有写入路由；分析结果从不传给居民                                                           | 开   |

### 运行与工具

| 机制     | 做什么                                                                                                                                                                                                | 状态 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 醒来窗口 | 调度器在居民醒来时推进时钟，开局错开，同一时刻的先后有序                                                                                                                                              | 开   |
| 模型网关 | 每个进程一个槽位池、自适应并发、RPM 限制、对冲请求、多个带权重的端点                                                                                                                                  | 开   |
| 账本工具 | `verify-journal`、`recover-journal`、`replicate`（只读副本）                                                                                                                                          | 开   |
| 实验室   | `fork`、`fork-at`、`replay-bench`、`ablation-bench`、`memory-exam-v2`、`decision-trace`、`diversity-report`、`milestone-brief`、`scorecard`、`vitality`、`metrics`、`diagnostics`、`lab`、`intervene` | 开   |

### 已知缺口

下面这些开关在 `county-g2` 里是开着的，但还没接线。接线门禁把它们登记为已知缺口：居民从菜单和工具都够不着它们，所以在运行里不起作用。

- `skill-tiers-v1`：W1 技能等级；二代的工作从不生成它。
- `attribute-space-v1`：品质属性批次和消费体验；生产代码里没有调用方。
- `definition-audit-v3`：属性空间审计只在测试和校准时跑，开镇时不跑。
- `presence-service-v2`：预约的上门服务；不在任何二代菜单里。
- `attestations-v1`：公开证明；不在任何二代菜单或工具里。
- `society-report-v1`：观察端月报；生产代码里没有调用方。

原因，以及按 ROI 推迟的机制表，见 `specs/SOCIETY_STATUS.md` 与 `packages/content/src/countyTown2024G2/`。

## 快速上手

需要 Node.js 22.12+、Corepack 和 pnpm 10.12.4。

```sh
corepack enable
pnpm install
pnpm --filter @aivilization/residents... build
```

真居民需要一个 OpenAI 兼容的端点：

```sh
export AIVILIZATION_LLM_ENDPOINT=https://example.invalid/v1   # 或用 --endpoint
export AIVILIZATION_LLM_API_KEY=your-key
export AIVILIZATION_LLM_MODEL=your-model                      # 或用 --model

# 40 人的鱼缸：16 户、成对竞争的店铺、开局欠债和一桩旧纠纷
pnpm residents init --root .local/open-residents/fishbowl --profile county-g2 --count 40 --seed s1
pnpm residents run  --root .local/open-residents/fishbowl --mode free --turns 6

# 观看（只读；会打印一个一次性的观察者令牌），然后打开 http://127.0.0.1:4321/ui/society
pnpm --filter @aivilization/server... build
node apps/server/dist/localRuntimeTownCliMain.js society-observe --root .local/open-residents/fishbowl

pnpm residents --help          # 所有运维命令和参数
```

- `--count 150` 或 `--count 300` 会建出完整的县城开局。要三个相连的 100 人镇：`pnpm residents civ init --root DIR --preset civilization-2024-g2-v2`，然后用 `civ run` 一个周期一个周期地推进。
- 镇子的内容是一份 `TownDefinition`：`pnpm residents definition show v0 > my-town.json`，然后 `init --definition my-town.json`。功能在开镇时选定。
- 每一轮的轨迹（消息、工具调用、token 用量、耗时）写在 `DIR/agent/<id>/` 下面。它们说明模型看到了什么、写了什么；只有已提交的事件才能说明发生了什么。`--mode free`（没有剧本目标）和 `--mode verification`（带提示的验收）是两种不同的证据。
- 网关选项：`AIVILIZATION_LLM_MAX_CONCURRENCY`、`_MIN_CONCURRENCY`、`_TARGET_LATENCY_MS`、`_MAX_RPM`、`_HEDGE_QUANTILE`、`_HEDGE_MIN_SAMPLES`、`_MAX_ATTEMPTS`、`_TIMEOUT_MS`、`_EXTRA_BODY`（JSON）、`_SESSION_FIELD`、`_SESSION_HEADER`、`_MAX_BACKPRESSURE_MS`，以及 `AIVILIZATION_LLM_ENDPOINTS`（`{endpoint, maxConcurrent, weight}` 组成的 JSON 数组）。压缩阈值是 `AIVILIZATION_RESIDENT_*`（见 `--help` 里的 `run`）。
- 一个镇子目录同一时间只能有一个写入者：先停掉 `serve` 或守护进程（`node apps/server/dist/localRuntimeTownCliMain.js resident-society --root DIR --port 4320`），再用别的 CLI 写。这个目录里有凭据和居民的私密记录，Git 会忽略它；`credentials.json` 里的管理员令牌绝不能给居民。
- `node apps/residents/scripts/town-throughput.mjs` 根据模型的延迟或 token 速率，估算每个模拟日要花多少墙钟时间；`scripts/bench-scheduler.mjs` 用脚本居民测槽位利用率。
- `pnpm --filter @aivilization/residents verify:loops --show` 打印每一次调用和居民读到的回执；`run --brain heuristic-v2`（或 `zi-c`、`zi-u`）不用模型就能跑一个镇，作对照。

## 开发

```sh
pnpm check              # 类型检查 + 测试（CI 另跑 prettier、eslint --max-warnings=0 和分片 verify:loops）
pnpm verify:loops       # 跑二代 26 工具闭环审计（apps/residents/src/verifyLoops.ts）
pnpm verify:residents   # 构建居民 CLI 并跑二代闭环审计
pnpm build              # 按拓扑顺序构建所有包和应用
pnpm fix                # prettier --write + eslint --fix

pnpm --filter @aivilization/worker exec vitest run src/tickRunner.test.ts   # 单个文件
pnpm --filter @aivilization/residents verify:<feature>                      # 编译后 CLI 的验收脚本
```

测试和源码放在一起（`*.test.ts`），跨包导入直接解析到源码，所以跑测试不用先构建。[`AGENTS.md`](AGENTS.md) 写着自动检查抓不到、要靠判断的规矩；[`CLAUDE.md`](CLAUDE.md) 是一份简短的导览。

## 仓库地图

- `packages/sim-core`：只追加的 JSONL 存储、快照、检查点、确定性随机数、重放、内容寻址 ID、整数金额。
- 领域包（纯决策和应用函数）：`economy`、`enterprise`、`credit`、`agreements`、`society`、`commerce`、`collaboration`、`information`、`governance`、`industry`、`services`、`materials`、`premises`、`knowledge`；`authority` 管主体和资源控制权交接。
- `packages/content`：只放数据，不放逻辑。里面是各份镇子定义，包括 `countyTown2024G2` 和 `civilization2024G2`。
- `packages/world`：命令 → 事件 → 投影；跨聚合编排。
- `packages/agent-runtime`、`memory`、`llm`：规划循环、记忆和模型客户端（包括模型网关）。
- `packages/observability`：轨迹、验证、指标，以及读侧的公开语言。
- `apps/worker`：运行时引擎；`src/openSociety/` 是开放居民社会。`apps/residents`：居民智能体、HTTP/CLI 适配层、实验工具。`apps/web`：观察台和 `/ui/society` 查看器。`apps/api`、`apps/server`：HTTP/SSE 和组合根。

## 由来：论文时代的运行时

这个项目最早是从零复现论文 _AIvilization v0: Toward Large-Scale Artificial Social Simulation with a Unified Agent Architecture and Adaptive Agent Profiles_ 里的机制（分层规划、双过程记忆、AMM 市场、生存小镇）。那套规范运行时还在 `apps/server` 里，带着它的观察台、访问控制、长跑和论文证据流水线。复现论文的数字已经不是目标了，但它对证据等级的要求仍然约束着所有说法。

- [`apps/server/README.md`](apps/server/README.md)：运行规范小镇、访问控制、来源追溯、长跑证据、市场数据集和规划器消融（从本 README 移过去的）。
- [`docs/PAPER_ALIGNMENT_MATRIX.md`](docs/PAPER_ALIGNMENT_MATRIX.md)：起步阶段的里程碑记录和四种证据等级。
- [`docs/SURVIVAL_TOWN_EXPERIMENT.md`](docs/SURVIVAL_TOWN_EXPERIMENT.md)、[`docs/Aivilization-paper/AIVILIZATION.md`](docs/Aivilization-paper/AIVILIZATION.md)。

## 项目文档

- [`specs/SOCIETY_ARCHITECTURE.md`](specs/SOCIETY_ARCHITECTURE.md)：商定的社会架构（可以修订的共识）。
- [`specs/SOCIETY_STATUS.md`](specs/SOCIETY_STATUS.md)：各方面的状态、开关和证据等级。
- [`specs/SOCIETY_GEN2.md`](specs/SOCIETY_GEN2.md)：代际边界和定义里的 `gen2` 部分；[`specs/README.md`](specs/README.md) 列出所有在用的规格。
- [`docs/CITY_MECHANISM_GAP_ANALYSIS.md`](docs/CITY_MECHANISM_GAP_ANALYSIS.md)：通往 Cities: Skylines 级仿真的路线图。
- [`docs/SCIENTIFIC_LIMITATIONS.md`](docs/SCIENTIFIC_LIMITATIONS.md)：证据、因果、算力和规模上的边界。
- [`docs/FRONTEND_SYSTEM.md`](docs/FRONTEND_SYSTEM.md)、[`docs/OPERATIONS_SLOS.md`](docs/OPERATIONS_SLOS.md)、[`docs/DEPLOYMENT_AND_RECOVERY.md`](docs/DEPLOYMENT_AND_RECOVERY.md)。

## 参与贡献

欢迎贡献。基本规矩、开发环境和从哪里入手，见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。重要改动记在 [`CHANGELOG.md`](CHANGELOG.md) 里。

## 许可证

[Apache-2.0](LICENSE) © AIvilization Town 贡献者。
