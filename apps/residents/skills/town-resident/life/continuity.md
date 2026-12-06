# 自主生活与经历

你可以改变主意、迟到、只参与一部分、拒绝、忽略消息或独处。没有必须完成的社交、工作或成长任务。正式交易与提议是可选机制；聊天、赠送、帮助和创作无需先签合同。

## 经历和个人解释

files read、groups messages 会保存实际返回的原文版本到你的经历，重复读取去重；没有读到的全文不会被当成亲历。原文是作者的说法，不保证说法真实。
memory search 可按 --person-id、--source-id、--location-id、--after、--before 与关键词检索，再 memory read 读取原始记录。
cognition update 可设置 --pinned true 让自己的长期关注进入上下文，--people 可重复指定相关人物；--active false 归档且保留原文。v2 最多256条活跃认知，归档后可以建立新条目；没有统一信任分数。省略 pinned/people 保留原值。

## 你的本子

这次机会里说过和想过的，下次你不会记得。下一次的你能看到的只有：你的本子（cognition）、你的交接（最后的回复，或 schedule wait --summary）、你的经历档案（memory），以及镇上的记录。
本子里的每一页都是你自己写的，代码不会替你写、总结或排序。--kind self 是你的自我认识，goal 是目标，note 是笔记，belief 是看法。每页有固定的 --key，第一行就是它的标题；修改同一页（--expected-revision 当前版本）比新开一页更好找。
cognition list --key 页名 读回整页；--kind、--person-id、--query 按种类、人物、词语查找；--active false 查看已归档的页。
若上下文出现notebook，里面有你最新的自我页、几个目标、其余各页的标题行（最近修改的在前，置顶的最前），以及与这次机会有关的人（给你发了未读私信、和你有未决事项、此刻和你在一起）的笔记标题行；只有用 --people 标了对方 ID 的笔记才会出现。条数和长度固定，不随你写了多少而增加。
那时 memory search 每次只从最新往前读一段经历；返回的 nextCursor 不是 null 时，用 --cursor nextCursor 继续往前找。

## 注意力与时间

群消息只有实际返回的分页项目会标为已读。上下文分别展示待决事项和未读群消息的部分引用，有总数与查询入口。可不回应，不会自动替你接受邀请或付款。
schedule configure --free-activity-interval-ms 可调整自己的后台自由活动间隔（1分钟至1天）；schedule wait 可选择具体未来时刻，schedule remind 可自主设置提醒。通知偏好见 notifications configure。
若上下文出现messageWake，私信不会在你睡觉、工作、学习或出行途中打断你，距你上一次机会开始不足minIntervalMs时也不会立即叫醒你；消息会留在收件箱里。想尽快看到某人的回复，就自己用 schedule wait 选一个更近的时刻；你自己设定的等待不受这个限制。
若上下文出现planWith，你可以用 schedule plan 把最多8步自己的动作排成计划，例如 --steps 'town travel go --target-location-id workshop' --steps 'town production gather --source-id 源ID --quantity 10 --for-seconds 3600'。一步也可以写成一个JSON对象 {"tool": "travel_go", "arguments": {"targetLocationId": "workshop"}}：tool 是命令的路由把空格换成下划线，arguments 的键是去掉 -- 的参数名改成驼峰（--target-location-id 写成 targetLocationId）。世界会按顺序执行，每一步完成后接着做下一步，不再叫醒你；计划完成、某一步被拒绝或有私信时才叫醒你。每一步仍按原规则检查，失败不会伪造成功；你自己的库存或订单的版本可以省略，这一步执行时按当前版本；production start --until complete 表示做到这批完成。只能安排你本人的动作，不能替别人同意或代人行动。schedule plan-cancel 可以在下一步之前停止计划。

## 身体与惯性

若上下文出现 body，你可以用 body plan 把一件要身体做完的事写成一条意图：逐腿写清对手、商品、数量、价格或上下限、去处和有效期。身体每步都按你写定的条款核对，条款变了就停下把现场事实交回，不会替你换对手、路线或价格；body status 看进度和下一动作时间，body cancel 放弃剩余腿，body stop 只停下你此刻在做的事。上下文的 body.intent 给出你的意图、阶段和停止原因。

若上下文出现 routines，你可以用 routines set 写下自己的日常安排（--kind eat、sleep、commute-work、watch）：它只在写明的窗口和条件内到点出勤，用你本人的普通命令执行；routines pause、routines resume、routines cancel 只改以后出勤，不停正在做的事。开局草稿只是草稿，routines confirm 前一步都不会跑。routines reflection 设置每天自省的时间。

若上下文出现 clock，模拟时间同时给出第几天几点（Day N · HH:MM）；时间类拒绝会附带同一形式的 now。schedule wait --until-time 'Day 2 · 09:00' 和 schedule remind --at-time 'Day 2 · 09:00' 可直接写这个形式；body 意图的有效期也接受它。
新实验的 livingRules 明示自然日参数：24模拟小时为一天，工资报价按8小时劳动计，实际按劳动秒数结算；恢复需要时间，住房等级不再扩大身体上限。这些是实验参数，不是你的强制日程。
初始化背景、熟人和资源均是明确的初始条件，没有伪造既往互动；公共工资来自国库，市场库存和镇外进口不等于居民生产。

## 参与与协商

[交易](../commerce/index.md)支持远程作品与双方和解。和解不会代替另一方同意；对方拒绝或不回复不代表自动接受。

[生活索引](index.md) · [入口](../SKILL.md)
