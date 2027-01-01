# 旁听与利害路牌（轨道 ②，2026-12-12，主人批准）

依据：架构再审视报告 C 第 3–5 节（推荐动作 A3）。

## 1. 当面说话可被旁听，耳语是后台（`overhearing-v1`）

- 条款：定义的 `gen2.overhearing`（`maxOverhearers` 6，`maxShown` 8）；镇里没有 `nearby` 时这条不起作用。
- 一句当面话提交时，就把旁听者定下并记进这句话（`overheardBy`）：同一处、醒着、不在路上、不是收话人的居民，
  按到场先后最多 `maxOverhearers` 人。耳语（`nearby.speak` 的 `whisper: true`，目录 v95/v96）记 `whisper: true`，
  旁人只得到"谁对谁低声说了话"。
- 旁听者各得一条经历（`overheard-<statementId>-<id>`），下次醒来上下文 `overheard` 按时间倒序列出（最多
  `maxShown` 条，给总数），`nearby.speech` 读得到（耳语不显示原话）。旁听不叫醒人，不加陪伴值，代码不转述。

## 2. 路牌按利害关系（`stakes-feed-v1`）

- 条款：定义的 `gen2.stakesFeed`（`maxLines` 12，`maxItems` 12）。
- `residentStakes`（`apps/worker/src/openSociety/stakes/residentStakes.ts`，`stake-relations-v1`）：按客观关系定利害
  相关方并写成行（我欠谁、谁欠我、未结订单和押金、东家和雇员、同卖一种货的人、同一席位或同一轮公岗的竞争者、
  未裁的案件、家人）。轨道 ④ 的 `stakes-v1`（到期日、家计、参照收入、开镇旧账）并进同一栏。
- `stakesFeed`：这些人自上次醒来起的公开事实——公开帖子、评价与回复，档案馆里写到他们的行，他们对我在卖的货的
  挂价和撤价，他们和别人之间的立案。按时间倒序（同刻按记录 id），最多 `maxItems` 条，给总数。只读，不回写世界，
  观察者分析不进来。
