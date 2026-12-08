# 口岸边界流与国际收支（balance-of-payments-v1）

状态：W0 Wave 1 Track A 实现记录。证据等级：脚本与已落盘日志回放；不宣称真实运行。

## 归属与边界

- `@aivilization/economy` 新增 `boundary.ts`：边界流识别、闭集分类、纯折叠和 `bop-report-v1` 形状报告。它只依赖 `accounting.ts`，不新增包、不新增依赖边。
- `apps/worker/src/openSociety/boundary/` 是可选特性目录：策略 `balance-of-payments-v1`，默认关闭，建镇时显式启用；manifest 的 `balanceOfPaymentsPolicy` 记录版本。
- 政务口的唯一新增读取是 `city.query` 的 `government / balance-of-payments` 视图；不新增工具，工具表零增长。
- `init --balance-of-payments` 只对新建镇生效；没有 `enable-*` 回填，旧镇不改 manifest 或日志。

## 边界与恒等式

边界流直接复用 `calculateCirculatingMoneyDelta` 的流通集合（居民、企业、集体、遗产托管、国库、公共服务账户、镇银行）。一笔分录只要一侧在集合内、另一侧不在，就是边界流；两侧都在集合外（例如外面自己的资金池调仓）不是边界流。

任意窗口：

```text
流通货币变化 = 边界净流入 + 货币当局净注入
```

在线子投影只按已提交分录增量折叠（`O(entries)`，不扫全体居民）；离线报告对同一日志跑同一个事件 ACL 和同一个 economy 折叠。报告中的 `reconciliation.residual` 在容差内为 0 才标记 `reconciled: true`。

## 闭集分类

`goods`、`services`、`transfers`、`market-spread-and-fees`、`monetary-authority`、`unclassified`。

- 市场账户是商品；外部贸易是商品；医疗、教育、住房维护/升级、公共交通运营是服务；迁入/迁出是转移；做市价差是独立行；铸币、销毁、无主企业现金销毁是货币当局。
- 事件中用交易记录的钱走分录读取；投影直接改 `moneySupply` 但没有写交易的历史事件（如市场主交易、外部贸易、遗留 mint 工资、住房维护、医疗、教育、遗产销毁）按该事件自己的记录事实重建，并与实际 `moneySupply` 变化核对。
- 无法归入闭集的外部账户计入 `unclassified`，记录账户名；测试与真跑报告要求为 0。

## 读取与离线

- 在线：`town city query --app government --operation balance-of-payments`（原生 `city_query`），未启用时按未知视图拒绝。
- 离线：`pnpm --filter @aivilization/residents bop:report -- <town-dir> [--out FILE]`，只读，不改镇目录；也可在测试中用 `BOP_TOWN_ROOTS` 指定多个已落盘镇。离线证据标为 `replay`，不冒充 live。

## 验证

- `packages/economy/src/boundary.test.ts`：闭集分类、窗口、固定序列和随机交易序列的恒等式、未分类账户。
- `apps/worker/src/openSociety/boundary/*.test.ts`：默认关闭零漂移、工具表不增长、政务查询门控、市场交易/做市价差对账、`bop-report-v1` 结构校验、离线真实日志对账。
- 金样镇与 Town F 的只读副本全窗口对账：`unclassified = 0`，`residual` 在容差内；具体结果见 Track A 汇报，不写入 `SOCIETY_STATUS.md`。

## 已知限制

- 在线报告覆盖自建镇以来的整个窗口，不提供任意时间窗分页；任意窗口由离线折叠得到。
- 只接入开放实验的政务读取；canonical/分区运行、跨主机观察者读取不在本切片。
- 发现未分类账户时只报告，不自动猜测分类；新外部账户必须显式加入分类。
