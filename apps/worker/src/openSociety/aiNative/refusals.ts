/**
 * What a refusal of the town means and what to do about it, in one ordered table: the first
 * pattern that matches the reason answers. A pattern names the reason it is for; a loose word
 * ("capacity", "price") would explain one refusal with another's advice.
 */
type RefusalText = {
  readonly when: RegExp;
  /** Capture groups of `when` fill `$1`, `$2`. */
  readonly message?: string;
  readonly next?: string;
};

const MONEY = '可用余额见 query_table(topic="ledger", scope="mine")；也可以减少数量或金额。';
const GOV = '现任官员、候选人、议案和政策见 query_table(topic="gov")。';
const MARKET = '最新报价见 query_table(topic="market")。';

const REFUSALS: readonly RefusalText[] = [
  // Where the resident is.
  {
    when: /^resident is away on outwork|^outwork-away/u,
    message: '你正在外地务工或往返途中，办不了镇上的事。',
    next: '在路上就用 wait_until 等到达；已经在干活的，可以等到期满，也可以 outwork_trip(action="return") 提前回来。',
  },
  {
    when: /^can only start early return while working/u,
    message: '到了外地开始干活以后才能提前返乡，路上不行。',
    next: '先用 wait_until 等待到达。',
  },
  { when: /^already away on outwork$/u, message: '你已经在外出务工了，不用再出发。' },
  {
    when: /recipient-in-transit/u,
    message: '对方正在路上，没法当面说话。',
    next: '等对方到了再说；有联系方式的话会直接发成私信。',
  },
  {
    when: /not-at-location|not-same-location|same-location|not-present/u,
    message: '人不在办这件事的地方。',
    next: '先调用 go_to(destination="<地点或对方ID>")，到了再办。',
  },
  {
    when: /participants-must-be-idle-and-colocated/u,
    message: '当面交货要买卖双方在同一地点，而且手头都没在忙。',
    next: '对方的位置见 query_table(topic="market", scope="mine")；去碰头或约个时间。',
  },
  {
    when: /walk-leg-exceeds-checkpoint-bound/u,
    message: '路太远，一次走不到（步行一程最多 60 分钟）。',
    next: '换 mode="transit" 或 mode="ebike"，或先去中间的地点。',
  },
  {
    when: /see-doctor-not-at-a-clinic/u,
    message: '看病要到卫生院。',
    next: '先调用 go_to(destination="卫生院")。',
  },
  { when: /see-doctor-no-staff-on-duty/u, message: '卫生院现在没有医护值班，过一会儿再来。' },
  // What the body is doing.
  { when: /no-active-intent/u, message: '你现在没有在做需要停下来的事。' },
  {
    when: /^agent is busy with sleep until (simulation time \d+)/u,
    message: '你还在睡觉，要到 $1 才醒，这件事现在办不了。',
    next: '用 wait_until 等睡醒；现在就要办，先 sleep_or_rest(action="wake")。',
  },
  {
    when: /^agent is busy with travel until (simulation time \d+)/u,
    message: '你还在路上，$1 才到，这件事现在办不了。',
    next: '用 wait_until 收尾，到了会叫醒你。',
  },
  {
    when: /^agent is busy with \S+ until (simulation time \d+)/u,
    message: '你手头的事要到 $1 才结束，这件事现在办不了。',
    next: '用 wait_until 等它结束；现在就要办，先 work_shift(action="stop")。',
  },
  {
    when: /^agent is busy|^busy\b|resident-busy/u,
    message: '你手头正忙着，这件事要等忙完再办。',
    next: '用 work_shift(action="stop") 停下手头的事，或用 wait_until 等它结束。',
  },
  // Who may do it.
  {
    when: /no-legal-capacity|minor-may-not|infant/u,
    message: '你还没到能自己办这件事的年龄。',
    next: '可以请家里的大人来办。',
  },
  {
    when: /public-office-(holder-required|action-not-held|term-ended)/u,
    message: '只有现任、并且管这件事的公职人员才能办。',
    next: `${GOV}想让政策改变，可以用 civic_governance(action="propose_bill", …) 提交表决。`,
  },
  { when: /public-office-already-standing/u, message: '你已经报名竞选这个公职了。' },
  { when: /public-office-not-standing/u, message: '你没有在竞选这个公职。' },
  {
    when: /public-office-candidate-not-standing/u,
    message: '这个人没有在竞选这个公职。',
    next: GOV,
  },
  {
    when: /public-office-ballot-unchanged|public-ballot-unchanged/u,
    message: '你已经这样投过了。',
  },
  { when: /public-office-election-closing/u, message: '这次选举正在计票，不能再投。' },
  { when: /public-office-candidate-limit/u, message: '这个公职的候选人已满，不能再报名。' },
  {
    when: /^public-voting-(closed|deadline-passed)/u,
    message: '这项表决已经截止，不能再投。',
    next: GOV,
  },
  { when: /^public-voting-still-open/u, message: '这项表决还没截止，等截止后再说。' },
  { when: /^public-vote-change-/u, message: '你不能再改投了。' },
  {
    when: /public-office-self-payment/u,
    message: '公职人员不能把公款拨给自己、自己的企业或自己所在的集体。',
  },
  {
    when: /public-office-daily-pay-limit/u,
    message: '加上今天已经拨出的，超过了镇财政每天的拨款限额。',
    next: `今天还能拨多少见 query_table(topic="gov")。`,
  },
  {
    when: /public-office-step|parameter-step/u,
    message: '一次改动的幅度太大，公职人员单独颁布不了。',
    next: '分几次改，或用 civic_governance(action="propose_bill", …) 提交表决。',
  },
  {
    when: /public-payment-source-(insufficient|not-found)/u,
    message: '镇财政的钱不够付这笔拨款。',
  },
  {
    when: /public-payment-recipient-not-available/u,
    message: '收款方现在不能收款（不存在或已停业）。',
  },
  {
    when: /^contacts:not-face-to-face/u,
    message: '交换联系方式要当面，对方不在你身边。',
    next: '先去找对方：go_to(destination="<对方ID>")。',
  },
  {
    when: /contact/u,
    message: '你还没有对方的联系方式，不能发私信。',
    next: '去找对方当面说：go_to(destination="<对方ID>")；见面后可以 speak_or_post(kind="contact_exchange", to_person="<对方ID>")，双方互给后就能私信。',
  },
  // Work.
  {
    when: /^agent already has job (.+)$/u,
    message: '你已经有工作「$1」了。',
    next: '想换工作就先调用 job_employment(action="leave") 离职。',
  },
  {
    when: /no open (slots|positions)/u,
    message: '这家现在不招人。',
    next: '还在招人的见 query_table(topic="jobs", scope="open")。',
  },
  {
    when: /current-public-employment-required/u,
    message: '你没有这份公职。',
    next: '有公职的话直接调用 work_shift(action="start")；想应聘就 job_employment(action="apply", public_post="<岗位>")。',
  },
  { when: /public-labor-enterprise-owner/u, message: '名下有在营企业的人不能领公职工资。' },
  {
    when: /owner-work-makes-a-recipe/u,
    message: '老板自己上工要说明生产哪个配方。',
    next: '配方 ID 见 query_table(topic="business", scope="mine")；零售和服务店没有配方，靠 set_shop_policy 经营。',
  },
  {
    when: /unknown-recipe|recipe-not-of-this-trade/u,
    message: '这家企业没有这个配方。',
    next: '能用的配方见 query_table(topic="business", scope="mine")。',
  },
  { when: /already-making/u, message: '产线本来就是这个配方。' },
  {
    when: /firm-lacks-inputs:?\s*(.*)$/u,
    message: '企业缺原料，没有开工：$1',
    next: '用 port_or_intertown_trade(action="import", commodity="<原料>", quantity=<数量>, as_enterprise_id="<企业ID>") 或 market_buy 进货后再来。',
  },
  // Trade.
  {
    when: /^wait-for-seller-delivery:/u,
    message: '货款已托管，要等卖家交货，你不用替他发货。',
    next: '收到货后 fulfill_order(action="confirm_receipt", order_id="<订单ID>")；不想等可以 action="refund" 取消。',
  },
  {
    when: /seller-paid-required/u,
    message: '买家还没付款，不能发货。',
    next: '不做了可以 fulfill_order(action="refund", order_id="<订单ID>") 关掉这张单。',
  },
  {
    when: /shipped-order-requires-parcel/u,
    message: '这张单要在驿站寄包裹交货。',
    next: '先去驿站再交货。',
  },
  {
    when: /cannot-buy-own-offer/u,
    message: '这是你自己（或你代表的这家企业）挂出来卖的货，不用买。',
    next: '不想卖了就用 market_sell(action="withdraw", offer_id="<挂单ID>") 撤回来。',
  },
  {
    when: /offer-not-found|offer-unavailable|offer-inactive/u,
    message: '这笔挂单已经卖完或撤下了。',
    next: MARKET,
  },
  {
    when: /revision-conflict|stale-revision/u,
    message: '就在刚才情况变了，没有执行。',
    next: '看一眼最新情况再试一次。',
  },
  { when: /^insufficient-stock/u, message: '卖家的货不够。', next: MARKET },
  {
    when: /^trade:offer-(unknown|taken|withdrawn|expired)/u,
    message: '这笔跨镇挂单已经不在了。',
    next: MARKET,
  },
  { when: /^trade:escrow-insufficient/u, message: '余额不够付货款加运费。', next: MONEY },
  { when: /^trade:stock-short/u, message: '库存不够挂这么多。' },
  { when: /^trade:commodity-unweighable/u, message: '这种商品走不了跨镇货运。' },
  { when: /^trade:over-capacity/u, message: '跨镇货运今天没有运力了，明天再试。' },
  { when: /^trade:route-unknown/u, message: '还没有通往那个镇的货运线路。' },
  { when: /^trade:not-authorized/u, message: '你不能用这个账户做跨镇买卖。' },
  { when: /port-quota-exhausted|depth/u, message: '口岸今天的额度用完了，明天再试。' },
  // Building.
  {
    when: /over-budget|budget-exceeded/u,
    message: '材料总价超过你的 max_budget_yuan，没有开工，也没有花钱。',
    next: '提高预算，或减小 area_sqm。',
  },
  { when: /supplier-short|materials-missing/u, message: '建材凑不齐，没有开工。', next: MARKET },
  {
    when: /permit-required|permit-not/u,
    message: '这块地还没有可用的开发许可。',
    next: '先申请：manage_property(action="permit_apply", parcel_id="<地块ID>", area_sqm=<面积>)。',
  },
  {
    when: /land-grant:unknown-parcel/u,
    message: '没有这块可申请的公地。',
    next: '可申请的见 query_table(topic="property")。',
  },
  {
    when: /land-grant:already-granted/u,
    message: '这块地已经批给别人了。',
    next: '还能申请的见 query_table(topic="property")。',
  },
  { when: /land-grant:grantee-cannot-pay/u, message: '你的钱不够付这块地的价款。', next: MONEY },
  { when: /already-max-residential-tier/u, message: '你的居住档位已经是最高的了。' },
  // Agreements, claims and cases.
  {
    when: /^agreement:counterparty-cannot-sign/u,
    message: '对方还没到能自己签约的年龄。',
    next: '找对方家里的大人谈。',
  },
  {
    when: /^agreement:employ-at-a-firm-you-run/u,
    message: '长期雇人要写你自己经营的企业的地点。',
    next: '你的企业和地点见 query_table(topic="business", scope="mine")。',
  },
  {
    when: /^agreement:apply-at-a-firm-they-run/u,
    message: '应聘要写对方经营的企业的地点。',
    next: '各家的老板和地点见 query_table(topic="jobs")。',
  },
  { when: /^agreement:with-yourself/u, message: '不能和自己立约。' },
  { when: /^agreement:already-/u, message: '这份约定已经有结果了，不用再答复。' },
  {
    when: /^agreement:expired/u,
    message: '这份提议已经过期。',
    next: '还想谈就重新调用 propose_agreement。',
  },
  { when: /^agreement:not-(addressed-to-you|yours)/u, message: '这份约定不是给你的，你答复不了。' },
  {
    when: /^agreement:too-many-open-proposals/u,
    message: '你发出去还没人答复的提议太多了。',
    next: '等对方答复，或撤回旧的：respond_agreement(ref_id="<编号>", answer="withdraw")。',
  },
  {
    when: /^agreement:counter-needs-an-open-offer/u,
    message: 'counter_ref_id 要填一份对方发给你、还没有答复的提议。',
  },
  {
    when: /due-unreadable|expires-unreadable|template-value-unreadable:?(.*)$/u,
    message: '时间没看懂。',
    next: '写成 第 7 天 18:00、3 天后 或 明天 09:00。',
  },
  {
    when: /^obligation:not-your-claim/u,
    message: '这笔不是欠你的，免除、展期、转让、确认和追讨要由债权人来办。',
  },
  { when: /^obligation:not-your-debt/u, message: '这笔不是你欠的，不用你来还。' },
  { when: /^obligation:already-/u, message: '这一项已经了结了。' },
  {
    when: /^obligation:money-and-goods-are-settled/u,
    message: '钱和货要真的交过去才算履行，不能只确认。',
    next: '欠钱用 respond_agreement(answer="pay") 或 transfer_pay；欠货用 transfer_pay 交货。',
  },
  {
    when: /^obligation:a-deed-is-confirmed/u,
    message: '这件事做完要由对方确认，不能自己确认。',
    next: '做完了就告诉对方，请对方确认。',
  },
  { when: /^obligation:extension-must-be-later/u, message: '新期限要比原来的晚。' },
  {
    when: /^obligation:wages-are-settled/u,
    message: '工资在发薪日由企业发，不用单独付。',
    next: '你挣到还没发的，可以 job_employment(action="claim_wage") 领。',
  },
  {
    when: /^employ:.*no open positions/u,
    message: '店里人手已满，不能再录用。',
    next: '其余应聘用 respond_agreement(ref_id="<编号>", answer="decline") 婉拒，不要再答应。',
  },
  {
    when: /^employ:.*agent already has job/u,
    message: '对方已经有工作，这份应聘录用不了。',
    next: '用 respond_agreement(ref_id="<编号>", answer="decline") 婉拒，不要再答应。',
  },
  {
    when: /^employ:.*agent is busy/u,
    message: '对方此刻正忙，暂时办不了。',
    next: '先做别的，过些时候再答应；这次醒来不用反复试。',
  },
  {
    when: /^goods-not-handed-over/u,
    message: '货没有交成：要双方在同一地点，而且货在交货人手里。',
    next: '先去找对方：go_to(destination="<对方ID>")；手里的货见 query_table(topic="ledger", scope="mine")。',
  },
  {
    when: /^pledged-goods-gone/u,
    message: '对方手里已经没有抵押的货了；债还在。',
    next: '可以起诉：court_case(action="file", against="<义务编号>", text="<经过和诉求>")。',
  },
  {
    when: /from-not-yours$/u,
    message: '只有当事人本人、所管企业的管事人或代表镇里的镇长，才能约定用那个账户收付。',
  },
  {
    when: /^agreement:unknown-place/u,
    message: '找不到这个上班地点。',
    next: '地点 ID 见 query_table(topic="places")。',
  },
  {
    when: /^ward-cannot-spend-money/u,
    message: '对方是还不会自己花钱买饭的小孩，给钱吃不上。',
    next: '走到孩子身边把吃的给孩子：transfer_pay(to_account="<孩子ID>", commodity="<食物>", quantity=1)。',
  },
  { when: /^transit-riding/u, message: '你已经在车上了，到站再下。' },
  {
    when: /^security:/u,
    message: '现在还不能处置抵押物：要有抵押、已经违约，而且你是债权人。',
  },
  {
    when: /^case:already-open-on-this-subject/u,
    message: '这件事已经有案子在审了。',
    next: '案件见 query_table(topic="gov")。',
  },
  { when: /^case:already-/u, message: '这个案子已经结了。' },
  { when: /^case:against-yourself/u, message: '不能起诉自己。' },
  {
    when: /^case:unknown-respondent/u,
    message: '镇上没有你要起诉的这个人。',
    next: '居民 ID 见 query_table(topic="people")。',
  },
  {
    when: /^case:(not-a-party|unknown-agreement|unknown-obligation|agreement-not-in-force)/u,
    message: '这份约定或义务不存在、已经结束，或者你不是当事人，不能凭它起诉。',
    next: '你的约定和义务见 query_table(topic="agreements", scope="mine")。',
  },
  { when: /^case:not-the-judge/u, message: '只有在任法官能判案，而且不能判自己是当事人的案子。' },
  { when: /^case:not-the-(filer|respondent)/u, message: '你不是这个案子里该办这件事的一方。' },
  { when: /^case:dismiss-stands-alone/u, message: '驳回（dismiss）不能和别的判项一起下。' },
  {
    when: /^remed|^case:(unknown|remed|transfer|fine|judgment|discharge|amount|share)/u,
    message: '案件编号或判项不成立。',
    next: '核对 case_id、付款人、收款人和金额，都要是案子里的人和事；案件见 query_table(topic="gov")。',
  },
  { when: /^filing-fee|^not-enough-money/u, message: '钱不够。', next: MONEY },
  // Leisure, venues and cards.
  { when: /^gathering:(full)|venue-full|seat-already-sold/u, message: '位子已经满了。' },
  { when: /^gathering:(closed|cancelled)/u, message: '这一局已经散了。' },
  {
    when: /^gathering:not-(at-place|here)|not-at-venue/u,
    message: '你还没到那里。',
    next: '先调用 go_to(destination="<地点ID>")。',
  },
  { when: /^gathering:not-attending/u, message: '你没有在参加这一局。' },
  { when: /^gathering:not-public-place/u, message: '要在公共场所才能开局。' },
  {
    when: /^premises-(not-held|too-small)/u,
    message: '要有自己的、面积够用的经营场所才能开这项服务。',
    next: '场所见 query_table(topic="property")；登记用 set_shop_policy(firm_id="<企业ID>", place_id="<地点ID>")。',
  },
  { when: /^stay-too-long|^invalid-stay/u, message: '停留时间太长了，少待一会儿。' },
  { when: /^insufficient-uses/u, message: '卡上剩的次数不够。' },
  { when: /^card-(expired|refunded)/u, message: '这张卡已经过期或退掉了。' },
  { when: /^seller-cannot-buy-own/u, message: '不能买自己发的套餐或次卡。' },
  // Market days and habits.
  {
    when: /^market:not-a-market-day/u,
    message: '今天不是集日，不能摆摊。',
    next: '集日见 query_table(topic="calendar")。',
  },
  {
    when: /^market:not-(a-market-place|at-place)/u,
    message: '摆摊要人在集市。',
    next: '先调用 go_to(destination="<集市ID>")。',
  },
  { when: /^market:stall-already-open/u, message: '你的摊子已经支起来了。' },
  { when: /^market:stall-window/u, message: '现在不是摆摊的时段。' },
  {
    when: /^(habit|routine)-limit/u,
    message: '习惯太多了，最多就这些。',
    next: '先取消一个：manage_habit(action="cancel", habit_id="<习惯ID>")。',
  },
  { when: /^routine-overlap/u, message: '和你另一个习惯的时间撞上了。' },
  {
    when: /^habit-(buy-needs-a-counter|supplier)/u,
    message: '找不到能长期供这种货的柜台。',
    next: MARKET,
  },
  { when: /^routine-(already-)?cancelled/u, message: '这个习惯已经取消了。' },
  // Online orders and gigs.
  {
    when: /^(?:delivery has not arrived yet: arrives at|order is not ready)/u,
    message: '包裹还在路上。',
    next: '几时到见 query_table(topic="online", scope="mine")，到了再办。',
  },
  {
    when: /^online order waits at/u,
    message: '包裹到了，要到取件点拿。',
    next: '取件点见 query_table(topic="online", scope="mine")。',
  },
  { when: /^return window has passed/u, message: '退货期已经过了。' },
  { when: /^order cannot be returned|no longer held/u, message: '这张网购单现在退不了。' },
  {
    when: /^only (?:the buyer|another resident|the assigned courier)/u,
    message: '这张单不归你办：买家自己取件，代送要别的居民来接。',
  },
  { when: /^unknown online (order|listing)/u, message: '没有这张网购单。' },
  // Work, firms, going away.
  {
    when: /^leave your local job before departing/u,
    message: '出去打工前要先辞掉镇上的工作。',
    next: '调用 job_employment(action="leave")。',
  },
  {
    when: /^cannot depart for outwork while/u,
    message: '你手头还有事或在路上，现在走不了。',
    next: '等忙完再出发。',
  },
  {
    when: /^unknown outwork destination/u,
    message: '没有这个外出务工的去处。',
    next: '去处见 query_table(topic="jobs")。',
  },
  { when: /^not currently (away on outwork|on home leave)/u, message: '你没有在外地务工。' },
  {
    when: /^outwork stay must be between (\S+) and (\S+) days/u,
    message: '外出要待 $1 到 $2 天。',
  },
  { when: /^agent is not an enterprise employee/u, message: '这个人不是这家企业的员工。' },
  { when: /^agent already belongs to enterprise/u, message: '这个人已经在这家企业了。' },
  {
    when: /^enterprise is (already closed|closed|not active|bankrupt)/u,
    message: '这家企业已经停业。',
  },
  {
    when: /^enterprise has not published a job posting/u,
    message: '这家没有在招人。',
    next: '还在招人的见 query_table(topic="jobs", scope="open")。',
  },
  {
    when: /^enterprise-earned-obligations-require-settlement/u,
    message: '还欠着员工工资，不能关门。',
    next: '先用 manage_enterprise(action="fund", amount_yuan=<元>) 把钱补上，发清工资再关。',
  },
  { when: /exceeds (?:policy maximum|maxEmployees) (\d+)/u, message: '人数超过上限 $1。' },
  {
    when: /^only-owner-may-change-(managers|piece-bonus)/u,
    message: '只有老板能改店长和计件奖金。',
  },
  {
    when: /^delegated-manager-must-be-employee/u,
    message: '店长要先是这家的员工。',
    next: '先请对方入职，再设为店长。',
  },
  { when: /^state-owned-enterprise-cannot-close/u, message: '国营企业不能由个人关掉。' },
  {
    when: /^stop-public-work-first/u,
    message: '你正在上公职的班，先停下来再辞。',
    next: '调用 work_shift(action="stop")。',
  },
  // Land and property.
  {
    when: /^construction:permit-already-used|^construction:building-exists/u,
    message: '这块地上已经有房子，或许可已经用过了。',
  },
  {
    when: /^construction:(area-below-minimum|floor-area-above-spec)/u,
    message: '面积不合这种建筑的要求。',
    next: '改 area_sqm，或换 building_spec。',
  },
  { when: /^construction:builder-not-holder/u, message: '只有这块地的持有人能在上面盖房。' },
  {
    when: /^property:(seller|holder)-not|^property:not-held|^collateral-not-held/u,
    message: '这处产业不在你名下。',
    next: '你的产业见 query_table(topic="property", scope="mine")。',
  },
  {
    when: /^property:lien-blocks-transfer|^collateral-already-mortgaged/u,
    message: '这处产业还押着，要先还清贷款解押。',
  },
  {
    when: /^(property|permit|construction):unknown-/u,
    message: '没有这处地块、产业或许可。',
    next: '编号见 query_table(topic="property")。',
  },
  {
    when: /^land-grant:(office-holder|grantee-must|homestead)/u,
    message: '按规定，你申请不了这块地。',
  },
  // Loans.
  {
    when: /^exceeds-mortgage-ltv|^insufficient-down-payment/u,
    message: '借得太多，超过了抵押物能借的成数。',
    next: '少借一些。',
  },
  {
    when: /insufficient-bank-reserves|insufficient liquidity|^bank-unavailable/u,
    message: '银行现在没有这么多钱可以放贷或支取。',
    next: '少一些，或过几天再来。',
  },
  {
    when: /defaulted[- ]debt/u,
    message: '你有逾期没还的贷款，还清以前不能再借。',
    next: '先还款：bank_account(action="repay", amount_yuan=<元>)。',
  },
  {
    when: /^loan-not-found|^loan \S+ does not exist/u,
    message: '没有这笔贷款。',
    next: '你的贷款见 query_table(topic="bank")。',
  },
  { when: /^loan-already-repaid/u, message: '这笔贷款已经还清了。' },
  {
    when: /^withdrawal exceeds/u,
    message: '取的钱比能取的存款多。',
    next: '你的存款见 query_table(topic="bank")。',
  },
  // Talking, reviews and votes.
  { when: /^cannot-speak-to-self/u, message: '不能跟自己说话。' },
  {
    when: /^no-one-nearby|^recipient-not-here/u,
    message: '对方不在你身边。',
    next: '先去找对方：go_to(destination="<对方ID>")，或发私信。',
  },
  { when: /^communication-blocked/u, message: '对方屏蔽了你。' },
  {
    when: /^review-fact-not-reviewable|^order-not-completed|^only-the-buyer-of-this-order/u,
    message: '只有亲身经历过、已经办完的事才能评价。',
  },
  { when: /^public-voter-not-eligible/u, message: '这次表决你没有投票资格。' },
  { when: /^public-proposal-not-found/u, message: '没有这个议案。', next: GOV },
  { when: /^public-action-outside-grant/u, message: '这项政策改动不在允许的范围内。', next: GOV },
  {
    when: /parcel-not-held/u,
    message: '你没有这块地的使用权。',
    next: '先拿地：manage_property(action="land_grant", parcel_id="<地块ID>")；公地见 query_table(topic="property")。',
  },
  {
    when: /^residence-not-permitted/u,
    message: '你不能登记住在那里：没有房产、租约，也没有家人住在那儿。',
    next: '想租就用 propose_agreement(template="rent", …) 跟房主谈。',
  },
  { when: /^utility:connection-not-yours/u, message: '没有这条归你开通的水电线路。' },
  // Things named that do not exist.
  {
    when: /^obligation:unknown|^service:unknown-order/u,
    message: '没有这份约定、义务或服务单。',
    next: '编号见 query_table(topic="agreements")。',
  },
  { when: /^notice:unknown/u, message: '没有这张告示。' },
  { when: /^not-found$/u, message: '找不到它。', next: '帖子编号见 query_table(topic="board")。' },
  {
    when: /^group-not-found|^not-a-group-member/u,
    message: '没有这个群，或者你不在群里。',
    next: '你的群见 query_table(topic="messages")。',
  },
  {
    when: /^invalid-routine-id|^routine-not-found/u,
    message: '没有这个习惯。',
    next: '用 manage_habit(action="set", kind="<类型>") 新建一个。',
  },
  {
    when: /^the port does not trade (.+)$/u,
    message: '口岸不做「$1」的买卖。',
    next: '口岸能买卖什么见 query_table(topic="market")。',
  },
  { when: /^naturalization:/u, message: '落户是给在本镇暂住的外来人办的，你不用办。' },
  { when: /^no-public-job-to-leave/u, message: '你现在没有工作可辞。' },
  {
    when: /^current-operational-employment-required/u,
    message: '你不是那里的员工，不能在那里上工。',
    next: '先找工作：query_table(topic="jobs", scope="open")。',
  },
  { when: /^invalid-deposit/u, message: '押金的受益人要是别的居民，不能是自己。' },
  // Money and records.
  {
    when: /^borrower already has (\d+) open loans/u,
    message: '你已经有 $1 笔没还清的贷款，不能再借。',
    next: '先还款：bank_account(action="repay", amount_yuan=<元>)。',
  },
  { when: /already-settled/u, message: '这笔款已经结清了，没有再付。' },
  {
    when: /^insufficient (.+): required ([\d.]+), available ([\d.]+)/u,
    message: '$1 不够：需要 $2，只有 $3。',
  },
  {
    when: /insufficient.*(balance|funds|cash)|cannot-pay|cannot afford/iu,
    message: '钱不够。',
    next: MONEY,
  },
  {
    when: /enterprise-not-found/u,
    message: '找不到这家企业。',
    next: '企业 ID 见 query_table(topic="business")。',
  },
  {
    when: /agreement[:-](not-found|unknown)|unknown-obligation/u,
    message: '找不到这份约定或义务。',
    next: '编号见 query_table(topic="agreements", scope="open")。',
  },
  {
    when: /-not-enabled$|^feature-not-|^unknown-capability|-not-defined$/u,
    message: '本镇没有开通这件事。',
    next: '换一种办法；这件事在本镇办不了，不用再试。',
  },
];

export function explainRefusal(reason: string): {
  readonly message: string;
  readonly next: string;
} {
  for (const { when, message, next } of REFUSALS) {
    const match = when.exec(reason);
    if (match === null) continue;
    const fill = (text: string) =>
      text.replace(/\$(\d)/gu, (_, n: string) => match[Number(n)] ?? '');
    return {
      message: message === undefined ? `没有办成：${reason}` : fill(message).replace(/：$/u, '。'),
      next: next ?? '先做别的，或换一种办法。',
    };
  }
  return {
    message: `没有办成：${reason}`,
    next: '核对一下参数和当前情况（query_table）；同样的调用不要原样重试。',
  };
}
