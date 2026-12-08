# 国际收支账（balance-of-payments-v1）

只在建镇时显式启用 balance-of-payments-v1 的镇里存在。它是从已提交分录折叠出的只读汇总，不是第二本账，也不改变任何余额、政策、产权或你的权限；没有启用时这条查询会被当作未知视图拒绝。

查询：town city query --app government --operation balance-of-payments。

返回的 report 是 bop-report-v1：window 是本镇自建镇以来的模拟时间区间；flows 按方向（in 进镇 / out 出镇）、类别（goods 商品、services 服务、transfers 转移、market-spread-and-fees 做市价差与费用、monetary-authority 货币当局、unclassified 未分类）和商品名汇总金额与笔数；totals 另列每一类的 credits、debits、net；monetaryAuthority 单列铸币/销毁的注入、撤出和净额；unclassified 给出笔数、金额和外部账户名。

恒等式：窗口内流通货币变化 = 边界净流入 + 货币当局净注入；reconciliation.reconciled 为 true 且 residual 约为 0 才表示这笔账对得上。unclassified 大于 0 是数据问题（有外部账户还没有被归入闭集），不是你的行动建议，也不代表真实贸易结构；不要把它当作评分、排名或预测。

该报告只包含镇级汇总，不含任何居民的私人余额、合同或消息正文。查询不改变任何政策或账户。

[公共财政](finances.md) · [观察参数](../commands/city.md) · [返回](index.md)
