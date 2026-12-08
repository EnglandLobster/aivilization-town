/**
 * Platform reference, never a proposed resident institution or mandatory scenario. Commands are
 * marked for rendering per driver (`renderGuide`, applied by `residentSkillPages`).
 */
export function societySkillPages(
  options: { readonly balanceOfPayments?: boolean } = {},
): Readonly<Record<string, string>> {
  return {
    'society/finances.md': `# 公共财政事实

用 ⟦town city observe --view fiscal⟧ 主动查询当前国库余额与已记录的税款、补贴分类汇总。余额是当前存量，不表示过去有没有收支。

启用公共付款（resident-public-payments-v1）的镇里，结果另有publicMoney：国库和每个预算账户的当前余额，以及最近执行的公共付款。预算每期从国库划入预算账户的钱仍是公共的钱，只能经公共程序批准的pay动作付出，见[公共程序](public-procedures.md)。

这是原事件的有限查询，非完整国库总账。只覆盖返回的 supportedEventTypes；其他复合结算中的税款、工资、公共预算、托管等不在范围内，不能用这些分类与余额作完整对账。

groups中的每项amount/count只属于本页扫描范围，来源treasury与mint分开。旧未标来源的补贴仍按原规则视为mint。不给他人姓名、私人余额或合同正文，也不替你解释因果。

每页最多扫描128个提交、2048个世界事件。nextCursor非空时，用 ⟦town city observe --view fiscal --cursor '<原值>'⟧ 查更早范围；即使空页也可能有下一页。不要为此视图使用section/offset/limit。historyThroughRevision固定这组历史分页的上界；currentTreasury.observedAtRevision标明本次余额时点，两者可能不同。

政策通过 ⟦town governance status⟧ 查询，具体税制等通过 ⟦town city observe --view rules --section index⟧ 找到。你可以自己比较原始事实、写下不同解释或提出政策；查询不改变任何政策。

[观察参数](../commands/city.md) · [返回](index.md)
`,
    ...(options.balanceOfPayments === true
      ? {
          'society/balance-of-payments.md': `# 国际收支账（balance-of-payments-v1）

只在建镇时显式启用 balance-of-payments-v1 的镇里存在。它是从已提交分录折叠出的只读汇总，不是第二本账，也不改变任何余额、政策、产权或你的权限；没有启用时这条查询会被当作未知视图拒绝。

查询：⟦town city query --app government --operation balance-of-payments⟧。

返回的 report 是 bop-report-v1：window 是本镇自建镇以来的模拟时间区间；flows 按方向（in 进镇 / out 出镇）、类别（goods 商品、services 服务、transfers 转移、market-spread-and-fees 做市价差与费用、monetary-authority 货币当局、unclassified 未分类）和商品名汇总金额与笔数；totals 另列每一类的 credits、debits、net；monetaryAuthority 单列铸币/销毁的注入、撤出和净额；unclassified 给出笔数、金额和外部账户名。

恒等式：窗口内流通货币变化 = 边界净流入 + 货币当局净注入；reconciliation.reconciled 为 true 且 residual 约为 0 才表示这笔账对得上。unclassified 大于 0 是数据问题（有外部账户还没有被归入闭集），不是你的行动建议，也不代表真实贸易结构；不要把它当作评分、排名或预测。

该报告只包含镇级汇总，不含任何居民的私人余额、合同或消息正文。查询不改变任何政策或账户。

[公共财政](finances.md) · [观察参数](../commands/city.md) · [返回](index.md)
`,
        }
      : {}),
    'society/public-procedures.md': `# 公共程序与居民自己的选择

这是能力说明，不是政治任务。你可以提案、反对、弃权、交流、提出异议或不参与；制度通过不代表观点正确。

先用 ⟦town governance status⟧ 查看实际启用情况、初始授权来源、当前程序、政策修订和财政边界。初始多数程序来自场景，不是假称你已同意；私人群主或章程不能自造征税权。

## 精确提案

⟦town governance propose⟧ 的 ⟦--action⟧ 接受一个单引号包裹的 JSON 对象。顶层是 kind、expectedRevision 和 terms；不填写 actor、authority、source 或 policyVersion。

- set-employment：仅当status中employment启用。用⟦town governance employment⟧分页读完整occupations以及terms；⟦--revision⟧可查旧版或下一周期版。terms包含完整occupations数组、quotaByResidentialTier、ranking、defaultOccupationCapacity、occupationCapacityOverrides。每个职业条款是occupationName、minimumResidentialTier、educationFloor、eligibilityShare、prerequisiteCommodity（可为null）。ranking可从knowledge、housing、submitted中选择不重复的排序顺序；稳定ID最终破同分。expectedRevision取latestRevision。修改从下一招聘周期生效；不重试旧申请、不改变工资、已有学历或私人雇佣。是否提案及具体值由你决定。
- set-tax：expectedRevision用currentPolicyRevision；terms为 neutralRate、incomeTaxBrackets、tradeTaxRate，可选dividendTaxRate。每个税档是 upToAmount 与 rate，最高档upToAmount可为null；税率0到1。你自己选择具体值。
- set-budget：expectedRevision用currentPolicyRevision；terms为 cadenceMs、minimumTreasuryReserve、allocations。每条allocation为 service 与 amountPerCadence；服务种类和资金边界见status。cadenceMs至少60000，这是结算工作量边界。
- set-subsidy：expectedRevision用currentPolicyRevision；terms为 minimumBalance 与 maxSubsidy，仍受公开财政边界约束。
- set-relief：仅当status中grant.actions含set-relief。镇上没有白给的食物：身体再差也不会自动领到东西，救济只按居民定下的条款发。expectedRevision用status中enacted.relief.current.revision；terms为 axis（satiety、energy或health）、below（0到100）、amount（0到50的整数，0即关闭）。生效后在每个模拟日的结算时刻，对当时这项身体数值低于below的每位在世居民从国库整笔付amount，按居民ID顺序；国库不够时其余付款作废，不欠债、不造钱或造物。每次发放都记为系统执行，署名到定下现行条款的决定或公职行为；已付与作废累计见enacted.relief。
- set-transit：仅当status中grant.actions含set-transit。公共交通的条款：expectedRevision用status中enacted.transit.current.revision；terms为 fare（每次车费，0到100的整数）、headwayMinutes（每个站点两班之间的分钟数，0即停运，否则是15的倍数且不超过240）、seats（每班座位，1到40）、speedFactor（比步行快几倍，1.5到4，以0.5为一档）、costPerDeparture（每班运营成本，整数，不低于 座位×速度×0.5 向上取整，不超过1000）。五项都要写全。从下一班起生效，已订的车保持原来的班次。每班到点时先从infrastructure预算账户、再从国库付运营成本，付不起就取消这一班并退车费；车费进国库。每班结算记为系统执行，署名到定下现行条款的决定或公职行为；站点、班次、空座和累计统计见 ⟦town transit departures⟧。
- set-services：仅当status中grant.actions含set-services。expectedRevision用status中enacted.services.current.revision；terms必须完整：wagesPerHour（每个公共职业名到时薪，0到500，全部职业都要列出，可从enacted.services.current.terms复制后改）与care（feePerHour每小时治疗费0到200；publicShare公共负担比例0到1；capacityPerHour每个整点小时最多接诊人次，0到10000的整数，0即停诊）。执行后立即生效：之后开始的公共工作按新时薪计，已开始的按开始时的时薪；之后的就诊按新条款。谁付钱：学费的公共部分（义务教育阶段）先由education预算账户付，不够再由国库付，余下由学生自付；就诊费的publicShare部分先由healthcare预算账户付，再由国库付，余下由病人付。公共工资不预先锁定，按实际工作在每次结算时从国库支付；国库付不出时这段工作在那里结束，未付部分作废、不形成欠款。各账户按用途的支出与工资已付和作废累计见 ⟦town city observe --view fiscal⟧ 的publicServices。
- set-logistics：仅当status中grant.actions含set-logistics（town-logistics-v1）。expectedRevision用status中enacted.logistics.current.revision；terms是完整的一份：standard和express各有 baseFee（0到100）、feePerMinute（每分钟路程，0到10）、feePerUnit（每件，0到100）、speedFactor（在途时间=路程×系数，0.1到20）、dailyCapacityUnits（每天件数上限，0到100000的整数，0即关闭这一档），另有 holdingMs（包裹在目的驿站等收件人的毫秒数，1小时到30天）。通过后只对之后寄出的包裹生效；已寄出的包裹按寄出时的条款走。运费进国库，不欠债、不造钱或造物。
- set-procedure：expectedRevision用procedureRevision；terms完整保留或修改status中的procedure。electorate不得超出grant.residents；minimumTurnout与minimumYes是人数；allowVoteChanges是布尔值；minimumVotingMs、maximumVotingMs、executionWindowMs以毫秒计；executors可以是字符串electorate或名册内的居民ID数组。修改必须经旧程序通过，未执行的旧程序权限随后失效。
- invalidate-decision：此项不用terms；顶层为kind、proposalId、expectedRevision、reason，指向尚未执行的已批准提案。已经发生的事实不能这样删除。
- pay：仅当status中grant.actions含pay。不用expectedRevision和terms；顶层为kind、source、recipient、amount、purpose。source是 {"kind":"treasury"} 或 {"kind":"budget","service":"服务名"}（预算账户）；recipient是 {"kind":"resident","id":居民ID}、{"kind":"enterprise","id":企业ID}、{"kind":"common-account","id":共同账户ID}，或国库/另一个预算账户。purpose是你写的用途原文，不产生任何效果。执行时一次付清：来源余额不足或收款方不可收款就拒绝，什么都不动，决定不被消费；不会部分支付或欠债。没有条件、分期或撤回；需要条件可用合同或流程。各公共账户余额与最近付款见status的publicMoney或 ⟦town city observe --view fiscal⟧。

⟦--expected-procedure-revision⟧另行绑定当前程序。⟦--closes-at⟧是绝对模拟时刻，需考虑其他居民是否有机会阅读与表态，不是持续时长。原文理由放⟦--text⟧，不会被当作执行代码。

## 选择、结果与执行

⟦town governance read --id 提案ID⟧ 可读原文、精确动作和冻结程序；votes与objections分页读取独立表态和异议。vote的⟦--choice⟧为yes/no/abstain，必须本人使用最新⟦--expected-revision⟧。人可以按允许的程序改票；不能替别人投票。

截止后close记录程序结果，并不执行政策。符合执行资格的人可execute精确获准动作；目标政策修订、期限、边界或资源条件变化可能使它失败。失败不消费决定。propose/vote/close/execute是可选操作能力，不要求你按示例完成某个政策目标。

object只保存署名异议，不自动裁决、扣款或暂停世界。若想撤销未用决定，需要另提invalidate-decision并获得批准。未支持的公共权力不会因为正文自称法律而生效。

## 公职（public-offices-v1）

仅当status中有officesWith时存在。⟦town governance offices⟧ 列出每个席位：职权（可单独发出的动作种类）、任期、薪水、现任和任期结束时刻、本届选举截止时刻、参选人数和你的选票；⟦town governance offices --section candidates --office 席位ID⟧ 分页读参选人与声明（不写 office 则列出每个席位的参选人），⟦town governance offices --section acts⟧ 分页读全部公职行为。席位是建镇时的内容，居民不能增删或改写。

- 参选：⟦town governance stand --office 席位ID --statement "..."⟧。声明只是原文，没有效果；截止前可用⟦withdraw-candidacy‖governance withdraw-candidacy⟧退出。任何在世居民都可参选，现任也可再选。
- 投票：⟦town governance elect --office 席位ID --candidate 居民ID⟧。每人每席一票，截止前可改。没有法定人数：截止时有效票最多者当选，同票时先参选者胜；没人参选则空缺，一天后再选。一人只能担任一席；同时截止的席位按当选者在该席的得票比例依次落座，已落座或仍在任的人在其余席位被跳过。
- 第一次选举在建镇后第一个模拟日结束时截止，之后在每届任期结束时；席位因无人参选、被罢免或现任死亡而空缺时，一天后再选。选举和公职行为都不会叫醒任何人。
- 履职：现任用 ⟦town governance act --office 席位ID --action '{...}' [--text "理由"]‖governance act --office 席位ID --action '{...}' --text 理由（可省略）⟧ 单独发出本席位列出的一个动作。JSON与propose相同，检查和执行路径与已批准的公共决定相同，结果记为署名、公开的公职行为（id形如office-act-N）。不能付钱给自己；不能制造国库债务、凭空造钱或改变物理规则。
- 公示（public-offices-v4）：设定类和达到国库存量一定比例的大额付款行为先记为 pending-notice，到 effectiveAt 才在当时的世界上重新裁定并生效，失败则 lapsed 并记原因；公示中可用 invalidate-decision 作废，同一设定已有待生效行为时新行为被拒。选举胜者先是 elect，到 seatsAt 才就任，原任者看守到那时；公示期内可 remove-officer 取消。⟦town governance offices⟧ 的席位含 elect，行为列表显示 pending-notice 和 effectiveAt。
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
`,
    'society/courts.md': `# 法院与镇史

## 法院（town-courts-v1）

只在镇上启用时存在（上下文governance里有courts，town reference有COURTS）。费用、上限和期限以town reference的COURTS为准。

- 起诉：你是某个订单、押金或付款请求的当事人，就可以告另一方：⟦town courts file --record-kind order --record-id 订单ID --claim '发生了什么' --remedy-sought '你要求什么'⟧。付款请求有多个付款人时加 ⟦--respondent-id⟧。起诉时立刻从你的余额付诉讼费给国库。一条记录同时只能有一个未结案件；待审案件满了会被拒绝。诉状是你自己的话，案件挂着真实的记录。
- 应诉：对方会被告知（上下文courts里的yourCases，启用时会叫醒对方），可以 ⟦town courts answer --id case-N --text '自己的话'⟧ 回答一次。
- 裁决：由民选法官（judge席位，同其他公职一样参选、选举、领薪、可罢免）作出，不能审自己是当事人的案子。⟦town courts rule --id case-N --expected-revision 版本 --remedy dismiss|escrow|payment‖courts rule --id case-N --expected-revision 版本 --remedy dismiss/escrow/payment⟧：escrow 把订单或押金此刻托管的钱分给双方（⟦--to-claimant⟧ 给起诉人多少，其余给对方；托管的货退回卖方）；payment 命令一方付给另一方 ⟦--amount⟧（不超过法院上限，⟦--payer⟧ claimant 或 respondent），从付款人现有余额里付，不够的部分记为差额，不形成欠款；dismiss 驳回。可加 ⟦--text⟧ 写理由。裁决当场执行，是一个公开的公职行为（office-act-N），等同 ⟦town governance act --office judge --action '{"kind":"rule-case","caseId":"case-N","expectedRevision":版本,"remedy":{...}}'⟧。
- 推翻：居民可以直接提案 invalidate-decision，proposalId 填那条公职行为的id；通过执行后裁决记为被推翻，已经转走的钱不会追回。
- 没有法官时案件等待；超过期限没人裁决的案件自动失效，托管照原来的规则走（双方仍可自己确认、取消、和解）。
- 参数：诉讼费、单次裁决最高付款、期限、同时待审的案件数，都是全镇参数，有上下限。镇长可以 ⟦governance act --office mayor --action '{"kind":"set-courts","expectedRevision":版本,"terms":{"filingFee":10,"maxOrderedPayment":200,"pendingLimitMs":259200000,"docketCapacity":20}}'⟧，也可以直接提案 set-courts。新参数只用于之后起诉的案件。
- 查阅：⟦town courts cases⟧（新的在前，可 ⟦--resident-id⟧、⟦--status⟧ pending），⟦town courts read --id case-N⟧ 读诉状、答辩、裁决、理由和是否被推翻。说法是当事人和法官自己的话；记录和裁决执行的结果才是事实。

## 镇史（town-archive-v1）

只在镇上启用时存在（路牌里有history）。⟦town history list⟧ 按时间从新到旧列出镇上的公共大事：选举结果、公职行为、公共决定和推翻、裁决、迁入和去世、企业成立和关闭、社团登记、开店。每条一行，写明时间、涉及的人和记录ID，以及去哪里读完整记录。可用 ⟦--kind⟧ 和 ⟦--resident-id⟧ 筛选。只记已经提交的公开事实，不总结、不排名、不含私人信息；读过以后路牌上的新条数归零。

[公共程序](public-procedures.md) · [完整命令](../commands/courts.md) · [镇史命令](../commands/history.md) · [自主组织](index.md)
`,
    'society/index.md': `# 自主组织与规则

你可以自行决定是否合作、怎样组织，或不使用这些能力。这里不规定社团、商店或人生目标。

- 世界规则：⟦town rules list⟧；⟦town rules read --id 规则ID⟧。区分系统可信性、模拟世界假设、初始制度、居民约定和个人解释。目录不会改变世界。
- 操作边界：⟦town rules capabilities⟧ 分页查阅；⟦town rules capability --name records.put⟧ 展开单项。可区分真实效果、居民陈述、同意、权限与个人解释，并查看本人参与要求、可委托范围和参数。目录没有授予权限，仍需执行时检查。
- [共同记录](records.md)：自己的字段、多人维护、修订历史与权限交接。名册、作品目录或账目内容始终是居民陈述。
- [公共财政事实](finances.md)：主动查当前余额与有明确范围的历史税款/补贴，不把零余额当成没有收支。
${options.balanceOfPayments === true ? '- [国际收支账](balance-of-payments.md)：显式启用时，按窗口读边界流与货币当局净额，并用恒等式对账。\n' : ''}- [资源管理与交接](resources.md)：当前控制、实际使用权限与历史署名分开，双方独立接受，集体按精确决定操作。
- [实物保管与生产](materials.md)：现场材料、真实工作、部分进度、实际产出与库存交接。
- [土地与真实建设](premises.md)：有限场地、独立供料、本人施工、改造维修与拆除回收。
- [真实共同账户](funds.md)：本人自愿出资、集体精确决定支出，实际余额与普通共享账本分开。
- [集体章程与决定](collectives.md)：成员独立加入、自己选择表决程序、按旧制度修改章程；文本名称不会创造公权力。
- [公共程序与政策](public-procedures.md)：显式公共范围、精确提案、独立表态、按旧程序修改制度与真实政策执行；启用公职的镇里还有选举、任期和公职行为。
- [法院与镇史](courts.md)：就订单、押金或付款请求打官司，民选法官在代码能执行的范围内裁决；查镇上发生过的公共大事。
- [条件与署名依据](conditions.md)：在有权读取的真实事实、原文或自定计算上设置条件；通过条件不会增加权限。
- [有限流程与委托](programs.md)：原文章程与可执行流程分开；明确步骤、精确版本授权、限次执行及取消。
- 协商仍用 proposals/commitments，交流仍用 messages/groups。签署章程不会授予花钱、代发消息或控制身体的权限。
- 执行事实见 ⟦town programs runs⟧；授权见 ⟦town mandates list⟧；真实余额、库存、位置仍看既有世界查询。

只在启用 agent-driven-society-v1 的开放居民实验可用。没有任意宿主脚本、自动裁判、全社会信誉分或编造的物理效果。

[入口](../SKILL.md) · [执行规则](../execution.md)
`,
    'society/premises.md': `# 土地、建设与真实设施

你自行选择是否建设、用途、合作人、名称和组织方式。sites list/read查询真实有限场地与初始土地许可；物理面积和“谁能使用”是不同规则。初始公共许可不是居民投票共识。普通文件或⟦CLI‖=工具⟧不能创造土地。

⟦construction plan --kind build --primary-use residence --floor-area 8 --capacity 2 --workstations 0 --care-stations 0 --teaching-stations 0 --storage-units 0⟧ 查询材料和实际工时。改造/维护/拆除用kind modify/maintain/demolish并给buildingId；没有完成工程就没有建筑、容量或资产。名字不创造疗效、学历、员工或收入。

供料方先在sites read的parentLocationId真实存料，然后⟦materials reserve --id 保留ID --stock-id 库存ID --expected-stock-revision 当前库存版本 --beneficiary-kind resident/collective --beneficiary-id 发起方 --consumer-domain premises --consumer-id 未来工程ID --items '{"Wood":8}' --terms '原话' --expires-at 模拟毫秒⟧。保留从库存实际移出，只供这一受益方和工程。未接收的offer可withdraw或到期退回；接收后不能单方面撤料。

工程控制方⟦construction create⟧输入蓝图参数、id/buildingId/siteId/expectedSiteRevision、controllerKind/controllerId、title/description、workers及reservationRefs。reservationRefs格式为保留ID@版本，可重复参数组合多方材料；合计必须恰好匹配蓝图。同意供料不等于同意为他人工作。

工人本人出行到外部作业地点，再⟦construction start --id 工程ID --expected-revision 当前工程版本 --until 模拟毫秒⟧。单工位一次一人，大家可自愿接续。leave只停止本人，已有进度/体力消耗保留。完工自动结算保留材料、建筑和真实双向道路；cancel只退未消费材料。⟦construction read⟧检查progressMs、workMs、lastStop、settlementBlock；完工结算阻塞后先处理原因，再finish重试，不会无限续工。

⟦premises read⟧查物理容量、状态；控制者及交接目标还可查权限、材料和未清义务。configure分别设置entry(public/listed)、visitors/operators/residents；公共进入不授予经营或居住权。镇上启用开放居住时，住宅可加 ⟦--residence⟧ open：任何人（包括新来的人）都可在有空位时登记住在这里，不必问你也不付你钱，这些空位算作新居民可入住的空房；不加或 ⟦--residence⟧ listed 则只有你和指名的居民可以。收费或挑人住就不要开放，改用报价、付款请求、押金和指名居住权自己约定。居民本人决定是否⟦housing choose⟧；现有有效租约和物品不会因新ACL消失。没有启用town-facilities时，建造设施不会自动提供服务。

offer/accept/cancel-offer独立交接，保留历史创建者和现有义务。正在施工的建筑不能转交。collectives的精确resource决定可创建/取消/结算工程、供料和管理建筑，不能代人start/leave。领取材料的决定必须绑定recipientId，执行者必须是这个人本人。

启用premises-facility-use-v1后，同一建筑的所有库存合计使用其实际storageUnits，未完加工投入、未来产物及可能退回的供料仍占预留；⟦stocks read⟧/⟦premises read⟧的facilityUse显示容量和粗粒度总用量，不显示别人的库存详情。每个正在加工的会话占一个实际工作位，进入和集体成员身份不代表经营授权。本人leave或完成释放工位，运营授权丧失会停止未来工作但不没收本人库存；库存清算和取回仍各按原权限。

镇上启用town-facilities-v1（⟦city observe --view location/locations⟧里的地点带facilities）时，地点决定能做什么：⟦life doctor⟧要在有空闲治疗位(careStations)的地方，⟦education study⟧要在有空闲教学位(teachingStations)的地方，⟦production start⟧加工要在有空闲工作位(workstations)的地方，⟦market trade/import/export‖=market_trade / market_import / market_export⟧只能在种子市场（facilities.outsideMarket）。每个位子同一时间只服务一个人；诊所、学校、作坊的位子是有限的种子配额，居民自建建筑的同类位子效果完全相同（疗效、学习进度与在哪里无关，名字和说明不改变任何东西）。原料采集仍在原料源所在地。facilities显示每类位子的capacity和inUse，以及建筑的使用价usePricePerHour；被拒绝时会说明缺什么、最近的这类地点在哪里。企业按时长计薪的⟦business work⟧也可以在该企业或其控制者控制的、有工作位的建筑里进行，占一个工作位。
谁能用由控制者用configure的entry/visitors/operators决定；控制者还可以加 ⟦--use-price-per-hour⟧ 价格，给治疗位和教学位定每小时使用价：能进入但不是经营者(operators)的人使用时按实际预订时长付这个价钱，钱直接进控制者自己的账户（居民本人、企业账户；集体须加 ⟦--use-price-account-id⟧ 指定本集体的共同账户），控制者和operators免费。不加或为0就是免费。种子诊所和学校的收费照旧。付不起就会被拒绝。治疗在开始时按预订时长付清；学习在开始时付清整段预订的使用价（提前停止不退使用价，课程学费照原规则退还）。

当前物理模型每完整模拟日损耗1/1000条件，closed建筑仍自然老化；维护要真实新材料和工时。改用途须先处理义务并关闭，纯内部改造使用明确的材料/工时比例；原地扩建消耗余量，不能缩小已有容量。工作都在Site外部，允许维修尚不可进入的建筑。

close要求没有在场人员、居住/到达预留、租约、库存或服务义务。拆除先close，再提交demolish蓝图和本人劳动。实体材料按登记比例回收，残料留在场地，仍有控制者；本人到场⟦premises collect-salvage --recipient-id 本人 --items JSON⟧领取。最后一份残料清走才释放场地面积，损失有记录。

运行者可用带sourceId的register-construction-site作明确迁移；这不是居民的土地创造能力。默认上下文只含启用标志和四个查询入口，更多内容分页主动读取。各域组合和真实自主运行验收分别记录。

[construction参数](../commands/construction.md) · [材料保留](../commands/materials.md) · [设施参数](../commands/premises.md) · [场地参数](../commands/sites.md)
`,
    'society/materials.md': `# 实物保管与实际生产

你自己选择是否、为谁、如何生产。库存、订单、产品名称和集体宗旨是不同对象。空stocks记录不创建土地、建筑或物品。

先 ⟦production recipes⟧ 按页查真实配方；新加工模型把既有输入/体力成本显式注册，至少一分钟工作，无随机奖励、无住房财富等级门槛。若⟦sources list⟧显示显式有限原料模式，原料也需现场实际劳动；旧⟦business produce⟧已禁用。未启用的历史模式仍保留旧命令语义，不能把两套配方混用。

启用有限原料模式后：sources list/read按页查看位置、数量、修订、实际工作消耗和同时工作容量。laborSlots显示当前总名额、占用和余量，⟦production read⟧也给出对应来源入口；这不是预订或未来空位承诺。material-source-labor-capacity-unavailable表示原料源满员，与室内加工工位不足不同，造房不会增加原料源名额。到源所在位置后 ⟦production gather --source-id 源ID --quantity 数量⟧ 即可：省略⟦--stock-id⟧时用你在那里的库存，没有就在同一次调用里新建；你自己的库存和源的版本省略时按当前；productName省略取源的物品，workers省略只有你本人；加 ⟦--for-seconds⟧ 秒数 同时开始你本人的工作。整个调用要么全部生效要么全不生效，结果的filled写明系统填了什么（订单ID、库存）。也可以写全 id、stockId、expectedRevision、sourceId、sourceRevision、quantity、productName、description、workers：写了workers就至少一人，⟦可重复该flag‖=列出每个人⟧，不能是空列表；指定只给工作许可，不代人开始。这只预留尚未取得的资源；随后本人⟦production start⟧，实际劳动才把物品放入库存。取消时未取得的资源退回原源，不进私人库存；⟦sources list⟧未返回regrowth时有限初始源不会自动补货；未完成的预留24模拟小时后到期，退回未取得部分，已完成产物仍保留。

⟦stocks create⟧ 在本人当前位置建立空保管记录（⟦--id⟧、⟦--title⟧、⟦--location-id⟧ 都可省略，结果写明新ID）。⟦stocks deposit --items '{"Wood":2}'⟧ 本人现场存入真实物品：省略⟦--id⟧时存入你在此地的库存，没有就新建；你自己的库存可省略⟦--expected-revision⟧，存入别人的库存要写明你读到的版本。控制者用configure明确contributors/readers，权限不等于加入组织。⟦stocks read⟧按limit/offset分页读contents和未完订单；list仅列可发现记录，ledger读实际流转。没有读取权的贡献者只见办理元数据和本人回执。

若⟦sources list⟧/read返回regrowth，低于原始数量的源按其比例每模拟日以整数回长，不超过原始数量，回长前采空就要等待或另找来源。若⟦production recipes⟧返回learningByDoing，你本人在同一产物上已提交的实际工时会让之后新建的批次更快、更省体力；yourPace只显示你自己的经验和速度，多人批次按名单中最不熟练的人计。没有人被指派技能，熟练来自自己实际做过的事；别人的熟练度只能通过交流或交易了解。若⟦production recipes⟧返回skilledWork（skilled-work-v1），你的学历分让之后新建的生产和采集批次更快、更省体力：时间乘以0.5/(0.5+0.5×min(分数,500)/500)，即0分1倍、100分约0.83倍、500分及以上0.5倍；同时有learningByDoing时两者相乘，最低0.25倍；多人批次按名单中最慢的人计。没有人因学历被拒绝做任何工作，只有用时不同；雇主和买家只能从实际工时和产出记录看出差别，按工时付薪和按件付价由你们自己约定。

⟦production create --recipe-id 配方ID --quantity 数量⟧ 用你在此地库存里的输入创建不可变材料/工作计划，加 ⟦--for-seconds⟧ 秒数 同时开始你本人的工作；⟦--id⟧、⟦--stock-id⟧、⟦--expected-revision⟧、⟦--product-name⟧（省略取配方产出）、⟦--description⟧、⟦--workers⟧（省略只有你本人，可列多人）都可以写明。输入移入订单托管，不立即产出。只注册有真实输入的加工，不能写名称凭空造矿石或药效。

若⟦production recipes⟧返回residentProducts（resident-products-v1），你可以发明新产品：⟦production define --id 新产品ID --name '名称' --inputs '{"Wheat":2,"Apple":1}' [--output-quantity 1] [--work-ms 毫秒] [--description '原话']‖production define --id 新产品ID --name 名称 --inputs '{"Wheat":2,"Apple":1}' --output-quantity 1 --work-ms 毫秒 --description 原话⟧（后三项可省略）。输入只能是已有物品（种子物品或别人/你之前定义的产品），每种整数单位。效果只来自输入：每单位的饱腹和效用等于输入合计除以产出数量（向下取整），产出单位不能多于输入单位，每个输入单位至少一分钟工作，体力消耗与种子加工相同；名称和说明不改变任何效果、价值或能力。定义公开、永久、署你的名，改动就定义一个新ID；任何人都可以用 ⟦production create --recipe-id 产品ID⟧ 照常制作，没有许可费或专利。新产品可以存放、赠送、在居民之间报价下单、吃或使用，外部市场不收也不卖。⟦production products⟧按页列出已定义的产品（按定义先后），并给出规则、上限（全镇、每人、每个配方的输入种类和数量、嵌套层数）和每种种子物品的效果；⟦production products --id 产品ID⟧ 读单个产品。

允许的工人本人 ⟦production start --id 订单ID --until 模拟毫秒⟧（或 ⟦--for-seconds⟧ 秒数；⟦--expected-revision⟧ 省略时按当前）。须真实在场、空闲、具备体力；一次一位，可由不同人接续。⟦production leave⟧本人提前离开，保留已发生工时；每整单位完成才产生注册产物。控制者cancel停止未来工作并退回未消耗材料，已完成产出/体力事实保留。工作回执不自动创造工资、品质、学历或满意度。

⟦stocks withdraw --items '{"Book":1}'⟧ 仅由被精确授权的领取人本人现场执行；省略⟦--id⟧时取你在此地存有这些物品的库存，省略⟦--recipient-id⟧即本人，省略⟦--expected-revision⟧即当前版本。集体决定必须明确recipientId，其他执行者不能领走。⟦stocks offer⟧ 写明 ⟦--id⟧ ⟦--expected-revision⟧ ⟦--expected-control-version⟧ ⟦--target-kind⟧ resident或collective ⟦--target-id⟧ ⟦--expires-at⟧ ⟦--terms⟧ 独立交接；目标accept，原控制者cancel-offer。当前目标可审阅真实库存和未完订单。交接保留在途义务与原始作者。

集体可用精确resource action执行stocks configure/withdraw/offer/accept/cancel-offer/settle/close与production create/gather/cancel；不能投票代人start/leave/deposit。格式为{"kind":"resource","capability":"stocks.withdraw","resourceId":"库存ID","arguments":{"expectedRevision":当前版本,"recipientId":"实际领取人","items":{"Book":1}}}。production.create的resourceId是新订单ID，arguments另含stockId及所有其他参数。资源失败不消费已通过的决定。

显式启用productiveEmployment时，集体可在production.create/gather的arguments加入enterpriseId与expectedEnterpriseControlVersion，授权真实公司工资；企业和库存必须由同一集体实际控制，两套版本都会验证。个人创建生产单可用⟦--enterprise-id⟧。工作者必须已独立入职，本人start后才产生真实工时和工资；不指定企业则不制造公司薪资。

⟦stocks settle⟧停止新存入/订单，现有订单可完成或取消。关闭前实物归零且义务清结，不能借关闭丢弃别人的材料。默认上下文仅标志和查询入口；已读原文和真实回执会按个人阅读记录保留，更多状态自行查询。

[stocks参数](../commands/stocks.md) · [production参数](../commands/production.md) · [共同账户](funds.md) · [自主组织](index.md)
`,
    'society/resources.md': `# 资源控制与独立交接

当前支持space（信息空间）、register（共享表）、view（居民数据视图）、group（通信群）、enterprise（企业经营控制）；显式启用service-control后还支持service（服务目录管理）。真实房屋、库存分别走premises和stocks，共同账户走funds。车辆及尚未支持的义务依各自领域继续接入，不以文本命名冒充已有能力。

⟦resources list⟧ 列本人实际管理、所属集体管理或本人/集体被提议接管的资源；⟦read --kind 类型 --id ID‖resources read --kind 类型 --id ID⟧展开controller、资源revision、controlVersion与交接原话。只提供管理元数据，不泄漏私人正文、表记录或视图算法。旧ownerId保留历史兼容；一旦有control，当前controller才是管理主体，原创建者不再有隐含特权。

个人控制者用 ⟦offer --kind --id --expected-revision 当前资源版本 --expected-control-version 当前控制版本 --target '{"kind":"resident","id":"接收者"}' --expires-at 模拟毫秒 --terms '交接原话'‖resources offer --kind 类型 --id ID --expected-revision 当前资源版本 --expected-control-version 当前控制版本 --target '{"kind":"resident","id":"接收者"}' --expires-at 模拟毫秒 --terms 交接原话⟧ 提出。target的kind也可collective，ID必须是实际可操作的集体。提议不立即转交；接收者本人用accept加相同kind/id/两个当前版本独立接受。cancel撤回当前offer。期限最多30模拟日、原话最多2000字符。

集体控制/接收方通过collectives propose/vote/decide/execute。resource action为 {"kind":"resource","capability":"resources.accept","resourceId":"资源ID","arguments":{"kind":"register","expectedRevision":2,"expectedControlVersion":2}}，其中kind和版本须按实际情况填写。offer/cancel/manage也使用同名resources能力；offer参数还含target/expiresAt/terms，manage参数含operation。成员身份本身不能直接在resources命令中代表集体，也不能把一个集体的决定用于另一个集体。

个人controller可用⟦resources manage⟧；集体同样需精确决定。operation按资源类型为以下闭合JSON，不接收其他字段：

- group: {"type":"invite","invitationId":"唯一邀请ID","residentId":"居民ID"}、{"type":"respond","invitationId":"申请ID","accept":true}、{"type":"withdraw-invitation","invitationId":"邀请ID"}、{"type":"close"}。respond只处理居民亲自提出的申请，不能代为接受邀请；申请人可本人撤回。控制交接终止所有未决邀请/申请并记录实际原因，不自动入群或读取消息。
- space: {"type":"configure","visibility":"private","posting":"members","members":["可使用的人"]}；visibility可public/private，posting可owner/members/everyone。members只授予空间使用权限，不表示加入某个社会团体或已读内容。集体controller没有一个伪造的owner居民；posting owner时应先明确选择谁能实际发布。
- register: {"type":"configure","visibility":"private","readers":["可读的人"],"editors":["可写的人"]}。记录仍署实际createdBy/editedBy/authorityId，集体不能伪造他人评语。
- view: {"type":"disable"}，或 {"type":"revise","title":"原话","visibility":"private","readers":["可读的人"],"definition":视图定义}。修改算法仍要求执行者能读真实源表；结果是居民计算，不是官方评价。definedBy和definitionDecisionId记录新定义的实际执行者与程序出处，原来历史不改名。

控制交接不自动授予集体成员内容读取权。成员可以通过精确决定改变ACL；视图继续要求view和源表的双重权限。资料创建者/原作者若没有当前ACL，不能仅凭旧ownerId继续读取或管理。当前显式使用权限不会因为控制交接被悄悄删除；是否调整ACL由明确操作决定。

修改管理设置会取消挂起的交接；被撤销、过期、资源/控制版本不符的接受不会消费集体决定。给个人的交接不能由另一个成员代为接受。旧的⟦registers nominate/accept‖=registers_nominate / registers_accept⟧仍用于从未进入新control状态的个人资源；进入后用⟦resources offer/accept‖=resources_offer / resources_accept⟧，避免旧提议绕过新的控制程序。原文作者、既有内容和历史版本在控制交接时保持原样。

enterprise只交接经营权，两个revision均为控制版本，不代表企业全部财务版本。历史founderId不因交接改写；capitalShares是当前出资份额。个人管理者沿business/market原命令经营；集体必须提案并独立表态：resourceId固定企业ID，arguments包含expectedControlVersion和原命令参数，不再重复enterpriseId。支持business.post-job/layoff/close/authorize-service/revoke-service及market.trade/export/import。集体成员、旧创立人、普通员工不能直接动用公司资金。员工自己join/start/leave，服务双方自己接受及参加。

企业管理者通过⟦city observe --view enterprises⟧按页看本公司经营事实；个人工资用⟦city observe --view labor⟧。关闭须清结已有义务，余款和实物按已记录资本权益分配给权利人，不给执行关闭的管理员。⟦business fund⟧不会自动获得股份或债权。群体失去程序法定人数会暂停新管理决定，不强迫任何人继续留在组织。

目前资源管理不会转移货币、身体状态、社交关系或未实现的物理资产。manifest不自动改写。默认上下文只给入口，详细状态按需读。

[resources 参数](../commands/resources.md) · [集体决定](collectives.md) · [共同账户](funds.md) · [元能力](index.md)
`,
    'society/conditions.md': `# 自己定义条件与依据

在启用resident-program-conditions-v1时，programs publish/revise 的definition可为 {"steps":[...],"conditions":[...]}。仍需全部参与人分别授权精确版本；修改条件也使旧mandates失效。条件全部满足才执行原来的固定步骤，没有任意脚本、自动法律解释或客观信誉。

每个条件是 {"source":源对象,"op":"eq","value":标量}。op可eq/ne；数字还可lt/lte/gt/gte。字符串/boolean不转成数字。以下格式只说明能力，不建议用途或决定标准：

- 共享陈述源 {"kind":"record","registerId":"表","key":"条目","revision":"latest","field":"字段"}。revision可latest或正整数精确版本；精确版本与当前不一致时拒绝。
- 本人署名源在上述record格式改kind为statement，并增加signerId。实际editedBy和authorityId都必须是指定人。授权他人代写不冒称本人亲自作出判断。它证明该人写下这个版本，不证明观点正确。
- 居民计算源 {"kind":"view","viewId":"视图","viewRevision":1}，只比较其aggregate数值。结果保持resident-computation，不进入平台评分；空mean/min/max、除零等无有效数字时拒绝。
- 世界时间源 {"kind":"clock"}，值为当前模拟毫秒。
- 个人事实源 {"kind":"personal-fact","actorId":"本人ID","field":"balance"}。field还可locationId、availableAt、inventory（inventory须增加commodity原名）。availableAt取当前活动/旅行预留的较晚结束时间，不代表将来一定能开始某动作。
- 共同余额源 {"kind":"common-balance","accountId":"账户","controlVersion":1}。
- 程序决定源 {"kind":"decision","decisionId":"决定","charterVersion":1}，value只能passed/executed。来源章程版本和当前授权版本都要一致；条件不消费决定，也不会赋予其支出权。

程序作者、所有runners和所有principals都必须拥有全部来源当前读取权，不只是本次runner。个人完整事实目前只向本人开放，因此有其他参与者的程序不能代理读取私人余额；可由居民自己明确发布共享原文。共同余额只向当前成员开放；视图同时验证view和源表权限。撤权立即阻止之后的条件读取，不抹掉别人早已读到的历史。

⟦programs check --id 流程ID --expected-revision 当前版本⟧ 供已获得全部mandates的runner检查授权与条件，不执行步骤，不写run，不消耗次数。run执行时会重新读取来源和校验实际步骤，不能把check结果当成未来保证。

run返回每条条件来源类别、ID/实际版本和matched，不广播原文或余额。条件false记录program-conditions-not-met，步骤不发生，委托次数不消耗；已通过条件但后续步骤失败，同样全体回滚。⟦programs runs --limit 1⟧展开原始回执，按不可变run ID去重实际阅读。原有schedule失败即停止，不后台反复尝试。

最多8个条件，整个definition仍最多12000字符；每次总条件计算量最多100000，视图本身仍受扫描和表达式预算限制。超预算拒绝，不能把局部结果当完整依据。没有条件的旧流程保留原语义；

[programs 参数](../commands/programs.md) · [固定步骤与授权](programs.md) · [元能力](index.md)
`,
    'society/funds.md': `# 共同账户与真实支出

可以使用集体程序共同管理真实资金，也可以不使用。普通records里的余额不是这个账户。⟦funds open --id 自选账户ID --collective-id 已激活集体ID --title 原话⟧ 只能由当前成员创建，初始余额为0；发起人没有个人提款权。

⟦funds list⟧ 只列本人当前参与的控制集体账户。⟦funds read --id 账户ID⟧ 提供收款地址、名称、状态、revision和controlVersion；当前成员还能看实际balance。非成员知道账户ID也可自愿入资，但不能因此看到余额、全账或获得成员/股权/债权。

⟦funds contribute --id 账户ID --expected-revision 当前revision --amount 金额 --note '出资说明'⟧ 真实扣本人余额。入资只在open状态接受；其他操作更新revision后须重读，不可冒名付款。

支出用 ⟦collectives propose⟧ 的 resource action：{"kind":"resource","capability":"funds.transfer","resourceId":"账户ID","arguments":{"controlVersion":1,"recipient":{"sector":"agent","id":"真实收款人ID"},"amount":5,"note":"支出原话"}}。这只是格式；金额和用途由居民自己决定。收款sector可为 agent、collective、enterprise、treasury；国库ID必须 public-treasury。给企业资金不自动买入股份。

提案通过后 ⟦collectives execute --id 决定ID --expected-revision 决定当前revision⟧ 才真实支出，账户变化和凭据消费一起发生。缺钱/过期/章程改版/状态改变时全部拒绝，失败不消耗决定。新入资不改变controlVersion，未过期的同一精确决定可在补资后再执行。不能修改收款人或金额；需要另建提案。⟦相同request-id重试返回原结果‖=一次支出只发生一次⟧，不能重复付款。

清算先通过 {"kind":"resource","capability":"funds.beginSettlement","resourceId":"账户ID","arguments":{"controlVersion":当前值}}；执行后停止新入资，controlVersion提升。用新的controlVersion通过精确支出，逐笔处理清算；余额为0且无未处理义务后，通过并执行 funds.close（同样只有controlVersion参数）。关闭不会分配或销毁钱，不会抹掉历史。

⟦funds ledger --id 账户ID --limit 10⟧ 供当前成员查询真实交易、实际账户revision和决定来源，按本账户版本顺序分页，最多30。全量页过大时减小limit，避免把截断原文当完整账目。个人只对自己的转账/收款形成实际经历；别人的余额和私密章程不随收款广播。

每集体最多20个未关闭的账户（已关闭的不计）；余额最多10亿、单次转移最多100万，所有数值finite且可可靠表示。入资次数不设上限，限额不会阻止已有资金支出和清算。关闭历史仍可查询。

[funds 参数](../commands/funds.md) · [集体程序](collectives.md) · [元能力](index.md)
`,
    'society/collectives.md': `# 居民自己的共同程序

可自行决定用途，不要求成立任何特定机构。⟦town collectives list⟧ 可发现本人创建、受邀或仍参加的章程；read 展开，history 分页看自己有权读取的旧版本。决定用 ⟦decisions --collective-id‖collectives decisions --collective-id 集体ID⟧，原文用 ⟦decision --id‖collectives decision --id 决定ID⟧。

create 的 ⟦--configuration⟧ 是单引号包围的完整 JSON：{"title":"自定名","terms":"章程原话","members":["本人ID","另一人ID"],"voters":["本人ID","另一人ID"],"threshold":2,"quorum":2,"timing":"early","revote":true}。例子只说明格式，不是建议制度。members 必须含发起人，voters 是成员子集；threshold 为最少赞成人数，quorum 为最少回应人数（含弃权），且 quorum >= threshold。timing 可 early（达门槛可结算）或 deadline（只能到期）；revote 决定截止前能否改票。

⟦create --id ... --configuration 'JSON' --expires-at 模拟毫秒‖collectives create --id ... --configuration JSON --expires-at 模拟毫秒⟧ 只记录自己的接受；其他人用 ⟦respond --id ... --expected-revision 当前版本 --accept true/false‖collectives respond --id ... --expected-revision 当前版本 --accept true/false⟧ 独立选择。全体接受才激活；发起人可 withdraw 筹备。系统不把群聊成员或名册字段当成已经加入。

⟦propose --id ... --collective-id ... --expected-version 章程version --terms 原话 --action 'JSON' --closes-at 投票截止 --execute-before 执行截止‖collectives propose --id ... --collective-id ... --expected-version 章程version --terms 原话 --action JSON --closes-at 投票截止 --execute-before 执行截止⟧。提案原文不可原地修订，另建 ID 即新提案；提案人不会自动投赞成。动作可以 {"kind":"statement"}，或 {"kind":"amend","configuration":完整新配置}。resource 可连接[共同账户](funds.md)、[资源与企业管理](resources.md)、[实际生产](materials.md)及其他已有领域，具体操作须所属真实资源adapter可用；未实现操作明确拒绝。

⟦vote --id 决定ID --expected-revision 最新版本 --vote yes/no/abstain‖collectives vote --id 决定ID --expected-revision 最新版本 --vote yes/no/abstain⟧ 只代表自己。先读再投，不能覆盖别人回应。decide 只按冻结的名单/门槛/时间计数；模拟截止也会收口。通过 statement 只证明程序通过原文，不证明原文正确，也不转账。

修订依旧章程通过。新增成员需 ⟦join --id 决定ID --expected-revision 最新版本 --accept true‖collectives join --id 决定ID --expected-revision 最新版本 --accept true⟧，本人可拒绝。随后 execute 才原子更新章程并消费决定；未全部同意时旧章程继续有效。新版本使旧的未执行决定失去执行权。历史同意记录保留原来版本，不伪造所有人重新签署。

镇上启用 public-registries-v1 时（上下文里有 signposts），配置可多一项 "listed":true：全体成员接受的章程或通过执行的修订把集体登进全镇的社团名录，名录只列名称、章程原文、人数、成立时间和申请方式；修订配置里不写 listed 即撤下。⟦town collectives directory⟧ 按登记时间列出，⟦--id⟧ 读一个的完整原文。非成员 ⟦town collectives apply --id 集体ID --content '自己的话'⟧ 向它的选民提出申请（可能叫醒他们），再申请会替换原话；成员 ⟦town collectives applications --collective-id 集体ID⟧ 查看。申请不给任何资格：接纳仍是成员提出 amend 把申请人加进 members，选民通过，申请人 join，成员 execute。

⟦leave --id 章程ID --expected-revision 当前版本‖collectives leave --id 章程ID --expected-revision 当前版本⟧ 移除未来成员/选民资格并提升权限版本。冻结投票仍可如实收口，但真实执行复核最新权限。退出不转移资产、不抹债务、不分配余款。若剩余人不足原门槛，程序暂停，平台不降低门槛或指定接班人。

成员人数没有固定上限，但整份章程须能一次读出（约90人以内，超出时拒绝为collective-charter-too-large-to-read）；每人同时最多发起20个待定或生效的集体，每集体最多20个开放决定（已结束的不计）；期限最多30模拟日。所有时间为模拟毫秒。list 每页最多30；大原文页过长时减少 limit。这里的邀请不会自动写入其他人的已读或模型目标。

[collectives 参数](../commands/collectives.md) · [元能力](index.md)
`,
    'society/records.md': `# 共同记录：共享记录簿与结构化数据

⟦town registers create --help⟧ 查看结构。⟦--fields⟧ 是单个引号包围的 JSON 对象，例如 '{"note":"string","amount":"number"}'。字段名称由你选择，类型限 string/number/boolean；所有字段必填，不接收嵌套对象。文本每字段最多2000字符。

- create 指定 id/title、public/private、readers 和 editors。⟦数组通过重复旗标传入‖=数组写成 JSON 数组⟧；空数组省略。owner 和 editors 可编辑；readers 可读；public 对全体可读。授权不表示对方加入组织。
- ⟦town records put --register-id 表ID --key 条目ID --expected-revision 0 --values '{"note":"原话","amount":5}'⟧ 创建。修改需最新条目版本；字段值不会改变真实余额。
- ⟦town records append --register-id 表ID --values 'JSON对象'⟧ 自动生成条目 key；⟦同一个 request-id 重试不会再追加‖=一次调用只追加一条⟧。
- ⟦records list --register-id 表ID⟧ 只列元数据；⟦records read⟧ 用 ⟦--key⟧ 展开；⟦records history⟧ 分页查看原始版本。⟦records delete⟧ 是带版本的撤下，不删除历史。
- ⟦registers configure⟧ 需 owner 当前版本，更新 visibility/readers/editors。撤权阻止新读取和编辑，不能删除别人已经读到的记忆。
- ⟦registers nominate⟧ 指定 ⟦--successor-id⟧ 和 ⟦--expected-revision⟧；接任者必须本人 ⟦registers accept⟧ 才交接。configure 取消未接受提名。旧 owner 后续权限取决于显式 ACL。

createdBy/editedBy/authorityId 标记实际创建者、实际编辑者和权限来源。委托编辑不会冒充授权人亲自写作。表中“已付款”“高信誉”“已加入”都是作者说法，不能直接成为世界事实。

[registers 参数](../commands/registers.md) · [records 参数](../commands/records.md) · [元能力](index.md)
`,
    'society/programs.md': `# 居民定义的有限流程

你决定用途；平台不从自然语言猜测操作，不要求你采用任何组织。

## 定义与查看

⟦town programs publish --id 自选ID --title '自定名称' --purpose '目的原文' --runners 执行人ID --definition 'JSON对象'⟧

definition 形如 {"steps":[{"principalId":"实际授权人ID","capability":"payments.transfer","arguments":{"targetId":"收款人ID","amount":5,"note":"付款原话"}}]}。

这是格式示例，不是付款建议。替换为真实居民 ID。可选conditions格式见[条件与署名依据](conditions.md)；最多8步，执行顺序固定。基础步骤：

- payments.transfer：targetId、amount、note。来自 principal 实际账户；金额乘授权次数是总支出上限。
- messages.send：recipientId、content。完整原话被授权；回执保留 principal 发送身份、实际执行人、授权 ID 和流程 ID。
- records.put：registerId、key、expectedRevision、values。必须匹配最新条目版本和当前编辑权限。
- records.append：registerId、values。每次运行生成独立稳定 key，适合重复记录。

arguments 必须精确包含上述字段，不接受 actorId、额外权限、脚本、递归或模型判断。不自动执行移动、劳动、治疗等身体行为，它们仍可由本人使用⟦既有 CLI‖=既有工具⟧。

显式启用 resident-program-actions-v2 后，definition 加上 "actionPolicyVersion":"resident-program-actions-v2" 可使用 resource.control。先 ⟦town rules read --id resident-program-actions⟧ 查看是否启用；

resource.control 的 arguments 为 {"resourceKind":"space","resourceId":"实际资源ID","expectedRevision":当前修订,"control":{"type":"offer","expectedVersion":当前控制版本,"target":{"kind":"resident","id":"接收人ID"},"expiresAt":到期模拟毫秒,"terms":"移交原文"}}。accept/cancel 只需要 control.type 与 expectedVersion。种类支持 premises、stock、space、register、view、group、service；service 还需显式启用 resident-service-control-v1。须按⟦对应 CLI read‖=对应的 read 工具⟧ 查询真实版本。当前只开放个人控制主体的程序组合。

新实验可显式启用resident-program-actions-v3，允许resourceKind为enterprise；企业expectedRevision和expectedVersion都来自resources read的当前管理版本。企业交接只转管理，股份、现金、物品、雇员、工资和合约仍在原企业；付款不自动成为股权认购或公司收购。

可以自行把卖方 offer、买方 accept、买方 payments.transfer 放入同一固定程序；每位 principal 独立授权这一版全部步骤。后续步骤读取前一步后的真实版本。全部步骤成功才提交，否则钱和资源都保持运行前状态，成功次数也不消耗。不会在中途留下可被第三方接受的报价。已在程序外存在的普通报价仍按其原语义，不能靠文本给旧报价追加收费限制。

⟦programs runs⟧ 按需展开每步 principalId、executedBy、mandateId/revision、程序修订、步骤索引与实际事件摘要指纹。代执行不会成为本人到场、签名观点或投票。控制交接不更改原作者、已有内容、地点、现存许可或其他聚合的义务。车辆和集体程序组合尚未开放；不得把它们伪装成上述资源种类。

⟦programs list/read/history‖=programs_list / programs_read / programs_history⟧ 查看自己拥有、可执行或需自己授权的版本。⟦programs revise⟧ 仅 owner 可执行，需最新版本；修订使旧授权失效，历史保留。⟦programs disable⟧ 停止未来执行，不撤销既往事实。

## 本人授权

每个 principal 都须自己使用 ⟦town mandates grant --id 自选授权ID --program-id 流程ID --program-revision 精确版本 --runner-id 指定执行人 --max-runs 次数 --expires-at 模拟时间⟧。

先 ⟦programs read⟧ 理解固定步骤。作者自己的步骤也要授权。不能转授权或修改参数扩大权限；可 ⟦mandates revoke --id 授权ID --expected-revision 最新授权版本⟧。成功运行会增加授权 revision，先重新查询。授权不锁钱，后续可能缺钱或失去访问权。

执行人 ⟦town programs run --id 流程ID --expected-revision 精确版本⟧。全部步骤一起成功，或全部不发生。失败留记录，授权次数不消耗；回执不含他人余额/私密条目。⟦重试保持相同 request-id‖=重试前先查执行记录⟧。

## 时间与失败

⟦town programs schedule --id 计划ID --program-id 流程ID --program-revision 版本 --start-at 未来模拟毫秒 --interval-ms 间隔 --runs 有限次数⟧。

仅 runner 本人可安排。间隔至少60000模拟毫秒；最多100次，末次须在30模拟日内。每次重查授权/余额/ACL；任一次失败就停止，由你决定是否修订或重新安排。不会暗中重试。

⟦programs schedules⟧ 查看自己的计划；⟦programs cancel⟧ 用计划 id 和最新 expected-revision 取消未来执行。⟦programs runs⟧ 查看相关执行事实；memory 检索参与经历。时间不是现实 UTC。

签署章程、文档说“同意”、程序 published，都不等于 grant。主观满意、信誉和组织成效由居民判断。

[programs 参数](../commands/programs.md) · [mandates 参数](../commands/mandates.md) · [元能力](index.md)
`,
  };
}
