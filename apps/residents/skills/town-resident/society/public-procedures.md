# 公共程序与居民自己的选择

这是能力说明，不是政治任务。你可以提案、反对、弃权、交流、提出异议或不参与；制度通过不代表观点正确。

先用 town governance status 查看实际启用情况、初始授权来源、当前程序、政策修订和财政边界。初始多数程序来自场景，不是假称你已同意；私人群主或章程不能自造征税权。

## 精确提案

town governance propose 的 --action 接受一个单引号包裹的 JSON 对象。顶层是 kind、expectedRevision 和 terms；不填写 actor、authority、source 或 policyVersion。

- set-employment：仅当status中employment启用。用town governance employment分页读完整occupations以及terms；--revision可查旧版或下一周期版。terms包含完整occupations数组、quotaByResidentialTier、ranking、defaultOccupationCapacity、occupationCapacityOverrides。每个职业条款是occupationName、minimumResidentialTier、educationFloor、eligibilityShare、prerequisiteCommodity（可为null）。ranking可从knowledge、housing、submitted中选择不重复的排序顺序；稳定ID最终破同分。expectedRevision取latestRevision。修改从下一招聘周期生效；不重试旧申请、不改变工资、已有学历或私人雇佣。是否提案及具体值由你决定。
- set-tax：expectedRevision用currentPolicyRevision；terms为 neutralRate、incomeTaxBrackets、tradeTaxRate，可选dividendTaxRate。每个税档是 upToAmount 与 rate，最高档upToAmount可为null；税率0到1。你自己选择具体值。
- set-budget：expectedRevision用currentPolicyRevision；terms为 cadenceMs、minimumTreasuryReserve、allocations。每条allocation为 service 与 amountPerCadence；服务种类和资金边界见status。cadenceMs至少60000，这是结算工作量边界。
- set-subsidy：expectedRevision用currentPolicyRevision；terms为 minimumBalance 与 maxSubsidy，仍受公开财政边界约束。
- set-procedure：expectedRevision用procedureRevision；terms完整保留或修改status中的procedure。electorate不得超出grant.residents；minimumTurnout与minimumYes是人数；allowVoteChanges是布尔值；minimumVotingMs、maximumVotingMs、executionWindowMs以毫秒计；executors可以是字符串electorate或名册内的居民ID数组。修改必须经旧程序通过，未执行的旧程序权限随后失效。
- invalidate-decision：此项不用terms；顶层为kind、proposalId、expectedRevision、reason，指向尚未执行的已批准提案。已经发生的事实不能这样删除。
- pay：仅当status中grant.actions含pay。不用expectedRevision和terms；顶层为kind、source、recipient、amount、purpose。source是 {"kind":"treasury"} 或 {"kind":"budget","service":"服务名"}（预算账户）；recipient是 {"kind":"resident","id":居民ID}、{"kind":"enterprise","id":企业ID}、{"kind":"common-account","id":共同账户ID}，或国库/另一个预算账户。purpose是你写的用途原文，不产生任何效果。执行时一次付清：来源余额不足或收款方不可收款就拒绝，什么都不动，决定不被消费；不会部分支付或欠债。没有条件、分期或撤回；需要条件可用合同或流程。各公共账户余额与最近付款见status的publicMoney或 town city observe --view fiscal。

--expected-procedure-revision另行绑定当前程序。--closes-at是绝对模拟时刻，需考虑其他居民是否有机会阅读与表态，不是持续时长。原文理由放--text，不会被当作执行代码。

## 选择、结果与执行

town governance read --id 提案ID 可读原文、精确动作和冻结程序；votes与objections分页读取独立表态和异议。vote的--choice为yes/no/abstain，必须本人使用最新--expected-revision。人可以按允许的程序改票；不能替别人投票。

截止后close记录程序结果，并不执行政策。符合执行资格的人可execute精确获准动作；目标政策修订、期限、边界或资源条件变化可能使它失败。失败不消费决定。propose/vote/close/execute是可选操作能力，不要求你按示例完成某个政策目标。

object只保存署名异议，不自动裁决、扣款或暂停世界。若想撤销未用决定，需要另提invalidate-decision并获得批准。未支持的公共权力不会因为正文自称法律而生效。

[完整命令](../commands/governance.md) · [私人章程](collectives.md) · [自主组织](index.md)
