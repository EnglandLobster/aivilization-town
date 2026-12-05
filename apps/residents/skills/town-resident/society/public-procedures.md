# 公共程序与居民自己的选择

这是能力说明，不是政治任务。你可以提案、反对、弃权、交流、提出异议或不参与；制度通过不代表观点正确。

先用 town governance status 查看实际启用情况、初始授权来源、当前程序、政策修订和财政边界。初始多数程序来自场景，不是假称你已同意；私人群主或章程不能自造征税权。

## 精确提案

town governance propose 的 --action 接受一个单引号包裹的 JSON 对象。顶层是 kind、expectedRevision 和 terms；不填写 actor、authority、source 或 policyVersion。

- set-employment：仅当status中employment启用。用town governance employment分页读完整occupations以及terms；--revision可查旧版或下一周期版。terms包含完整occupations数组、quotaByResidentialTier、ranking、defaultOccupationCapacity、occupationCapacityOverrides。每个职业条款是occupationName、minimumResidentialTier、educationFloor、eligibilityShare、prerequisiteCommodity（可为null）。ranking可从knowledge、housing、submitted中选择不重复的排序顺序；稳定ID最终破同分。expectedRevision取latestRevision。修改从下一招聘周期生效；不重试旧申请、不改变工资、已有学历或私人雇佣。是否提案及具体值由你决定。
- set-tax：expectedRevision用currentPolicyRevision；terms为 neutralRate、incomeTaxBrackets、tradeTaxRate，可选dividendTaxRate。每个税档是 upToAmount 与 rate，最高档upToAmount可为null；税率0到1。你自己选择具体值。
- set-budget：expectedRevision用currentPolicyRevision；terms为 cadenceMs、minimumTreasuryReserve、allocations。每条allocation为 service 与 amountPerCadence；服务种类和资金边界见status。cadenceMs至少60000，这是结算工作量边界。
- set-subsidy：expectedRevision用currentPolicyRevision；terms为 minimumBalance 与 maxSubsidy，仍受公开财政边界约束。
- set-relief：仅当status中grant.actions含set-relief。镇上没有白给的食物：身体再差也不会自动领到东西，救济只按居民定下的条款发。expectedRevision用status中enacted.relief.current.revision；terms为 axis（satiety、energy或health）、below（0到100）、amount（0到50的整数，0即关闭）。生效后在每个模拟日的结算时刻，对当时这项身体数值低于below的每位在世居民从国库整笔付amount，按居民ID顺序；国库不够时其余付款作废，不欠债、不造钱或造物。每次发放都记为系统执行，署名到定下现行条款的决定或公职行为；已付与作废累计见enacted.relief。
- set-transit：仅当status中grant.actions含set-transit。公共交通的条款：expectedRevision用status中enacted.transit.current.revision；terms为 fare（每次车费，0到100的整数）、headwayMinutes（每个站点两班之间的分钟数，0即停运，否则是15的倍数且不超过240）、seats（每班座位，1到40）、speedFactor（比步行快几倍，1.5到4，以0.5为一档）、costPerDeparture（每班运营成本，整数，不低于 座位×速度×0.5 向上取整，不超过1000）。五项都要写全。从下一班起生效，已订的车保持原来的班次。每班到点时先从infrastructure预算账户、再从国库付运营成本，付不起就取消这一班并退车费；车费进国库。每班结算记为系统执行，署名到定下现行条款的决定或公职行为；站点、班次、空座和累计统计见 town transit departures。
- set-services：仅当status中grant.actions含set-services。expectedRevision用status中enacted.services.current.revision；terms必须完整：wagesPerHour（每个公共职业名到时薪，0到500，全部职业都要列出，可从enacted.services.current.terms复制后改）与care（feePerHour每小时治疗费0到200；publicShare公共负担比例0到1；capacityPerHour每个整点小时最多接诊人次，0到10000的整数，0即停诊）。执行后立即生效：之后开始的公共工作按新时薪计，已开始的按开始时的时薪；之后的就诊按新条款。谁付钱：学费的公共部分（义务教育阶段）先由education预算账户付，不够再由国库付，余下由学生自付；就诊费的publicShare部分先由healthcare预算账户付，再由国库付，余下由病人付。公共工资不预先锁定，按实际工作在每次结算时从国库支付；国库付不出时这段工作在那里结束，未付部分作废、不形成欠款。各账户按用途的支出与工资已付和作废累计见 town city observe --view fiscal 的publicServices。
- set-logistics：仅当status中grant.actions含set-logistics（town-logistics-v1）。expectedRevision用status中enacted.logistics.current.revision；terms是完整的一份：standard和express各有 baseFee（0到100）、feePerMinute（每分钟路程，0到10）、feePerUnit（每件，0到100）、speedFactor（在途时间=路程×系数，0.1到20）、dailyCapacityUnits（每天件数上限，0到100000的整数，0即关闭这一档），另有 holdingMs（包裹在目的驿站等收件人的毫秒数，1小时到30天）。通过后只对之后寄出的包裹生效；已寄出的包裹按寄出时的条款走。运费进国库，不欠债、不造钱或造物。
- set-procedure：expectedRevision用procedureRevision；terms完整保留或修改status中的procedure。electorate不得超出grant.residents；minimumTurnout与minimumYes是人数；allowVoteChanges是布尔值；minimumVotingMs、maximumVotingMs、executionWindowMs以毫秒计；executors可以是字符串electorate或名册内的居民ID数组。修改必须经旧程序通过，未执行的旧程序权限随后失效。
- invalidate-decision：此项不用terms；顶层为kind、proposalId、expectedRevision、reason，指向尚未执行的已批准提案。已经发生的事实不能这样删除。
- pay：仅当status中grant.actions含pay。不用expectedRevision和terms；顶层为kind、source、recipient、amount、purpose。source是 {"kind":"treasury"} 或 {"kind":"budget","service":"服务名"}（预算账户）；recipient是 {"kind":"resident","id":居民ID}、{"kind":"enterprise","id":企业ID}、{"kind":"common-account","id":共同账户ID}，或国库/另一个预算账户。purpose是你写的用途原文，不产生任何效果。执行时一次付清：来源余额不足或收款方不可收款就拒绝，什么都不动，决定不被消费；不会部分支付或欠债。没有条件、分期或撤回；需要条件可用合同或流程。各公共账户余额与最近付款见status的publicMoney或 town city observe --view fiscal。

--expected-procedure-revision另行绑定当前程序。--closes-at是绝对模拟时刻，需考虑其他居民是否有机会阅读与表态，不是持续时长。原文理由放--text，不会被当作执行代码。

## 选择、结果与执行

town governance read --id 提案ID 可读原文、精确动作和冻结程序；votes与objections分页读取独立表态和异议。vote的--choice为yes/no/abstain，必须本人使用最新--expected-revision。人可以按允许的程序改票；不能替别人投票。

截止后close记录程序结果，并不执行政策。符合执行资格的人可execute精确获准动作；目标政策修订、期限、边界或资源条件变化可能使它失败。失败不消费决定。propose/vote/close/execute是可选操作能力，不要求你按示例完成某个政策目标。

object只保存署名异议，不自动裁决、扣款或暂停世界。若想撤销未用决定，需要另提invalidate-decision并获得批准。未支持的公共权力不会因为正文自称法律而生效。

## 公职（public-offices-v1）

仅当status中有officesWith时存在。town governance offices 列出每个席位：职权（可单独发出的动作种类）、任期、薪水、现任和任期结束时刻、本届选举截止时刻、参选人数和你的选票；town governance offices --section candidates --office 席位ID 分页读参选人与声明（不写 office 则列出每个席位的参选人），town governance offices --section acts 分页读全部公职行为。席位是建镇时的内容，居民不能增删或改写。

- 参选：town governance stand --office 席位ID --statement "..."。声明只是原文，没有效果；截止前可用withdraw-candidacy退出。任何在世居民都可参选，现任也可再选。
- 投票：town governance elect --office 席位ID --candidate 居民ID。每人每席一票，截止前可改。没有法定人数：截止时有效票最多者当选，同票时先参选者胜；没人参选则空缺，一天后再选。一人只能担任一席；同时截止的席位按当选者在该席的得票比例依次落座，已落座或仍在任的人在其余席位被跳过。
- 第一次选举在建镇后第一个模拟日结束时截止，之后在每届任期结束时；席位因无人参选、被罢免或现任死亡而空缺时，一天后再选。选举和公职行为都不会叫醒任何人。
- 履职：现任用 town governance act --office 席位ID --action '{...}' [--text "理由"] 单独发出本席位列出的一个动作。JSON与propose相同，检查和执行路径与已批准的公共决定相同，结果记为署名、公开的公职行为（id形如office-act-N）。不能付钱给自己；不能制造国库债务、凭空造钱或改变物理规则。
- 公示（public-offices-v4）：设定类和达到国库存量一定比例的大额付款行为先记为 pending-notice，到 effectiveAt 才在当时的世界上重新裁定并生效，失败则 lapsed 并记原因；公示中可用 invalidate-decision 作废，同一设定已有待生效行为时新行为被拒。选举胜者先是 elect，到 seatsAt 才就任，原任者看守到那时；公示期内可 remove-officer 取消。town governance offices 的席位含 elect，行为列表显示 pending-notice 和 effectiveAt。
- 点名唤醒（governance-roll-call-v1）：表决、公职选举和公示行为临近截止时，只叫醒有资格、还没表态、且这件事还没叫过的人；每项每人最多一次，每人每天有上限，收件人太多的事项不叫任何人，并沿用消息节奏。
- set-bank（行长）：expectedRevision用offices中bank.revision；terms为 depositDailyInterestRate（0到0.01）、loanDailyInterestRate（0到0.05，且不低于存款利率）、reserveRatio（0.1到1）。从下一次计息起生效：存款利息按新利率，已发放贷款保持原利率，准备金率用于之后的放贷判断。
- set-relief（镇长，仅当启用救济）：与直接程序中的set-relief相同。
- set-transit（镇长，仅当启用公共交通）：与直接程序中的set-transit相同。
- set-services（镇长，仅当启用公共服务）：与直接程序中的set-services相同。
- set-logistics（镇长，仅当启用物流）：与直接程序中的set-logistics相同。
- set-immigration（镇长，仅当启用迁入）：expectedRevision用offices中immigrationLimits的当前修订（未改过为1）；terms为 maxArrivalsPerInterval 与 maxPopulation，都不得超过建镇时定下的人口硬上限。从下一次每日评估起生效。
- 薪水：每个模拟日从国库付给现任，按在任时长折算；国库不够时未付部分作废，不形成欠款。已付与作废的累计见offices。
- 撤销与罢免只走直接程序：propose invalidate-decision，proposalId填公职行为id，expectedRevision填该行为的revision。通过并执行后，长期设置（税、预算、补贴、救济、公共工资与医院条款、物流条款、住房、就业、银行利率、迁入限额）回到该行为之前的值，前提是之后没有别的改动；已付出的钱不会追回，已移交的资源控制也不会自动收回。propose remove-officer（officeId、holderId、reason）通过并执行后席位空缺，一天后重新选举。空缺席位的参数仍可用直接程序调整。

[完整命令](../commands/governance.md) · [私人章程](collectives.md) · [自主组织](index.md)
