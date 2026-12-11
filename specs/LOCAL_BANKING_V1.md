# LOCAL_BANKING_V1

W4 块Ⅰ：本地商业银行、货币创造与金融稳定（RFC W4 D1–D9，BC1–BC5，BA1–BA4）。六个键全部
`enabledByDefault: false`，只在建镇时由定义的 `w4.banking` 选择写入 manifest。

**证据等级：脚本 fixture**（`apps/worker/src/openSociety/banking/{w4BankingReplay,pledgeEnforcement,insolvencyV2,operations}.test.ts`）。
没有真跑案例之前，本文的任何机制都不记"真实运行"。

## 1. 两层货币（BC1–BC5）

- **央行在外。** `R_min`、`CAR_min`、`CAR_res`、LPR、风险权重、窗口利差与折扣率、存保保额与费率全部是定义数据
  （`w4.banking.regulator` 等），没有任何宪制构件能碰到。
- **准备金就是 M0 账户。** 每家银行的金库是流通账户 `bank:<bankId>`，余额存在 `w4Banking` 投影切片里（唯一真相，
  `credit` 只读不存镜像），计入持有货币。旧镇从不带这个切片，字节不变。
- **存款不是货币账户。** 存款、定期、贷款、同业、窗口借款都在 `credit` 的 `CommercialBankLedger` 里；权益是派生值。
  开户、放款（贷款记存款）、行内转账、计息与资本化、核销、P&A 承接都不动 M0。
- **只有外部对手方改变货币供给。** 窗口借款与存保赔付是外部金融账流入（`external:lender-of-last-resort`、
  `external:deposit-insurance-fund`），还款与保费是流出；供给按交易的流通差额精确变动。
- **整数分。** 所有 W4 金额是整数分，进 `AccountingTransaction` 时除以 100；利息按日计提，余数逐工具结转，
  `n` 天合计恰为 `⌊n·p·r/(10000·365)⌋`；资本比率用 BigInt 精确比较，不靠四舍五入拒绝。
- **测试钉住**：脚本每次提交后 BC1（持有 = 供给，按分）、BC2（每行资产 = 负债 + 权益，按分）、BC4（M0/C/M1/M2
  折叠自检）全部为 0 差；从创世无快照重放与实时状态逐字节相同。

## 2. 机制

| 键                         | 做什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 关键拒绝                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local-commercial-bank-v1` | 特许（实缴资本 ≥ 下限、发起人无未结破产、场所类型合格且受控，代码登记，不经裁量）；行员经章程授予 `bank.lend/rates/liquidity`；开户、存取、跨行 RTGS、定期、利率自定（无上限、无产品清单）、放贷与按揭（按揭在登记房产上同提交挂抵押、还清时解除）、还款（先付挂账利息）、核销、分红、同业拆借；日计息月资本化、定期到期、月度资产负债摘要                                                                                                                                      | `bank:capital-floor`、`bank:reserve-floor`、`bank:self-account`、`bank:withdrawal-above-deposit`、`bank:grant-suspended`、`bank:in-resolution`；金库付不出时提交 `BankPaymentRefused`（违约事实），不铸币 |
| `bank-liquidity-v1`        | 外部窗口：罚息 = LPR 1 年 + 利差；抵押闭集（持有公债、本行正常按揭）按折扣率估值、额度内不设总量上限；≤ 7 日；到期从金库扣还，扣不动则收走抵押并（处置键开时）由上级同提交申请处置                                                                                                                                                                                                                                                                                              | `liquidity:above-collateral-value`、`liquidity:term-above-maximum`、`liquidity:collateral-encumbered:<id>`                                                                                                |
| `deposit-insurance-v1`     | 每月按受保存款 × 年费率/12 向外部基金缴费（向上取整）；清算赔付每人每行 ≤ 保额，基金随即代位进入存款人顺位                                                                                                                                                                                                                                                                                                                                                                      | 键或条款缺失时 `feature-not-enabled` / `feature-not-defined`                                                                                                                                              |
| `bank-resolution-v1`       | 上级在月末 `CAR < CAR_res`、权益 < 0 或窗口违约时申请：`BankResolutionFiled` 与 W3 `InsolvencyFiled` 同提交；在任法官用不变的 W3 `insolvency.accept` 受理（中止、暂停行员授予、管理人、托管）；拍卖窗口内他行出价 P&A（承接全部存款与资产，基金按最低成本补足缺口 = 缺口 − 出价，出价行承接后仍须满足 BC3，BA4）；窗口结束无人承接则清算赔付：基金赔付受保部分，金库按 v2 顺位分配（存款人与代位基金 → 同业等普通 → 内部人存款 → 出资人），贷款留在已关闭银行上续收，月末再分配 | `bank-resolution:bid-above-gap`、`bank-resolution:not-least-cost`、`bank-resolution:no-shortfall`、`bank-resolution:self-bid`、`bank-resolution:window-closed`                                            |
| `pledge-enforcement-v1`    | 日结只记录违约事实：到期未还且有质押的 W1 借款记 `BilateralLoanDefaulted`（不过户）；担保权人宽限期后按合同方式执行：自动过户（W1 产权事实 + 经 `LocatedStockPort` 定位的实物）或司法拍卖（W3 阶梯与独立托管）                                                                                                                                                                                                                                                                  | `pledge:no-default-fact`、`pledge:not-secured-party`、`pledge:insolvency-stay`、`pledge:grace-period`、`pledge:already-enforced`                                                                          |
| `insolvency-procedure-v2`  | 建镇选择后：带一笔按揭留置的房产列入破产财产、程序内拍卖、按揭在成交提交里结清，价款留在案件托管，按揭权人以担保债权按变现额受偿（不足转普通）；分配事实写 `priorityVersion: 'v2'`；税顺位追加 `TaxClaimPort` 的债权（按 claimId 去重）                                                                                                                                                                                                                                         | v1 镇不变：`insolvency:property-lien-outstanding:<id>`                                                                                                                                                    |

## 3. 节拍（`banking/cadenceEntries.ts`）

按午夜逐日结算：计息 → 定期到期 → 窗口到期（收押与上级申请）→ 质押违约事实；月界（30 模拟日）再依次：
资产负债摘要 → 保费 → 资本测量（触发即申请）→ 已关闭银行续收再分配；受理后拍卖窗口结束的首个午夜清算赔付。
每一步的事实先应用再交下一步，一次长推进与逐日分段产生的事实（类型、时刻、payload）完全相同（测试钉住）。

## 4. 读侧

`observation/facts/w4Banking.ts` 翻译全部 27 种银行事件（未翻译恒为 0）；窗口与存保事实带 BoP v4 金融账科目。
`economy` 的 `bopV4FlowsOf` 把窗口、基金和 W3 外部公债（原记"转移"）读成金融账，写侧不变；
`computeMonetaryAggregates` 是 BC4 的唯一折叠。城市应用视图三个（摘要、窗口、存保），按键列出。

## 5. 设计取舍（本块裁决，告知主人）

- **银行 = 企业。** `bankId` 即其企业 id；W3 受理暂停的是该企业的全部章程授予，行员因此失权，不另立暂停机制。
- **上级申请走 W3 案件。** 受理理由是已提交的处置事实（`bankResolutionGround`），法官仍须在任、非当事人。
- **P&A 只做"整体承接"。** 承接全部存款；只承接受保部分的变体与拍卖竞价簿留给 W5a。出价即时成交（首个合法出价）。
- **内部人存款劣后**（BA3 的银行侧读法）；内部人贷款在放款事实上公开标记 `insider`。
- **清算后贷款续收。** 已关闭银行的借款人仍可还款（含以冻结存款抵销），月末按同一顺位再分配，直到债权清偿。
- **窗口收押的贷款离开本镇账本**（外部持有），其后续还款不在本镇账内——已知边界，见 §6。

## 6. 已知边界与 W4.F 待接

- `marketMetrics.ts` 的经济构成尚未计入商业银行金库（脚本用 `moneyHeldWithBanks` 补上）；W4.F 在构成里加一项。
- 债权人凭 `BankPaymentRefused` 走 `insolvency.file` 需要 `institutions/context.ts` 的 `verifyDefaultFacts` 认得
  `bank-refusal:` 引用（不在块Ⅰ文件内）。
- 银行认购公债（`bonds` 头寸）需要 `handlers/publicDebt.ts`（块Ⅱ）接受 `bank:` 账户；之前窗口的公债抵押只能空转。
- `metro-town-2024-v4` 的银行条款已标定（`clauses/{banking,insolvency}.ts` 的 `*_CALIBRATION`），但挂载常量保持
  `undefined`：Wave 0 的 `w4Seams.test.ts` 钉住 metro 骨架全部键关闭，且处置与 v2 需要块Ⅱ 的 W3 适配。开局银行的
  行员要等规范切面发布时指名。
- `/ui/society` 货币图层（块Ⅲ）读 `commercialDepositTotals` 与 `computeMonetaryAggregates` 即可。
