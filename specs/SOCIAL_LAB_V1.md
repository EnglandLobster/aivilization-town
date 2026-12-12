# 实验台与社交补完（Item 27，2026-12-11）

来源：`/tmp/opencode/reference-mechanism-study.md`（三个参考项目对照，第 7 节"只借三样"）和
Harness v2 真跑报告。借的是方法，不借结论。四条不借：不用大模型当环境裁判；不做全员同步轮询、
每次重建完整提示；不把行为规律或奖励公式写进提示词；不由环境替居民改人设。系统提示词与工具数组
对同镇全员逐字节一致，本轮没有改动它们（`resident-agent-prompt-v18`、`open-capabilities-v93` 不变）。

证据等级：下面全部是 `脚本`。没有做真跑。

## 1. 观察实验台（读侧，零世界副作用）

| 名称                         | 入口                                                                            | 做什么                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tool-diagnostics-v1`        | `residents diagnostics --root DIR [--out F]`                                    | 按工具和 `town` 操作统计调用、成功 / 被拒（镇规则拒绝）/ 失败（没到规则）/ 未执行，前五报错原文，同一次醒来里改对的比例，被路由的旧写法计数。只读驱动痕迹                                                  |
| `experiment-scorecard-v1`    | `residents scorecard --root DIR [--out F]`                                      | 七条事先登记的规律（阈值冻结、表格内容寻址），每条 pass / partial / fail / no-data；样本为 0 或低于最小样本一律 no-data。另列本镇开着的机制操作谁也没调用的清单                                            |
| `counterfactual-lab-v1` 分叉 | `residents fork --root SRC --out NEW`                                           | 停着的镇在最后一次提交处逐字节复制；源目录 SHA-256 清单前后一致，复制件与源一致，`fork.json` 记源摘要、版本、头哈希                                                                                        |
| `counterfactual-lab-v1` 干预 | `residents intervene --root ARM --id N --draw-seed S --share 0.2 --amount 5000` | 从镇外账户 `external:counterfactual-intervention` 给按种子抽中的一部分活着的居民发钱；每笔是带平衡交易的 `DefinitionTransferPosted`（kind `intervention`），BoP 记"转移"，钱守恒、可从创世重放；同 id 幂等 |

规律表（`SCORECARD_LAWS_V1`）：边界流全部有科目、财富基尼在 [0.30, 0.85]、昼多夜少、同一商品镇内
有价差、意外之财的边际消费倾向在 [0.05, 0.90]、对话有来有回（24 小时内回应）、约见多数兑现。
阈值是开跑前的仓库选择，不是校准；只出现在读侧，不进任何提示词。

## 2. 约见与社交需求（建镇时选择，默认关闭）

- `appointments-v1`（`init --appointments`，`county-v3`/`metro-v4` 默认带）：`town appointment.propose`
  一种类型（谈生意、面试、聊天、办事）、地点、开始时间，约一到三人。只有受邀者本人 `accept` 才约束他；
  可拒绝或另提时间（改期关闭旧约，大家重新答复）。成立后各方身体按步行估时提前出发（普通 `go` 意图，
  `origin: appointment`），开始时间加 15 分钟时记录谁到了谁没到；无人答应的约在开始时失效。每一步给相关
  的人各一条经历，人物页的交往事实自然带上。到点忙着的人（醒着、有活动、有别的意图）下个检查点再试，
  一直走不了就是没到，不替他取消别的事。
- `social-need-v1`（`init --social-need`，同上默认带）：陪伴值 0–100，在 72 小时窗口里从 0 起折叠：
  每小时降 2，一句**双向**当面交谈（对方在窗口内也对他当面说过话）加 8，一次赴约加 25。消息、帖子、
  笔记和自述都不算。只在本人状态头里写一行事实（上次与人来往的时刻、陪伴值），没有说教，规则不读它。
  本轮不作用于效率和患病（留待有真跑数据后再定）。

## 3. 小模型友好

- `tiered-history-v1`（`init --tiered-history`，任何档案都不默认）：本人经历按天折叠计数（种类、提到最多
  的人和地点），上下文给最近 3 天逐日、4–28 天按周、到 120 天按 30 天；原始经历列表只留 5 条。只计数，
  不挑重点。
- 同日精简（`AIVILIZATION_RESIDENT_SLIM_SAME_DAY`）已于 2026-12-12 删除，由小模型档的有界档案
  （`dossier-v1`，`RESIDENT_DOSSIER_V1.md`）取代。
- `verify:model-replay`（`model-replay-v1`）：从存档对话重建居民真实发出的请求，按种子抽样原样发给目标
  端点，统计格式合法、工具调用、工具名命中、参数 JSON 合法、与居民原调用首个工具相同、拒答、长度截断
  与延迟分位。`pnpm --filter @aivilization/residents verify:model-replay` 是自检；真用时加
  `-- --root DIR --endpoint URL --model M`。

## 4. Harness v2 真跑问题

- P1 `bank.rates.post`：机制只读 `demand-deposit` 与 `term-deposit`，行长挂的"活期存款""定期存款30天"
  原样存下、实际利率仍是 0。现在常见中英文名映射到这两个产品，第一个定期名定唯一的定期利率，其余挂作
  公告；回执逐行写明每行管什么。
- P2 `feature.invoke` 55 次：不是静默失败，是 `brain-call-mix` 把成功的机制操作记成了未知能力；已按操作名
  分类。旧写法（`feature_invoke` 工具名、`feature.invoke` 当命令、`enterprise.ledger.statement` 这种组名前缀）
  现在按当前名字运行，结果里带一次 `routedAs`，痕迹记 `legacy` 供诊断统计。
- 连续运行：`run --mode free --until-ms T` 或 `--hours H`，到点醒来与回话醒来都被真实消费，时钟只在两次
  醒来之间走，停在 T，不越过。

## 5. 限制

全部只有脚本证据；规律阈值未校准；分叉只能在最后一次提交处；干预只有"发钱"一种；约见只步行；
陪伴值不影响效率；分层经历不含世界事实以外的东西（例如没有自省文本）；回放体检只测格式可靠性。
