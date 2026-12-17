# 第二代社会（gen2）

主人 2026-12-12 决定：暂停新的制度扩建，转入"活社会验证期"，四条重做轨道并行。本文件记录代际边界和
第二代定义的结构；各机制的设计在各自的规格里，架构共识在 `SOCIETY_ARCHITECTURE.md`。

## 1. 代际边界

- **第一代**：从 v0 到 `civilization-2024-v5` 的全部定义和镇，代码冻结在 git 标签 `society-gen1`
  （`852c955e`，W5.F 之后、重做之前的主干）。
- **第二代**：主干只承载第二代契约。被替换的旧入口和机制（W1–W5 的双方同意闸门、常备单、旧的单步计划、
  W1 双边借贷与质押、担保、W3 按揭与限制性契约、W2b 私人仲裁、专利诉讼、经理指令、W4 押品执行与破产 v1/v2 开关，
  见 `SOCIETY_STATUS.md` §27.1）
  在主干上删除，不再为旧镇保留兼容代码。第一代的定义作为数据仍留在主干上，用来派生第二代定义和跑
  对照，但在主干上建出来的镇按第二代代码运行。
- **现有的镇绝不隐式升级**：第一代镇在标签上重放和续跑。

在标签上重放或续跑一座第一代镇：

```sh
git worktree add ../aivilization-gen1 society-gen1
cd ../aivilization-gen1
pnpm install
pnpm --filter @aivilization/residents... build
pnpm residents verify-journal --root /path/to/town   # 从创世完整重放：哈希链、索引、快照、状态
pnpm residents run --root /path/to/town ...          # 续跑
```

## 2. 定义里的 `gen2` 部分

`TownDefinition.gen2`（`packages/world/src/gen2Terms.ts`）可选；没有它的定义逐字节不变。带它的定义
建出第二代镇，每个子条款打开一个版本化契约（建镇时选定，写进 manifest 的 `enabledG2Features`）：

| 子条款          | 契约                          | 轨道 | 内容                                                                                                   |
| --------------- | ----------------------------- | ---- | ------------------------------------------------------------------------------------------------------ |
| `agreements`    | `agreements-v1`               | ③    | 约定、义务、担保权利、案件；点名请求端口；模板是定义里的数据（借贷、押货借贷、房产抵押、排班……）       |
| `affordances`   | `affordance-menu-v1`          | ③    | 场所、职位和城市 App 宣告带现价的动作句柄，`do(句柄)` 执行                                             |
| `habits`        | `habit-v3`（旧档 `habit-v2`） | ③    | 身体、惯性、常备单合成带居民自写容忍度的习惯；可指定供应商，涨价/断货/余额不足停下并立即把事实交还大脑 |
| `units`         | `human-units-v1`              | ③    | 居民边界上的人读单位端口（元、%、时长、"第 N 天 HH:MM"）                                               |
| `overhearing`   | `overhearing-v1`              | ②    | 当面说话被同处醒着的人听到，耳语只给被点名的人（`RESIDENT_DOSSIER_V1.md`）                             |
| `stakesFeed`    | `stakes-feed-v1`              | ②    | 利害相关方（按客观关系）自上次醒来的公开事实进路牌                                                     |
| `scheduling`    | `wake-window-v1`              | ①    | 唤醒窗口、开局错峰、同刻排序策略                                                                       |
| `opening`       | `county-opening-v1`           | ④    | 开局用哪份开局实录（县城 v2 开局或 40 人鱼缸）、规模、种子                                             |
| `circumstances` | `opening-circumstances-v1`    | ④    | 开局处境：有名有姓的欠款（记成义务）与到期日、竞争、参照收入、旧账                                     |
| `stakes`        | `stakes-v1`                   | ④    | 利害账（第一人称事实行，`context.stakes`）                                                             |
| `mood`          | `resident-mood-v3`            | ④    | 心情维度接入欠债、家计、孤立、相对损失（v2 名已被饮食切片占用）                                        |

各轨道的子条款在落地前是不透明的记录，落地时在同一个文件里换成有类型的条款。

## 3. 第一个第二代定义

`county-town-2024-g2`（`packages/content/src/countyTown2024G2/`，profile `county-g2`）是
`county-town-2024-v3` 加上 `gen2` 部分。规模与种子是建镇参数：id 不变，`gen2.opening` 条款写明开局的生成器、
规模和种子，开局（企业、家庭、租约）由它读出；镇的 `<id>@<digest>` 引用区分规模档（40 人鱼缸是同一定义的一个规模档）。建镇默认同 county-v3：`--life --vitality`、回话唤醒、
约见、陪伴需求。

40 人鱼缸（`init --profile county-g2 --count 40 --seed s1`，轨道 ④，`countyTown2024G2/fishbowl.ts`）：
十六户四十人，十家私营两两相争（面馆对食堂、小卖部对超市），四个公岗按同档私营的八五折付工资、只开
卫生院一个护士名额，三个没活干的成年人；开局十笔有名有姓的欠款（房租、学费、货款、药钱、婚事借款、
入伙借款），四组竞争，一笔各执一词的旧账，每个成年人一个开镇前月收入。结构是写死的数据，种子只改
名字、年龄、现金、编号和住处的抽取；编号按种子打乱，与禀赋无关。实验底座（ZI 大脑、预注册、打分卡
v2）见 `specs/EXPERIMENT_SUBSTRATE_V1.md`。

## 4. 收尾删除（轨道 ③b，2026-12-12）

第一代定义（v1–v5）作为数据仍在主干上，但被删除机制的条款一并删去，它们的摘要因此改变（`w4Seams`、`w5Seams`
里的钉子已更新）。删除后：借贷只有"约定 + 义务 + 担保权利"一条路（押货非占有式，执行时按债务人还持有的取走；
房产在产权登记上挂留置，执行即取得产权）；争议只有案件一条路（约定、义务或一件错事）；破产程序只有一种；
排班、补货这类"上级安排"是约定里的习惯腿，员工答应才生效；城市 App 与信息频道不再同名。
