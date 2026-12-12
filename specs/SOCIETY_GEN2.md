# 第二代社会（gen2）

主人 2026-12-12 决定：暂停新的制度扩建，转入"活社会验证期"，四条重做轨道并行。本文件记录代际边界和
第二代定义的结构；各机制的设计在各自的规格里，架构共识在 `SOCIETY_ARCHITECTURE.md`。

## 1. 代际边界

- **第一代**：从 v0 到 `civilization-2024-v5` 的全部定义和镇，代码冻结在 git 标签 `society-gen1`
  （`852c955e`，W5.F 之后、重做之前的主干）。
- **第二代**：主干只承载第二代契约。被替换的旧入口（W1–W5 的双方同意闸门、常备单、旧的单步计划等）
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

| 子条款          | 契约                 | 轨道 | 内容                                                                       |
| --------------- | -------------------- | ---- | -------------------------------------------------------------------------- |
| `agreements`    | `agreements-v1`      | ③    | 约定、义务、案件；点名请求端口；模板是定义里的数据                         |
| `affordances`   | `affordance-menu-v1` | ③    | 场所、职位和城市 App 宣告带现价的动作句柄，`do(句柄)` 执行                 |
| `habits`        | `habit-v2`           | ③    | 身体、惯性、常备单合成带居民自写容忍度的习惯                               |
| `units`         | `human-units-v1`     | ③    | 居民边界上的人读单位端口（元、%、时长、"第 N 天 HH:MM"）                   |
| `overhearing`   | `overhearing-v1`     | ②    | 当面说话被同处醒着的人听到，耳语只给被点名的人（`RESIDENT_DOSSIER_V1.md`） |
| `stakesFeed`    | `stakes-feed-v1`     | ②    | 利害相关方（按客观关系）自上次醒来的公开事实进路牌                         |
| `scheduling`    | `wake-window-v1`     | ①    | 唤醒窗口、开局错峰、同刻排序策略                                           |
| `circumstances` | 开局处境             | ④    | 开局的处境事实                                                             |
| `stakes`        | `stakes-v1`          | ④    | 利害账                                                                     |
| `mood`          | `resident-mood-v2`   | ④    | 心情维度接入欠债、家计、孤立、相对损失                                     |

各轨道的子条款在落地前是不透明的记录，落地时在同一个文件里换成有类型的条款。

## 3. 第一个第二代定义

`county-town-2024-g2`（`packages/content/src/countyTown2024G2/`，profile `county-g2`）是
`county-town-2024-v3` 加上 `gen2` 部分。规模与种子是建镇参数，id 不变，镇的 `<id>@<digest>` 引用
区分规模档（40 人鱼缸是同一定义的一个规模档）。建镇默认同 county-v3：`--life --vitality`、回话唤醒、
约见、陪伴需求。
