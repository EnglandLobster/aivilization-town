# 居民与地块的逐日观察接口

独立的 `society-observe` 从一个镇的 manifest 和已提交日志重建索引。浏览器只用既有只读观察凭据和同源 GET。对运行中实验先复制日志，在独立进程观察副本。不要把轮询挂到真跑进程。实例只跟随同一份追加日志。换档、截短或覆盖旧日志后要重启观察器。

## 读一天

| 范围         | 示例                                                                       |
| ------------ | -------------------------------------------------------------------------- |
| 单镇的居民   | `/observer/v1/day?day=2&resident=lk%3Ar002&commit=2448`                    |
| 三镇中的地块 | `/api/civ/day?town=lingkou&day=2&parcel=parcel-grant-centre-1&commit=2448` |
| 随地图读居民 | `/api/civ/atlas?town=lingkou&commit=2448&resident=lk%3Ar002`               |

- `day` 从 1 开始，按镇历的模拟毫秒划日，左闭右开。居民 ID 和地块 ID 二选一。镇由观察器实例或县图白名单确定。单镇用所属联邦的 townId，无联邦时用 simulationId。不能用名字关联，也不能直接拿一个镇的提交号查另一个镇。
- `commit` 是含本笔的镇内上限，0 表示建镇。也可改用 `at` 取该模拟毫秒及以前的最后一笔。两者都省略时取最新。精确回拖和切人用同一个 commit，避免同毫秒后续提交串入。切日期只改 day 就能对照同一前缀。没有记录返回空数组。
- 返回 `atlas-day-v1`。顶层 `town, day, dayLengthMs, subject, commit, at` 描述查询与截点，`entries` 按提交顺序。每条有 `commit, at, ref, kind`，时间取提交后的模拟钟，当面说话取语句时间。`ref` 是这笔日志内的零基路径，如 `worldEvents/7557` 或 `inPersonStatements/0/recipientIds/0`。可用 `(town, commit, ref)` 定位原记录。地图调同一索引，按选中居民和地图时刻返回可选的 `activityDay`。
- 当前日可有 `previousCommit`，指严格早于截点的最近一次变化，允许跨天。连播显式指定当日终点和 `view=steps`，仅以去重的提交号 `steps` 替代明细。每一站重新按该提交读地图。旧版没有时间带时仍能读手记。
- 字段见 `packages/observability/src/society/atlasDay.ts`。缺字段显示“未知”。只提供允许展示的事实，不能透传日志、交易条款、携带的记忆、私信或对话正文。居民卡仅保留公开评价原话。分析用的独立观察文档仍保留其原有访问语义。

## 给街区视图

- 按 `parcel` 追 `grant / permit / build / complete`，分别是取得土地、获批、开工、完工。有明确竣工地址才把后续地点事实也挂到该地块。原有街口的地块接入点、附近商店和经过者不自动算进楼内。日志缺地址时不补猜。
- `move` 是变更住所，`arrive` 是抵达，`open` 是开业，含义分开。完工的建造者、开业的经营者都不能直接当房主。索引只列选定事件，不能替代产权、租约、完整资金流或入住状态的回放。楼层视图如需其他事件，在 `DayIndex.record` 增加可见字段、来源与前缀测试。
- `talk` 的 resident 是说话者，other 是接收者，两方能查到同一引用。成交按完成订单去重，企业账户不算个人买卖。个人对个人的 `buy` 行以买方为 resident、卖方为 other。金额按原始分，数量按商品原单位。工时取实际结算值，开始时不使用计划时长。跨日结束记录的 durationMs 指整次会话。
- 跨镇出发、到达按 `journey` 对应。时间带只列当前镇提交的部分，跨镇去向可对照县域日报。县图的 `through` 为各镇最新模拟钟向下取整点的最小值，在场人口截至该整点，在途按未完成行程单列。镇的 `at, commit` 仍是各自最新进度。分镇独立读前缀，没有全县原子快照保证。

## 同一栋楼的前后

| 范围           | 示例                                                                              |
| -------------- | --------------------------------------------------------------------------------- |
| 一块批出的地   | `/observer/v1/day?day=4&parcel=parcel-grant-west-1&view=history&commit=262511`    |
| 开镇就有的门牌 | `/api/civ/day?town=lingkou&day=3&location=county-home-6&view=history&commit=3851` |

- `view=history` 返回 `span: 'history'` 的 `atlas-day-v1`，列出截点及以前所有天的记录，`day` 只标出当前日。地块列入批地、获批、开工、竣工，以及竣工门牌上的变更住所、开业和到访；搬走的 `move` 带 `from`，也记在原楼名下。门牌只列搬入搬出、开业、到镇、出生和竣工。
- 网页按最后一帧读一次，截点之后的行标作“之后”，拖动经历只移动整张地图的提交，不另算状态。住户按搬入记录推算，没有记录写“未见搬入”。

## 街区三层

`/observer/v1/atlas?commit=…&layer=homes|shops|money` 与 `/api/civ/atlas?town=…&layer=…` 在同一截点的地图上加 `street`（`atlas-street-v1`，字段见 `packages/observability/src/society/atlasStreet.ts`）。一次只带一层。

- `homes`：按此刻住址分组。来处 `origin` 取最后一次搬到此址的已提交记录：变更住所（带原住址）、外镇落户、从县外搬来、出生。没有记录时，与开镇住址相同写 `founding`，否则写 `unseen`。暂住在外的人仍挂在原住址，标 `away`。
- `shops`：当天到截点为止已完成订单，按订单地点或卖方企业地点归址，订单去重。路过和进店仍取同一张图里地点的 `footfall`，三者分列，不能相加。
- `money`：当天到截点为止的钱，按付款方和收款方汇总，最多 160 组，每组附最近 8 笔 `(commit, ref)`，`resident` 是能回到的个人。来源是事件里嵌套的复式记账（借方付、贷方收，一付多收按顺序配对）、跨镇货款托管与到账、运费、车费和随身带走或带来的现金。`scope` 把邻镇（三镇之间）与县外（口岸等外部账户）分开。没有记账的余额变动不进这一层。
