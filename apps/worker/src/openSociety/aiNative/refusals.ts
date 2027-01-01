/**
 * What each refusal of the town means and what to do about it, one entry per code. The table covers
 * `RefusalCode`, so a refusal a package adds without words here does not compile, and facts come
 * typed from the place that refused. A reason outside the catalog is one no resident tool should
 * reach: it is the town's own fault, and they are told so. The loops and the rehearsal fail on one.
 */
import {
  refusalCodeOf,
  type PlainRefusalCode,
  type RefusalCatalog,
  type RefusalCode,
  type RefusalReason,
  type StatedRefusalCode,
} from '@aivilization/sim-core';
import { endTimeText, timeText, yuanText } from '../units/humanUnits';

type Words = { readonly message: string; readonly next?: string };
type Say = {
  readonly time: (atMs: number) => string;
  /** When something is over, or somebody there: the first minute by which it is. */
  readonly endTime: (atMs: number) => string;
  readonly yuan: (cents: number) => string;
};
type WordsOf<C extends StatedRefusalCode> = (facts: RefusalCatalog[C], say: Say) => Words;
type Dictionary = { readonly [C in PlainRefusalCode]: Words } & {
  readonly [C in StatedRefusalCode]: WordsOf<C>;
};

/** Where money is shared by parts of what comes in, not in fixed sums. */
const SHARED_BY_PARTS =
  '几个人凑本钱、出力，赚了按几成分：manage_enterprise(action="found", firm_name="<名字>", amount_yuan=<你出多少>, partners=[{"person":"<谁>","amount_yuan":<出多少，只出力写 0>,"share_percent":<占几成的百分数>}], solo_limit_yuan=<一个人一次最多动多少>)，不用铺面，集日用它的名义摆摊；分钱用 action="dividend"，没分的留作周转';

const same = <C extends PlainRefusalCode>(codes: readonly C[], words: Words) =>
  Object.fromEntries(codes.map((code) => [code, words])) as Record<C, Words>;

const MONEY = '可用余额见 query_table(topic="ledger", scope="mine")；也可以减少数量或金额。';
const GOV = '现任官员、候选人、议案和政策见 query_table(topic="gov")。';
const MARKET = '最新报价见 query_table(topic="market")。';
const PEOPLE = '居民 ID 见 query_table(topic="people")。';
const ONLINE = '你的网购单见 query_table(topic="online", scope="mine")。';
const HOUSES =
  '放得下的见 build_on_land(action="house_types", parcel_id="<地块ID>", people=<住几个人>, budget_yuan=<花多少钱>)。';
const RECIPES = '能用的配方见 query_table(topic="business", scope="mine")。';
const TIME_UNREADABLE: Words = {
  message: '时间没看懂。',
  next: '写成 第 7 天 18:00、3 天后 或 明天 09:00。',
};
const TOWNS_FAULT: Words = {
  message: '镇上办事的程序出了差错，这一步没有做；不是你填错了，也没有扣钱扣东西。',
  next: '这条路眼下走不通，不用重试；换一种办法，或先做别的。',
};
const STATIONS = {
  careStations: '诊位',
  teachingStations: '课位',
  workstations: '工位',
} as const;
const TOOL_WORK: Readonly<Record<string, string>> = {
  'cap.heat': '加热',
  'cap.cut': '切磨',
  'cap.refine': '分离',
};
const LONGEST_SHIFT_MINUTES = 8 * 60;
const goThere = (placeId: string | undefined) =>
  placeId === undefined
    ? '地点见 query_table(topic="places")。'
    : `先调用 go_to(destination="${placeId}")。`;
const AT_THE_COUNTER = ({ placeId }: { readonly placeId: string }): Words => ({
  message: '这件事要人到店里办。',
  next: goThere(placeId),
});
const BUSY_AT_WORK = (until: string): Words => ({
  message: `你手头的事要到 ${until} 才结束，这件事现在办不了。`,
  next: '用 wait_until 等它结束；现在就要办，先 work_shift(action="stop")。',
});
const ON_THE_ROAD: Words = {
  message: '你还在路上，到了再办。',
  next: '用 wait_until 收尾，到了会叫醒你。',
};
const BUSY: Partial<Record<RefusalCatalog['agent-busy']['activity'], (until: string) => Words>> = {
  sleep: (until) => ({
    message: `你还在睡觉，要到 ${until} 才醒，这件事现在办不了。`,
    next: '用 wait_until 等睡醒；现在就要办，先 sleep_or_rest(action="wake")。',
  }),
  travel: (until) => ({
    message: `你还在路上，${until} 才到，这件事现在办不了。`,
    next: '用 wait_until 收尾，到了会叫醒你。',
  }),
};
const SHOPS = 'query_table(topic="property")';
const CLOSED_FOR_GOOD = {
  message: '这家店已经注销，不能再办事。',
  next: `想再开就重新注册一家：manage_enterprise(action="found", firm_name="<店名>", amount_yuan=<本钱>, place_id="<地点ID>")，原名、还租着的原址都能用。`,
};
const DECLINE = '用 respond_agreement(ref_id="<编号>", answer="decline") 婉拒，不要再答应。';
/** Hiring joins two people: what stops the other one is not the reader's own trouble. */
const HIRE_REFUSED: Partial<Record<string, Words>> = {
  ...same(['enterprise job posting has no open slots'], {
    message: '店里人手已满，不能再录用。',
    next: `其余应聘${DECLINE}`,
  }),
  'already-employed': {
    message: '要来做工的人在别处还有工作，一个人只能在一家的名册上；现在答应不了。',
    next: `等那边辞了再答应；不要了就${DECLINE}`,
  },
  'outwork-away': {
    message: '对方在外地务工，人不在镇上，录用不了。',
    next: '等对方回来再答应。',
  },
};

const WORDS: Dictionary = {
  'cert:cover-active': { message: '仍有生效保单，到期后才能普通关店。' },
  'cert:unknown': {
    message: '没有这张凭证编号。',
    next: '公开在售的凭证见 query_table(topic="certificates")，你的持仓见 query_table(topic="certificates", scope="mine")。',
  },
  'cert:bad-terms': ({ field }) => ({
    message: `发凭证或挂转手单的「${field}」这项条款不合格。`,
    next:
      field === 'share_percent'
        ? 'share_percent 写每份占股百分之几，全部放出合计不超过 50%，且管事合伙人还剩得下股份。'
        : field === 'deposit_yuan'
          ? '保单必须写每份押多少现金（deposit_yuan 至少等于 payout_yuan）；债券不押现金可写 0。'
          : '核对份数（正整数，一批最多 100 份）、每份价格（大于 0）、到期日和发售截止（发售截止要早于债券还款日）。',
  }),
  'cert:offer-closed': ({ offerUntil }, say) => ({
    message: `这批发售到 ${say.endTime(offerUntil)} 已经截止，不能再按发行价买。`,
    next: '看看别人挂出的转手单：query_table(topic="certificates")。',
  }),
  'cert:units-short': ({ left, asked }) => ({
    message: `份数不够：现在能买或能卖的只有 ${left} 份，你要的是 ${asked} 份。`,
    next: '把 quantity 改小一点再试，或者看别的挂单。',
  }),
  'cert:own-offer': {
    message: '不能买自己发的凭证，也不能买自己挂出的转手单。',
    next: '想收回自己挂的单就撤单：market_sell(action="withdraw", offer_id="<挂单号>")。',
  },
  'cert:price-above-cap': ({ priceCents, maxCents }, say) => ({
    message: `每份卖 ${say.yuan(priceCents)}，高于你的上限 ${say.yuan(maxCents)}，没有买。`,
    next: '接受现价就把 max_price_yuan 改大，或者不买。',
  }),
  'cert:collateral-short': ({ needCents, freeCents }, say) => ({
    message: `押着的钱不够：按条款这批保单要押够 ${say.yuan(needCents)}，现在能动用做抵押的只有 ${say.yuan(freeCents)}，所以没有卖出。`,
    next: '卖保单的人要先在自己的账户里留足押的钱（现金扣除其他保单押注后的余额要够押注总额）；押多少在购买页看得到。',
  }),
  'cert:not-seller': {
    message: '这个转手单不是你挂的，只有挂单人能改价或撤回。',
  },
  'cert:ask-closed': {
    message: '这张转手单已经成交完或撤下了。',
    next: '其他还在卖的转手单见 query_table(topic="certificates")。',
  },
  'cert:share-pool-short': ({ needBps, haveBps }) => ({
    message: `管事合伙人能拿出的股份不够：这次要放出 ${needBps / 100}%，管事合伙人一共只占 ${haveBps / 100}%。`,
    next: '少放出一些份额（调小 quantity 或 share_percent），或者保留足够店主自己经营的股份。',
  }),
  'cert:not-holder': {
    message: '你手里没有这份保单，不能替别人理赔。',
    next: '你自己的凭证见 query_table(topic="certificates", scope="mine")。',
  },
  'cert:already-compensated': {
    message: '这笔损失已经赔过，或者全镇所有保单赔给这笔损失的钱已经够损失本身了，不能再多赔。',
    next: '保期内若发生别的损失，等事实入账后再申请，或到柜台查自己的赔付记录。',
  },
  'cert:loss-not-covered': {
    message: '这笔损失不在保期内，或者是在买这份保单之前发生的，不能赔。',
    next: '只能赔买之后、保障期内新发生且已入账的损失；保障时间见 query_table(topic="certificates", scope="mine")。',
  },
  'cert:loss-not-verifiable': ({ issuerId, amountCents }, say) => ({
    message: `账本里没有查到能自动赔的事实记录。按保单保额算下来最多 ${say.yuan(amountCents)}，说不清的损失不自动赔。`,
    next: `先和承保人商量；谈不拢就上法院：court_case(action="file", against="${issuerId}", text="<发生了什么损失、保单号、要赔多少>")，法官会查事实判。`,
  }),
  ...same(
    [
      'remedies-required',
      'case:unknown',
      'case:remedies',
      'case:transfer-parties',
      'case:amount',
      'case:fine-party',
      'case:judgment-parties',
      'case:judgment-due',
      'case:discharge-subject',
    ],
    {
      message: '案件编号或判项不成立。',
      next: '核对 case_id、付款人、收款人和金额，都要是案子里的人和事；案件见 query_table(topic="gov")。',
    },
  ),
  ...same(['agreement:unknown'], {
    message: '找不到这份约定或义务。',
    next: '编号见 query_table(topic="agreements", scope="open")。',
  }),
  'agreement:unknown-place': {
    message: '找不到这个上班地点。',
    next: '地点 ID 见 query_table(topic="places")。',
  },
  'agreement:their-light-work-only': ({ personId, maxHoursPerDay, heavy }) => ({
    message: `${personId} 还没成年，能受雇，但一天最多做 ${maxHoursPerDay} 小时，也不能做${heavy.join('、')}；没有提出。`,
    next: `把钟点改短再提，由本人签，例如 job_employment(action="hire", employee_id="${personId}", work_from="08:00", work_until="${String(8 + maxHoursPerDay).padStart(2, '0')}:00", daily_wage_yuan=<日薪>)。`,
  }),
  'agreement:counterparty-cannot-sign': ({ personId, forWork }) =>
    forWork
      ? {
          message: `${personId} 还没到能受雇的年龄，家里大人答应也不行；没有提出。`,
          next: '要人干活就找大人；对方顺手帮了忙，想谢就用 transfer_pay 给点零花钱或东西。',
        }
      : {
          message: `${personId} 还没到能自己签约的年龄；没有提出。`,
          next: '找对方家里的大人谈，由大人来签。',
        },
  'agreement:work-of-a-minor': ({ personId, name, mayBeHired }) =>
    mayBeHired
      ? {
          message: `这份活写的是 ${name}（${personId}）来干，${name} 还没成年。大人替签和直接雇是一回事：只能做轻活，每天有钟点的限制；没有提出。`,
          next: `到了能受雇的年龄，由本人签：job_employment(action="hire", employee_id="${personId}")。`,
        }
      : {
          message: `这份活写的是 ${name}（${personId}）来干，${name} 还没到能受雇的年龄。大人替签和直接雇是一回事，家里答应也不行；没有提出。`,
          next: '活由大人来干，就写大人来干。孩子在自己家里搭把手、收点零花钱不用签约：transfer_pay。',
        },
  'obligation:wages-are-settled-on-payday': {
    message: '工资在发薪日由企业发，不用单独付。',
    next: '店里的钱够发就行，到了发薪日镇上从店里的钱里发；不够就先往店里放钱。',
  },
  ...same(
    [
      'filing-fee',
      'insufficient-funds',
      'insufficient-balance',
      'custom-venue:insufficient-funds',
      'bundle:insufficient-funds',
      'prepaid-card:insufficient-funds',
      'prepaid-card:seller-insufficient-funds',
      'market:insufficient-funds',
      'insufficient funds for outwork fare',
      'insufficient funds for home leave fare',
      'insufficient funds for return-to-work fare',
      'insufficient funds for return fare',
    ],
    { message: '钱不够。', next: MONEY },
  ),
  'settlement:payer-short': ({ payerId }) => ({
    message: `该付钱的是 ${payerId}，手头的钱不够付；没有办。`,
    next: MONEY,
  }),
  'obligation:unknown': {
    message: '没有这份约定、义务或服务单。',
    next: '编号见 query_table(topic="agreements")。',
  },
  'party-not-there': ({ partyId }) => ({
    message: `镇上没有 ${partyId}：去世了、离开了、店已经关了，或者从来没有过。不能告，也不能再让这一方欠什么。`,
    next: '镇上现在有谁见 query_table(topic="people")。',
  }),
  'agreement:employ-at-a-firm-you-run': {
    message: '长期雇人要写你自己经营的企业的地点。',
    next: '你的企业和地点见 query_table(topic="business", scope="mine")。',
  },
  'agreement:apply-at-a-firm-they-run': {
    message: '应聘要写对方经营的企业的地点。',
    next: '各家的老板和地点见 query_table(topic="jobs")。',
  },
  'invalid-town-rule-value': ({ label, options, min, max }) => ({
    message: `「${label}」不能定成这个值${options === undefined ? '' : `，只能从这些里选：${options.join('、')}`}${min === undefined && max === undefined ? '' : `，范围是 ${min ?? '不限'} 到 ${max ?? '不限'}`}。`,
    next: '现在的规矩和取值见 query_table(topic="gov")。',
  }),
  'agreement:not-their-firm': ({ whose, firms }) => ({
    message: `${whose === 'mine' ? 'as_enterprise_id 不是你经营的店' : 'to_person 写的不是对方经营的店'}${firms.length === 0 ? '（名下没有店）' : `；${whose === 'mine' ? '你' : '对方'}经营的是 ${firms.join('、')}`}。`,
    next: '改对或去掉这个参数重试；还没有提出。',
  }),
  'agreement:how-often': {
    message: '写了要办几次，没写隔几天一次；没有提出。',
    next: '补上 every_days；只办一次就去掉 times。',
  },
  'agreement:how-many-times': {
    message: '写了隔几天一次，没写一共几次；没有提出。',
    next: '补上 times；只办一次就去掉 every_days。',
  },
  'agreement:date-passed': ({ at }, say) => ({
    message: `${say.time(at)} 已经过了，不能约在那时候。`,
    next: '改成以后的时间重试；还没有提出。',
  }),
  'agreement:person-named-twice': ({ personId }) => ({
    message: `${personId} 写了两遍。`,
    next: 'to_person 里每个人只写一次，不用写自己；还没有提出。',
  }),
  'agreement:payment-between-others': ({ personId }) => ({
    message: `付款表里有 ${personId}，但这个人不在签约的人里，没签字的人不能被约进来。`,
    next: '把这个人加进 to_person，或改掉那一行；还没有提出。',
  }),
  'agreement:payment-needs-a-date': {
    message: '几个人一起签的，每一笔都要写哪天付。',
    next: '给每一行补上 due_time；还没有提出。',
  },
  'agreement:too-many-people': ({ max }) => ({
    message: `一份约定连你在内最多 ${max} 个人签。`,
    next: '人再多就分成几份；还没有提出。',
  }),
  'agreement:payments-too-many': ({ max }) => ({
    message: `一张付款表最多 24 行、合起来 ${max} 笔。`,
    next: '把期数或行数减下来重试；还没有提出。',
  }),
  'agreement:same-payment-twice': ({ from, to, at }, say) => ({
    message: `${say.time(at)} ${from} 付给 ${to} 的钱写了两笔，分不清是重复了还是两件事。`,
    next: '去掉重复的一行，或合成一个数；还没有提出。',
  }),
  'agreement:signer-without-payment': ({ personId }) => ({
    message: `${personId} 在签约的人里，付款表里却没有这个人的一笔。`,
    next: `付款表只写得下定好的数目。${SHARED_BY_PARTS}。只是漏了一行就补上；还没有提出。`,
  }),
  'agreement:already-signed': ({ waitingFor }) => ({
    message: `你已经签过这一份了，还差 ${waitingFor.join('、')} 没签。`,
    next: '不用再签，等他们答复就行；改主意了可以 answer="decline"，整份就作废。',
  }),
  'agreement:repeat-shape': {
    message: '次数要是 2 到 366 之间的整数。',
    next: '改 times 后重试；还没有提出。',
  },
  'buyer-short-of-money': ({ cents }) => ({
    message: `付钱的一方拿不出 ${cents / 100} 元，货和钱都没有动。`,
    next: MONEY,
  }),
  'obligation:its-price-is-theirs': {
    message: '这件事约好了要付钱，不能由你单方面免掉；对方的钱还悬着。',
    next: '两个人都同意就能免：propose_agreement(template="end", to_person="<对方>", ref_id="<义务编号>", text="<为什么>")，对方签了这一次就不用办；做到了就 respond_agreement(ref_id="<义务编号>", answer="confirm") 付钱；谈不拢请法官定。',
  },
  'obligation:paid-work-stays-between-you': {
    message: '这件事约好了由你付钱，不能转给别人。',
  },
  'goods-not-handed-over': ({ cause }) =>
    cause === 'settlement-goods-not-held'
      ? {
          message: '货没有交成：店里没有这么多。',
          next: '先补上货；店里的货见 query_table(topic="business", scope="mine")。',
        }
      : {
          message: '货没有交成：要双方在同一地点，而且货在交货人手里。',
          next: '先去找对方：go_to(destination="<对方ID>")；手里的货见 query_table(topic="ledger", scope="mine")。',
        },
  'pledged-goods-gone': {
    message: '对方手里已经没有抵押的货了；债还在。',
    next: '可以起诉：court_case(action="file", against="<义务编号>", text="<经过和诉求>")。',
  },
  'land-grant:unknown-parcel': {
    message: '没有这块可申请的公地。',
    next: '可申请的见 query_table(topic="property")。',
  },
  'enterprise-work-under-way': {
    message: '店里有人正在做东西，做完或者停下来才能关店。',
    next: '等做完再关；急的话请正在做的人先 work_shift(action="stop")。',
  },
  'owner-work-makes-a-recipe': {
    message: '老板自己上工要说明生产哪个配方。',
    next: '配方 ID 见 query_table(topic="business", scope="mine")；零售和服务店没有配方，靠 set_shop_policy 经营。',
  },
  'not-face-to-face': {
    message: '当面交货要买卖双方在同一地点，都醒着，不在路上。',
    next: '对方的位置见 query_table(topic="market", scope="mine")；去碰头或约个时间。',
  },
  'place-full': ({ room }) => ({
    message: `那里满了：里面和正往那边去的已经有 ${room} 人，进不去。`,
    next: '过一阵再去，或先去别处。',
  }),
  'outwork-away': ({ working, until, fareShortCents }, { endTime }) => ({
    message: `你人${working ? '在外地务工' : '在外出务工的路上'}${until === undefined ? '' : `，${endTime(until)} ${working ? '期满' : '到'}`}，办不了镇上的事。`,
    next: working
      ? fareShortCents > 0
        ? `等期满，用 wait_until 收尾；想提前回来还差 ${fareShortCents / 100} 元路费。`
        : '等期满，或 leave_town(action="return") 提前回来。'
      : '现在用 wait_until 收尾。',
  }),
  'no-active-intent': { message: '你现在没有在做需要停下来的事。' },
  'not-found': { message: '找不到它。', next: '帖子编号见 query_table(topic="board")。' },
  'ward-cannot-spend-money': {
    message: '对方是还不会自己花钱买饭的小孩，给钱吃不上。',
    next: '走到孩子身边把吃的给孩子：transfer_pay(to_account="<孩子ID>", commodity="<食物>", quantity=1)。',
  },
  ...same(['review-fact-not-reviewable'], { message: '只有亲身经历过、已经办完的事才能评价。' }),
  ...same(
    [
      'revision-conflict',
      'routine-revision-conflict',
      'earned-wage-revision-conflict',
      'public-procedure-revision-conflict',
      'public-proposal-revision-conflict',
      'study-revision-conflict',
      'housing-occupancy-revision-conflict',
      'public-labor-revision-conflict',
      'labor-revision-conflict',
      'rest-revision-conflict',
    ],
    { message: '就在刚才情况变了，没有执行。', next: '看一眼最新情况再试一次。' },
  ),
  'utility:connection-not-yours': { message: '没有这条归你开通的水电线路。' },
  'too-young-to-work': {
    message: '你还没到能受雇的年龄，不能上班，也不能接活收工钱；家里大人答应也不行。',
    next: '再去应聘也一样。可以上学、在家做饭、给人搭把手；别人当面给你零花钱或东西可以收。',
  },
  'too-young-to-vote': { message: '你还没到能投票的年龄，别人也不能替你投。' },
  'no-legal-capacity': {
    message: '你还没到能自己办这件事的年龄。',
    next: '可以请家里的大人来办。',
  },
  'statement-too-long': ({ chars, most }) => ({
    message: `当面一口气最多说 ${most} 字，你写了 ${chars} 字；没有说出去。`,
    next: '分成几句说。',
  }),
  'minor-pays-in-hand': ({ belowCents }, { yuan }) => ({
    message: `你还没成年，付钱要当面给，一次不到 ${yuan(belowCents)}。`,
    next: '走到对方跟前再付；多的请家里的大人付。',
  }),
  ...same(['custom-venue:venue-full', 'seat-already-sold', 'venue-full'], {
    message: '位子已经满了。',
  }),
  ...same(['bank-unavailable', 'insufficient-bank-reserves', 'bank has insufficient liquidity'], {
    message: '银行现在没有这么多钱可以放贷或支取。',
    next: '少一些，或过几天再来。',
  }),
  ...same(
    [
      'collateral-not-held',
      'property:not-held-in-shares',
      'property:seller-not-a-co-owner',
      'property:seller-not-a-party',
      'property:holder-not-a-party',
      'property:seller-not-holder',
    ],
    {
      message: '这处产业不在你名下。',
      next: '你的产业见 query_table(topic="property", scope="mine")。',
    },
  ),
  ...same(['collateral-already-mortgaged', 'property:lien-blocks-transfer'], {
    message: '这处产业还押着，要先还清贷款解押。',
    next: '欠多少见 query_table(topic="bank")；还钱用 bank_account(action="repay", amount_yuan=<元>)，还清自动解押。',
  }),
  ...same(['insufficient-down-payment', 'exceeds-mortgage-ltv'], {
    message: '借得太多，超过了抵押物能借的成数。',
    next: '少借一些。',
  }),
  'loan-already-repaid': { message: '这笔贷款已经还清了。' },
  'no-one-nearby': {
    message: '这里此刻没有别人，说了没人听见。',
    next: '跟不在这里的人说话，把 to_person 写上，能私信的就发过去；人在哪里见 query_table(topic="people")。',
  },
  'cannot-speak-to-self': { message: '不能跟自己说话。' },
  ...same(
    [
      'permit:unknown-parcel',
      'permit:unknown-permit',
      'construction:unknown-parcel',
      'property:unknown-property',
    ],
    { message: '没有这处地块、产业或许可。', next: '编号见 query_table(topic="property")。' },
  ),
  ...same(['land-grant:grantee-must-be-caller', 'land-grant:homestead-local-household-only'], {
    message: '按规定，你申请不了这块地。',
  }),
  'public-proposal-not-found': { message: '没有这个议案。', next: GOV },
  'public-voter-not-eligible': { message: '这次表决你没有投票资格。' },
  'public-action-outside-grant-or-invalid': {
    message: '这项政策改动不在允许的范围内。',
    next: GOV,
  },
  ...same(
    ['public-office-holder-required', 'public-office-term-ended', 'public-office-action-not-held'],
    {
      message: '只有现任、并且管这件事的公职人员才能办。',
      next: `${GOV}想让政策改变，可以用 civic_governance(action="propose_bill", …) 提交表决。`,
    },
  ),
  'public-office-daily-pay-limit': ({ mostCents }, { yuan }) => ({
    message: `一天最多从镇库拨 ${yuan(mostCents)}（镇库的一成），这一笔比一整天的还多。`,
    next: `分成几笔，每笔不超过 ${yuan(mostCents)}：当天拨不下的会自己排到能付的时候付。`,
  }),
  'routine-overlap': { message: '和你另一个习惯的时间撞上了。' },
  ...same(
    [
      'habit-supplier-ambiguous',
      'habit-supplier-unknown',
      'habit-buy-needs-a-counter',
      'habit-supplier-mismatch',
    ],
    { message: '找不到能长期供这种货的柜台。', next: MARKET },
  ),
  'invalid-routine-id': {
    message: '没有这个习惯。',
    next: '用 manage_habit(action="set", kind="<类型>") 新建一个。',
  },
  ...same(['routine-cancelled', 'routine-already-cancelled'], { message: '这个习惯已经取消了。' }),
  ...same(['habit-limit', 'routine-limit'], {
    message: '习惯太多了，最多就这些。',
    next: '先取消一个，你的习惯见 query_table(topic="calendar")。',
  }),
  ...same(['offer-unavailable-or-revised'], {
    message: '这笔挂单已经卖完或撤下了。',
    next: MARKET,
  }),
  ...same(['construction:parcel-not-held', 'permit:parcel-not-held'], {
    message: '你没有这块地的使用权。',
    next: '先拿地：build_on_land(action="land_grant", parcel_id="<地块ID>")；公地见 query_table(topic="property")。',
  }),
  'construction:permit-required': {
    message: '这块地还没有可用的开发许可。',
    next: '先申请：build_on_land(action="permit_apply", parcel_id="<地块ID>", house_type="<房型ID>")。',
  },
  'no-contact-from-away': {
    message: '你还没有对方的联系方式，不能发私信；你人在外地，也没法当面说。',
    next: '等回到镇上再找对方。',
  },
  'no-contact': ({ residentId }) => ({
    message: '你没有对方的联系方式，对方也没有找过你、没有开店、没有在公告板上留过话，私信发不到。',
    next: `去找对方当面说：go_to(destination="${residentId}")。见了面说话时带上 swap_contacts=true 就互换了联系方式，以后能私信。`,
  }),
  'contacts:not-face-to-face': ({ residentId }) => ({
    message: '交换联系方式要当面，对方不在你身边。',
    next: `先去找对方：go_to(destination="${residentId}")。`,
  }),
  ...same(['notice:not-present', 'not-present'], {
    message: '人不在办这件事的地方。',
    next: '先调用 go_to(destination="<地点或对方ID>")，到了再办。',
  }),
  'notice:unknown': { message: '没有这张告示。' },
  ...same(['premises-not-held', 'premises-too-small'], {
    message: '要有自己的、面积够用的经营场所才能开这项服务。',
    next: '场所见 query_table(topic="property")；搬过去用 manage_enterprise(action="move", firm_id="<企业ID>", place_id="<地点ID>")。',
  }),
  'vote-not-yet': {
    message:
      '你在这个镇没有选举权：来做客的回自己镇上投；新搬来的要住满几天、有住处、有工作、没有拖欠旧账。',
    next: '条件和你的进度见 query_table(topic="gov")。',
  },
  'child:already-expecting': { message: '已经怀着一个了。' },
  'child:no-mother': { message: '两个人里没有能怀孕的女方，要不了孩子。' },
  'couple:adults-only': { message: '成年人才能结婚。' },
  'couple:already': ({ personId }) => ({ message: `${personId} 已经结婚了。` }),
  'couple:not-one': {
    message: '你们不是夫妻。',
    next: '先结婚：propose_agreement(template="marriage", to_person="<对方>", text="…")。',
  },
  'couple:relatives': { message: '你们是近亲，不能结婚。' },
  'leave-town:goods-on-the-way': ({ goods }) => ({
    message: `你买的${goods}还在路上，到了以后才能走。`,
  }),
  'migration:dependents': ({ wardIds }) => ({
    message: `你走了，${wardIds.join('、')} 在镇上没有大人照看，不能丢下孩子出门；没有动身。`,
    next: '家里有别的大人在镇上时再去。',
  }),
  'migration:children': ({ wardIds }) => ({
    message: `你监护着 ${wardIds.join('、')}，迁走前要说孩子跟不跟你走；还没有动身。`,
    next: '带走填 with_children=true（车票按人头算）；填 false 就留给家里别的大人，没有大人就由镇上照看。',
  }),
  'migration:office-held': { message: '你还担任公职，任期内不能去别的镇。' },
  'migration:sojourning': ({ homeTown }) => ({
    message: `你的家在${homeTown}，从这里只能坐车回去，到了家再去别的镇。`,
    next: `go_to(destination="${/（(.+)）/u.exec(homeTown)?.[1] ?? homeTown}")。`,
  }),
  'migration:in-journey': { message: '你正在路上，到了才能再动身。' },
  'migration:no-route': {
    message: '本镇没有去那个镇的路线。',
    next: '有车去的镇和它们的 ID 见 query_table(topic="places")。',
  },
  'migration:not-at-station': ({ placeId }) => ({
    message: '去别的镇要在客运站上车，你不在那里。',
    next: `先调用 go_to(destination="${placeId}")。`,
  }),
  'migration:fare-short': ({ fareCents, cashCents }, { yuan }) => ({
    message: `钱不够：车票 ${yuan(fareCents)}${cashCents > 0 ? `，加上你要带的 ${yuan(cashCents)}` : ''}，手里的现金不够；没有动身。`,
    next: MONEY,
  }),
  'migration:invalid-request': { message: '没有说清去哪个镇、带多少钱。' },
  'leave-town:not-at-gate': ({ placeId }) => ({
    message: '离开本镇要从镇口走，你不在那里。',
    next: `先调用 go_to(destination="${placeId}")。`,
  }),
  'leave-town:office-held': { message: '你还担任公职，任期内不能离开本镇。' },
  'leave-town:owns-firm': ({ enterpriseId }) => ({
    message: `你名下还有企业 ${enterpriseId}，转让或关掉以后才能离开本镇。`,
    next: `关掉：manage_enterprise(action="close", firm_id="${enterpriseId}")。`,
  }),
  'leave-town:owns-property': ({ propertyId }) => ({
    message: `你名下还有房产或土地 ${propertyId}，卖掉以后才能离开本镇。`,
    next: `卖给镇上的人：propose_agreement(template="sell", commodity="${propertyId}", to_person="<买家>", amount_yuan=<价钱>, text="<要说的话>")。`,
  }),
  'leave-town:ward': ({ wardId }) => ({
    message: `你是 ${wardId} 的监护人，不能丢下孩子离开本镇。`,
  }),
  'leave-town:debt-due': ({ obligationId }) => ({
    message: `还有一笔到期账或已发行的凭证 ${obligationId} 未结，结清才能永久离镇。`,
    next: `respond_agreement(ref_id="${obligationId}", answer="pay")。`,
  }),
  'recipient-gone': { message: '对方已经不在镇上了。' },
  'resident-gone': { message: '你已经离开了这个镇。' },
  'agreement:with-yourself': { message: '不能和自己立约。' },
  'agreement:same-account': {
    message: '东西或钱进出的是同一个账户，不用立约。',
    next: '你这头是哪家店写在 as_enterprise_id，对方那头是店就在 to_person 写店名。',
  },
  'already-applied': ({ occupation }) => ({
    message: `你已经申请了「${occupation}」，还没出结果，不用再申请。`,
    next: `等结果就行；不想要了：job_employment(action="leave", public_post="${occupation}")。`,
  }),
  'agreement:too-many-open-proposals': {
    message: '你发出去还没人答复的提议太多了。',
    next: '等对方答复，或撤回旧的：respond_agreement(ref_id="<编号>", answer="withdraw")。',
  },
  'agreement:replaces-nothing-of-yours': {
    message: 'ref_id 要填你和对方之间的一份提议、一份在办的约定，或约定里的一次；没有提出。',
    next: '从某天起改，填整份约定的编号，due_time 写从哪天起，那天以前的照旧。编号见 query_table(topic="agreements", scope="open")。',
  },
  'agreement:replaced-by-its-own-signers': ({ personIds }) => ({
    message: `这份约定是 ${personIds.join('、')} 签的，要改要停也得是同样这些人签。`,
    next: 'to_person 写上另外签过字的人。',
  }),
  'agreement:what-stays-yours-has-no-price': {
    message: '货还是交货一方的，就没有货款；没有提出。',
    next: '保管、加工用 template="entrust"；要卖给对方用 template="sell"。',
  },
  'agreement:paid-before': ({ payments }, { time, yuan }) => ({
    message: `没有提出：这以前已经转过钱，你没说算不算在这份里：${payments
      .map(
        ({ no, from, to, cents, at, note }) =>
          `T${no}（${time(at)}，${from} 转给 ${to} ${yuan(cents)}${note.trim() === '' ? '' : `「${note}」`}）`,
      )
      .join('、')}。不说清楚，签了会照约定的数再付一次。`,
    next: `就是为这件事付的，加上 already_paid=[${payments.map(({ no }) => `"T${no}"`).join(', ')}]（只写算的那几笔），金额照总数写，签了只付剩下的；是送的或为别的事付的，写 already_paid=[]。`,
  }),
  'agreement:no-such-payment': {
    message: 'already_paid 里有一笔转账查不到，没有提出。',
    next: '写转账回执上的编号，像 already_paid=["T12"]；没有就写 already_paid=[]。',
  },
  'agreement:payment-counted-already': ({ no }) => ({
    message: `T${no} 这笔钱已经算进另一份签了的约定，不能再算一次。`,
    next: '去掉这一笔另提一份。',
  }),
  'agreement:payment-not-for-this': ({ no, from, to }) => ({
    message: `T${no} 是 ${from} 转给 ${to} 的，这份约定里没有 ${from} 还要付给 ${to} 的钱；没有提出。`,
    next: '去掉这一笔；付款人或收款人写错了就改对，店付的、付给店的要写店。',
  }),
  'obligation:part-too-large': ({ id, leftCents }, { yuan }) => ({
    message: `${id} 只要再付 ${yuan(leftCents)}；没有付。`,
  }),
  'obligation:paid-whole-only': ({ id, leftCents }, { yuan }) => ({
    message: `${id} 要一次付清 ${yuan(leftCents)}，不能只付一部分；没有付。`,
  }),
  'agreement:already-over': ({ id }) => ({
    message: `${id} 已经了结了，没有要停的。`,
    next: '还在办的见 query_table(topic="agreements", scope="open")。',
  }),
  'agreement:a-job-ends-by-leaving': {
    message: '雇工的约不这样停。',
    next: '做工的不干了用 job_employment(action="leave")；东家不雇了用 action="layoff"；改日薪、钟点用 action="hire"，对方答应就换成新的。',
  },
  ...same(['agreement:not-addressed-to-you', 'agreement:not-yours'], {
    message: '这份约定不是给你的，你答复不了。',
  }),
  'agreement:expired': {
    message: '这份提议已经过期。',
    next: '还想谈就重新调用 propose_agreement。',
  },
  'case:name-one-payment': {
    message: '几个人一起签的约定，要告就告欠你钱的那一个人、那一笔。',
    next: '那一笔的编号（像 A12.3）见 query_table(topic="agreements", scope="open")，用 against 写上再起诉。',
  },
  'obligation:not-your-debt': { message: '这笔不是你欠的，不用你来还。' },
  'obligation:a-deed-is-confirmed-by-the-creditor': {
    message: '这件事做完要由对方确认，不能自己确认。',
    next: '做完了就告诉对方，请对方确认。',
  },
  'obligation:not-your-claim': {
    message: '这笔不是欠你的，免除、展期、转让、确认和追讨要由债权人来办。',
  },
  'obligation:money-and-goods-are-settled-not-confirmed': {
    message: '钱和货要真的交过去才算履行，不能只确认。',
    next: '欠的人这样还：respond_agreement(ref_id="<编号>", answer="pay")，或用 transfer_pay 给，在 for_id 写上这个编号。',
  },
  'obligation:extension-must-be-later': { message: '新期限要比原来的晚。' },
  'case:against-yourself': { message: '不能起诉自己。' },
  'case:nothing-to-judge': {
    message: '这是对方提给你、还没签的约，用不着打官司。',
    next: '不答应就 respond_agreement(ref_id="<编号>", answer="decline")。人身的事（上班、结婚、合伙）谁也不能判对方签。',
  },
  'case:not-due-yet': ({ id, dueAt }, { time }) => ({
    message: `${id} 要到 ${time(dueAt)} 才到期，在那以前谁也不能判对方先付；没有办。`,
    next: '到期没付再告；要告的是别的事，就在 against 写那件事的编号，没有编号就写对方的名字。',
  }),
  'case:answer-first': ({ answerBy }, { time }) => ({
    message: `对方还没答辩，${time(answerBy)} 以前只能判 dismiss 驳回；没有判。`,
    next: '等对方答辩，或到了那时再判，到时会叫醒你。',
  }),
  'case:paid-since': ({ id }) => ({
    message: `立案以后 ${id} 已经还清了，不能再判付一次。`,
    next: '没有别的要判，就判 dismiss 驳回。',
  }),
  'case:order-text': { message: 'order 要写清去做什么（text，400 字以内）。' },
  'case:no-offer-to-sign': {
    message: '这个案子告的不是一份原告提了、被告没签的约，没有可以代签的。',
    next: '要被告去做一件事用 kind="order"；付钱用 transfer。',
  },
  ...same(['case:unknown-agreement', 'case:not-a-party', 'case:unknown-obligation'], {
    message: '这份约定或义务不存在、已经结束，或者你不是当事人，不能凭它起诉。',
    next: '你的约定和义务见 query_table(topic="agreements", scope="mine")。',
  }),
  'case:already-open-on-this-subject': {
    message: '这件事已经有案子在审了。',
    next: '案件见 query_table(topic="gov")。',
  },
  ...same(['case:not-the-respondent', 'case:not-the-filer'], {
    message: '你不是这个案子里该办这件事的一方。',
  }),
  'case:foreclose-is-for-bank-loans': {
    message:
      '银行告房贷的案子只能判 foreclose（房子收来还贷）或 dismiss（驳回）；别的案子不能判 foreclose。',
  },
  'case:loan-is-paid': { message: '这笔房贷已经还清，没有什么可收的。', next: '判 dismiss 驳回。' },
  'property:pledged-already': { message: '这处房产（或这一份）已经抵押给别人了，不能再抵押一次。' },
  'case:not-the-judge': { message: '只有在任法官能判案，而且不能判自己是当事人的案子。' },
  'case:dismiss-stands-alone': { message: '驳回（dismiss）不能和别的判项一起下。' },
  ...same(
    ['security:none-on-this-obligation', 'security:not-the-holder', 'security:no-default-fact'],
    { message: '现在还不能处置抵押物：要有抵押、已经违约，而且你是债权人。' },
  ),
  'invalid-deposit': { message: '押金的受益人要是别的居民，不能是自己。' },
  ...same(['seller-cannot-buy-own-bundle', 'seller-cannot-buy-own-card'], {
    message: '不能买自己发的套餐或次卡。',
  }),
  ...same(['card-refunded', 'card-expired'], { message: '这张卡已经过期或退掉了。' }),
  'insufficient-uses': { message: '卡上剩的次数不够。' },
  'insufficient-stock': { message: '卖家的货不够。', next: MARKET },
  'cannot-buy-own-offer': {
    message: '这是你自己（或你管的店）挂出来卖的货，不用买。',
    next: '不想卖了就用 market_sell(action="withdraw", offer_id="<挂单ID>") 撤回来。',
  },
  ...same(['invalid-stay', 'stay-too-long'], { message: '停留时间太长了，少待一会儿。' }),
  'trade:counter-short': ({ left }) => ({ message: `那个柜台上只剩 ${left} 份了。` }),
  'trade:commodity-unweighable': { message: '这种商品走不了跨镇货运。' },
  'trade:route-unknown': { message: '还没有通往那个镇的货运线路。' },
  'trade:counter-empty': { message: '邻镇那个柜台现在没有货。', next: MARKET },
  'trade:over-capacity': { message: '这几天的货车都装满了，过些天再订，或少订一些。' },
  'trade:seller-has-none': { message: '对方手里没有这么多货。' },
  'trade:deal-over': { message: '这份约定已经不在办了。' },
  'order-not-found': {
    message: '没有这张单，或它不是你的买卖。',
    next: '你的订单见 query_table(topic="market", scope="mine")。',
  },
  'order-is-over': { message: '这张单已经取消或退款了，没有什么要再办的。' },
  'only-the-seller-refunds': {
    message: '货已经交了，退不退款由卖家定；你是买家，退不了。',
    next: '去找卖家说。',
  },
  'refund-above-paid': ({ leftCents }, { yuan }) => ({
    message: `这张单最多还能退 ${yuan(leftCents)}。`,
  }),
  'goods-already-handed-over': {
    message: '这张单的货已经交出去了，不用再交。',
    next: '等买家确认收货，钱就到你账上；进展见 query_table(topic="market", scope="mine")。',
  },
  'seller-paid-required': {
    message: '买家还没付款，不能发货。',
    next: '不做了可以 fulfill_order(action="refund", order_id="<订单ID>") 关掉这张单。',
  },
  ...same(
    [
      'enterprise is bankrupt or closed',
      'enterprise is not active',
      'enterprise is closed',
      'enterprise is already closed',
    ],
    CLOSED_FOR_GOOD,
  ),
  ...same(['only-owner-may-change-managers', 'only-owner-may-change-piece-bonus'], {
    message: '只有老板能改店长和计件奖金。',
  }),
  'agent already belongs to enterprise': { message: '这个人已经在这家企业了。' },
  ...same(['enterprise job posting has no open slots'], {
    message: '这家现在不招人。',
    next: '还在招人的见 query_table(topic="jobs", scope="open")。',
  }),
  'enterprise-let-them-go': {
    message: '这家辞退过你，光凭招工牌进不去，要老板点头。',
    next: '用 job_employment(action="apply", firm_id="<店ID>", text="<想说的话>") 向老板提，老板答应就回去上班。',
  },
  'enterprise has not published a job posting': {
    message: '这家没有在招人。',
    next: '还在招人的见 query_table(topic="jobs", scope="open")。',
  },
  'no-payable-earned-wage': {
    message: '现在没有能领的工钱：都已结清，或店里没钱付。',
    next: '欠你的工钱见 query_table(topic="jobs", scope="mine")。',
  },
  'agent is not an enterprise employee': { message: '这个人不是这家企业的员工。' },
  'state-owned-enterprise-has-no-partners': {
    message: '国营企业归镇上，个人不能替它改股东、发股、发债或卖保单。',
    next: '不想管了就辞工：job_employment(action="leave", firm_id="<企业ID>")，由店里别的人接着管，没有别人就归镇长管。',
  },
  'state-owned:manager-from-outside': {
    message: '管事人要是这家店在册的人或现任镇长，到时候这个人已经不是了。',
    next: '店里现在有谁见 query_table(topic="gov")。',
  },
  'public-already-so': {
    message: '现在就是这样，不用再改；没有提出。',
    next: GOV,
  },
  'town-firm-needs-somebody': {
    message: '这家归镇上的企业现在没有别人能接手，你走了就没人管。',
    next: '先招一个人进来再辞：job_employment(action="post_job", firm_id="<企业ID>", open_slots=1)。',
  },
  'state-owned-enterprise-cannot-close': {
    message:
      '国营企业（含水电公用事业）不能关门，也不能被破产清算；经营亏损由镇财政按兜底制度承担。',
  },
  'enterprise-earned-obligations-require-settlement': {
    message: '还欠着员工工资，不能关门。',
    next: '先用 manage_enterprise(action="fund", amount_yuan=<元>) 把钱补上，发清工资再关。',
  },
  'current-operational-employment-required': {
    message: '你不是那里的员工，不能在那里上工。',
    next: '先找工作：query_table(topic="jobs", scope="open")。',
  },
  ...same(['public-voting-closed', 'public-voting-deadline-passed'], {
    message: '这项表决已经了结，不能再投。',
    next: GOV,
  }),
  ...same(['public-vote-change-disabled', 'public-vote-change-limit'], {
    message: '你不能再改投了。',
  }),
  'public-voting-still-open': { message: '这项表决还没截止，等截止后再说。' },
  'public-office-election-closing': { message: '这次选举正在计票，不能再投。' },
  'public-office-already-standing': { message: '你已经报名竞选这个公职了。' },
  'public-office-candidate-limit': { message: '这个公职的候选人已满，不能再报名。' },
  'public-office-not-standing': { message: '你没有在竞选这个公职。' },
  'public-office-candidate-not-standing': { message: '这个人没有在竞选这个公职。', next: GOV },
  'public-office-ballot-unchanged': { message: '你已经这样投过了。' },
  'public-office-self-payment': {
    message: '公职人员不能把公款拨给自己、自己的企业或自己所在的集体。',
    next: '替公家垫的钱，请全镇表决：civic_governance(action="propose_bill", to_account="<你的 ID>", amount_yuan=<垫的数>, text="<垫了什么>")。',
  },
  'public-office-parameter-step-too-large': {
    message: '一次改动的幅度太大，公职人员单独颁布不了。',
    next: '分几次改，或用 civic_governance(action="propose_bill", …) 提交表决。',
  },
  ...same(['public-payment-source-not-found', 'public-payment-source-insufficient'], {
    message: '镇财政的钱不够付这笔拨款。',
  }),
  'public-payment-recipient-not-available': { message: '收款方现在不能收款（不存在或已停业）。' },
  'bundle:unknown': {
    message: '没有这个套餐，或者已经不卖了。',
    next: '在卖的见 query_table(topic="market")。',
  },
  'bundle:your-own': { message: '这是你自己店里的套餐，不能自己买。' },
  'bundle:no-card': { message: '这个套餐不卖次卡，只能单买。' },
  'prepaid-card:seller-refunds': ({ sellerId }) => ({
    message: `退卡由卖家 ${sellerId} 办，没用完的次数折成钱退给你。`,
    next: `跟卖家说：talk(to_person="${sellerId}", text="<想退卡>")。`,
  }),
  'group-needs-others': {
    message: '群里除了你没有别人。',
    next: '用 to_person 写上要拉进群的人。',
  },
  'group-not-found': {
    message: '没有这个群，或者你不在群里。',
    next: '你的群见 query_table(topic="messages")。',
  },
  'land-grant:already-granted': {
    message: '这块地已经批给别人了。',
    next: '还能申请的见 query_table(topic="property")。',
  },
  'residence-not-permitted: no title to a home here, no tenancy in force here and no registered family living here':
    {
      message: '你不能登记住在那里：没有房产、租约，也没有家人住在那儿。',
      next: '想租就用 propose_agreement(template="rent", place_id="<地方>", …) 跟房主提。',
    },
  'trade:not-authorized': { message: '你不能用这个账户做跨镇买卖。' },
  'land-grant:grantee-cannot-pay': { message: '你的钱不够付这块地的价款。', next: MONEY },
  'construction:builder-not-holder': { message: '只有这块地的持有人能在上面盖房。' },
  'house-type:missing': {
    message: '没说盖哪一种房型。',
    next: `用 house_type 写房型ID。${HOUSES}`,
  },
  'house-type:unknown': ({ asked, like }) => ({
    message:
      like.length === 0
        ? `没有叫「${asked}」的房型。`
        : `「${asked}」有几种样子：${like.join('、')}。`,
    next: like.length === 0 ? HOUSES : '挑一个房型ID写进 house_type。',
  }),
  'house-type:lot-too-small': ({ name, needs, lot }) => ({
    message: `「${name}」要占宽 ${needs.widthM} 米、深 ${needs.depthM} 米，这块地宽 ${lot.widthM} 米、深 ${lot.depthM} 米，放不下。`,
    next: `换一种小的，或换一块地。${HOUSES}`,
  }),
  'construction:not-as-permitted': ({ permitted }) => ({
    message: `这块地批的是「${permitted}」，只能盖这一种。`,
    next: '不写 house_type 就照批的盖。',
  }),
  ...same(['construction:building-exists', 'construction:permit-already-used'], {
    message: '这块地上已经有房子，或正在盖。',
  }),
  'construction:above-parcel-ceiling': ({ ceilingSqm }) => ({
    message: `这块地上最多能盖 ${ceilingSqm} ㎡。`,
    next: `换一种小的房型。${HOUSES}`,
  }),
  'construction:crew-at-work': ({ firmName, enterpriseId }) => ({
    message: `你自己的「${firmName}」正在盖这栋楼。`,
    next: `改工钱或人数：job_employment(action="post_job", firm_id="${enterpriseId}", …)；加钱：manage_enterprise(action="fund", firm_id="${enterpriseId}", amount_yuan=<元>)；要换人盖，先把它关掉：manage_enterprise(action="close", firm_id="${enterpriseId}")。`,
  }),
  'construction:under-contract': ({ firmName, dueAt }, { time }) => ({
    message: `「${firmName}」答应 ${time(dueAt)} 前盖好，还没到期，不能换人。`,
    next: '等到期，或跟对方商量。',
  }),
  'construction:town-money-short': ({ treasuryCents, advanceCents }, { yuan }) => ({
    message: `镇上盖房，总价不能超过公账现有的 ${yuan(treasuryCents)}，先付的不能超过今天还能拨的 ${yuan(advanceCents)}。`,
    next: '盖小一点、先付少一点，尾款盖好了你确认才付；或等公账有了钱再来。',
  }),
  'construction:own-firm': {
    message: '那是你自己的店，不用跟自己签约。',
    next: '用 build_on_land(action="build", …) 直接开工。',
  },
  'construction:advance-below-price': {
    message: '先付的钱要少于总价。',
    next: '把 amount_yuan 改小；尾款等楼盖好、你确认了才付。',
  },
  'permit:floor-area-above-ratio': ({ ceilingSqm }) => ({
    message: `这块地上最多能盖 ${ceilingSqm} ㎡。`,
    next: `换一种小的房型。${HOUSES}`,
  }),
  'permit:industrial-outside-industrial-district': {
    message: '工业用的楼只能盖在工业片区。',
    next: '换一种房型，或去工业片区拿地：query_table(topic="property")。',
  },
  'permit:parcel-has-open-permit': {
    message: '这块地已经有一份许可了：在等批，或已经批准。',
    next: '进展见 query_table(topic="property", scope="mine")。',
  },
  'permit:authority-not-competent': {
    message: '这份许可不归你批：建房许可由镇长批，镇长自己的由法官批。',
    next: '谁在任见 query_table(topic="gov")。',
  },
  'permit:not-pending': { message: '这份申请已经批过了。' },
  'permit:refusal-needs-reason': {
    message: '不批要说明理由。',
    next: '再写上 reason="<为什么不批>"。',
  },
  'permit:self-decision': {
    message: '自己的申请自己不能批：镇长的由法官批，已经在等他批了。',
    next: '法官是谁见 query_table(topic="gov")，可以去说一声。',
  },
  'see-doctor-not-at-a-clinic': {
    message: '看病要到卫生院。',
    next: '先调用 go_to(destination="卫生院")。',
  },
  'see-doctor-no-staff-on-duty': { message: '卫生院现在没有医护值班，过一会儿再来。' },
  'market:not-a-market-place': ({ placeIds }) => ({
    message: '这个地方不是集市，摆不了摊。',
    next:
      placeIds[0] === undefined
        ? '本镇没有集市。'
        : `集市在 go_to(destination="${placeIds[0]}")；到那里不填 place_id 就能摆。`,
  }),
  'market:not-at-place': ({ placeId }) => ({
    message: '摆摊要人在集市。',
    next: goThere(placeId),
  }),
  'market:not-a-market-day': ({ next }) => ({
    message: '今天不是集日，不能摆摊。',
    next: `下几次集日：${next.map((day) => `第 ${day} 天`).join('、')}。`,
  }),
  'market:stall-already-open': {
    message: '你的摊子已经支起来了，今天不用再交摊位费。',
    next: '往摊上添货：market_sell(action="stall", commodity="<商品名>", quantity=<份数>, unit_price_yuan=<单价>)，不再收摊位费。',
  },
  'market:stall-window': { message: '现在不是摆摊的时段。' },
  ...same(
    [
      'only the buyer may pick up this order',
      'only the buyer may request delivery',
      'only the assigned courier may complete it',
      'only another resident may gig-deliver; buyer should call online_pickup',
      'only the buyer may return this order',
    ],
    { message: '这张单不归你办：买家自己取件，代送要别的居民来接。' },
  ),
  'return window has passed': { message: '退货期已经过了。' },
  'already away on outwork': { message: '你已经在外出务工了，不用再出发。' },
  ...same(
    [
      'cannot depart for outwork while in transit',
      'cannot depart for outwork while busy with an in-town activity',
    ],
    { message: '你手头还有事或在路上，现在走不了。', next: '等忙完再出发。' },
  ),
  'leave your local job before departing for out-of-town work': {
    message: '出去打工前要先辞掉镇上的工作。',
    next: '调用 job_employment(action="leave")。',
  },
  ...same(['not currently away on outwork', 'not currently on home leave'], {
    message: '你没有在外地务工。',
  }),
  'can only start early return while working at the outside destination': {
    message: '到了外地开始干活以后才能提前返乡，路上不行。',
    next: '先用 wait_until 等待到达。',
  },
  'no-public-job-to-leave': { message: '你现在没有工作可辞。' },
  'stop-public-work-first': {
    message: '你正在上公职的班，先停下来再辞。',
    next: '调用 work_shift(action="stop")。',
  },
  'current-public-employment-required': {
    message: '你没有这份公职。',
    next: '想应聘就 job_employment(action="apply", public_post="<岗位>")；空着的见 query_table(topic="jobs")。',
  },
  'road:shape': { message: '路至少要两个点，宽 6 到 40 米。' },
  'road:exists': ({ roadId }) => ({ message: `已经有一条编号 ${roadId} 的路。` }),
  'road:not-joined': ({ metres }) => ({
    message: `路的起点不在任何一条街上，离最近的街还有 ${metres} 米。`,
    next: '起点放到一条已有的街上（12 米以内会自动接上）。',
  }),
  'road:too-short': ({ metres }) => ({ message: `路太短，至少 ${metres} 米。` }),
  'road:in-water': ({ water }) => ({
    message: `路压到了水里：${water}。`,
    next: '绕开水面，或在已有的桥头接。',
  }),
  'road:on-ground': ({ what, metres }) => ({
    message: `路会压到${what}（离起点约 ${metres} 米）。`,
    next: '绕开它再画。',
  }),
  'road:along-a-street': ({ metres }) => ({
    message: `路有 ${metres} 米和一条老街叠在一起。`,
    next: '横穿老街可以，贴着它走不行。',
  }),
  'rent:below-asking': ({ askedCents, offeredCents }, { yuan }) => ({
    message: `开发商按镇上现在的房租每期要 ${yuan(askedCents)}，你出的是 ${yuan(offeredCents)}，不够。`,
    next: `把 amount_yuan 改成 ${yuan(askedCents)} 再提。`,
  }),
  'rent:no-ordinary-home': {
    message: '普通楼里现在没有空房。',
    next: '新楼盖好会有；别处的空房见 query_table(topic="property")。',
  },
  'case:outside-the-town': ({ placeId }) => ({
    message: '开发商不在镇上，镇上的法官管不到。',
    next: `不想租了当场就能退：propose_agreement(template="end", to_person="开发商"${placeId === null ? '' : `, place_id="${placeId}"`}, text="<为什么>")。`,
  }),
  'no-building-site-hires': {
    message: '今天没有工地招人，或开发商存进来的工钱已经用完。',
    next: '等新的工地开工再来，招几个人见 query_table(topic="jobs")；别的活也在那里。',
  },
  'public-labor-enterprise-owner': {
    message: '你管着自己的店，不能同时当公职。',
    next: '想当公职：先关店，或换没有公职的合伙人来管（manage_enterprise(action="partners", run_by="<谁>")），你只占份额不碍事；工地上按天的活不算公职，管着店也能干。',
  },
  'public-post-or-firm': ({ personId, job }) => ({
    message: `${personId ?? '你'}在公职「${job}」上，不能同时管店；没有办。`,
    next: '占份额不碍事：合伙开店，run_by 写没有公职的合伙人来管；要自己管，先辞去公职：job_employment(action="leave")。',
  }),
  'no-application-waiting': {
    message: '你没有正在等结果的这项申请。',
    next: '你申请过什么见 query_table(topic="jobs", scope="mine")。',
  },
  'treasury-short-of-wages': {
    message: '镇库现在的钱不够付你这一班的工钱，班没有开。',
    next: '职位还是你的，等镇库进了钱再来；镇库有多少钱见 query_table(topic="gov")。',
  },
  'public-worker-physically-unavailable': {
    message: '你现在精力或健康太低，上不了公职的班。',
    next: '先吃饭、睡觉；健康低就去看病：go_to(destination="卫生院")。',
  },
  'contacts:unknown-person': { message: '镇上没有这个人。', next: PEOPLE },
  'contacts:self': { message: '不能和自己交换联系方式。' },
  'notice:no-contact-on-it': { message: '这张告示没有留联系方式。' },
  'property:unknown-counterparty': { message: '镇上没有这个人。', next: PEOPLE },
  'property:unknown-buyer': { message: '镇上没有这个买家。', next: PEOPLE },
  'agreement:unknown-resident': { message: '镇上没有这个人。', next: PEOPLE },
  'obligation:unknown-resident': { message: '镇上没有这个人。', next: PEOPLE },
  'agreement:unknown-template': {
    message: '没有这种约定。',
    next: '能立哪些约定，见 propose_agreement 的 template。',
  },
  'agreement:unknown-arbitrator': { message: '找不到你指定的仲裁人。', next: PEOPLE },
  'spouse-insufficient-balance': { message: '伴侣的钱不够付这一份。' },
  'loan-not-defaulted': { message: '这笔贷款没有逾期。' },
  'online-order-not-ready': { message: '包裹还在路上。', next: ONLINE },
  'online-order-not-returnable': { message: '这张网购单现在退不了。' },
  'unknown-online-order': { message: '没有这张网购单。', next: ONLINE },
  'unknown-online-listing': { message: '没有这件网上寄卖的货。', next: ONLINE },
  'unknown-outwork-destination': {
    message: '没有这个外出务工的去处。',
    next: '去处见 query_table(topic="jobs")。',
  },
  'recipe:inedible': ({ commodities }) => ({
    message: `${commodities.join('、')} 不能吃，混进去整份就不能当饭了；没有做，料还在。`,
    next: '把它从 materials 里去掉再做。',
  }),
  'recipe:ingredient-unfit': ({ commodity }) => ({
    message: `「${commodity}」不是能这样加工的料。`,
    next: '你手上有什么见 query_table(topic="ledger", scope="mine")。',
  }),
  'recipe:ingredient-twice': ({ commodity }) => ({
    message: `materials 里「${commodity}」写了两次。`,
    next: '合成一行，写总数量。',
  }),
  'recipe:method-takes-no-mixture': ({ method }) => ({
    message: `没有「${method}」这种加工法。`,
    next: 'method 可用 mix、heat、cut、refine。',
  }),
  'recipe:fuel-needed': () => ({
    message: '加热要烧东西，店仓里没有电，也没有别的能烧的。',
    next: '给店里进些电再做；在家做就不用，家里通着电。',
  }),
  'recipe:place-required': ({ placeId, firmName }) => ({
    message:
      firmName === null
        ? '自己做东西要有灶用：在自己住处，或去别人家、别人店里，那边得有住的人或店里的人在。'
        : `给「${firmName}」做东西，要人在店里。`,
    next:
      placeId === null
        ? firmName === null
          ? '你现在没有住处；空房见 query_table(topic="property")。'
          : '这家店没有铺面：用 manage_enterprise(action="move", place_id="<地点ID>") 先找个地方。'
        : goThere(placeId),
  }),
  'recipe:tool-needed': ({ capability }) => ({
    message: `没有合用的家什：这种加工要一件能${TOOL_WORK[capability] ?? '干这活'}的工具，你这里没有，或者已经用坏了。`,
    next: '「工具」哪里有卖见 query_table(topic="market", filter="工具")。',
  }),
  'recipe:too-long': ({ mostTimes }) => ({
    message: '一口气做不了这么多，一次最多干 8 小时。',
    next: mostTimes < 1 ? '把用料减少再做。' : `times 最多填 ${mostTimes}。`,
  }),
  'recipe:too-many-steps': ({ most }) => ({
    message: `这料已经加工过太多道，最多 ${most} 道。`,
    next: '换加工得少一些的料。',
  }),
  'recipe:name': {
    message: '名字不能用：要 1 到 24 个字，不带 #。',
    next: '换个名字再来。',
  },
  'recipe:name-taken': ({ label }) => ({
    message: `「${label}」是镇上通行的商品，口岸、店家和各家产线都认这个名字收货；你做的是另一样东西，不能也叫这个。没有做，料还在。`,
    next: `起个别的名字，例如 recipe_name="自制${label}"。`,
  }),
  'recipe:not-tried': {
    message: '你没有试成过这个配方，登记不了。',
    next: '先 cook_or_craft(action="try", ...) 试成了，再用回执里的 recipe_id 登记。',
  },
  'recipe:unknown': { message: '没有登记过这个配方。', next: RECIPES },
  'recipe:not-yours': ({ registrantId }) => ({
    message: `这个配方是 ${registrantId} 的，做法没有公开。`,
    next: '可以跟本人商量；自己试成过同样的做法也能做。',
  }),
  'recipe:already-registered': ({ recipeId, registrantId }) => ({
    message: `同样的做法 ${registrantId} 已经登记过了。`,
    next: `你自己试成过，照样能做：cook_or_craft(action="make", recipe_id="${recipeId}")。`,
  }),
  'unknown-recipe': { message: '这家企业没有这个配方。', next: RECIPES },
  'recipe-not-of-this-trade': { message: '这个配方不是这一行的。', next: RECIPES },
  'already-making': { message: '产线本来就是这个配方。' },
  'delegated-manager-must-be-employee': {
    message: '店长要先是这家的员工。',
    next: '先请对方入职，再设为店长。',
  },
  'agreement:already-answered': { message: '这份约定已经有结果了，不用再答复。' },
  'obligation:already-closed': { message: '这一项已经了结了。' },
  'case:already-closed': { message: '这个案子已经结了。' },
  'case:discharge-already-closed': { message: '这一项已经了结，不用再判免除。' },
  'case:remedy-not-allowed': { message: '这类案子不能这样判。' },
  'wait-for-seller-delivery': {
    message: '货款已托管，要等卖家交货，你不用替他发货。',
    next: '收到货后 fulfill_order(action="confirm_receipt", order_id="<订单ID>")；不想等可以 action="refund" 取消。',
  },
  'shipped-order-requires-parcel': {
    message: '这张单要在驿站寄包裹交货。',
    next: '先去驿站再交货。',
  },
  'own-goods-without-price': {
    message: '这样货还没定价，没法算钱给店里。',
    next: '先用 set_shop_policy 定个价，再来拿。',
  },
  'due-unreadable': TIME_UNREADABLE,
  'template-value-unreadable': TIME_UNREADABLE,
  'invalid-time': TIME_UNREADABLE,
  'wait:time-passed': ({ at }, say) => ({
    message: `${say.time(at)} 已经到了或过了，没有什么可等的。`,
    next: '还有事就接着办；要等就写以后的时间。',
  }),
  'agreement:expires-unreadable': TIME_UNREADABLE,
  'obligation:due-unreadable': TIME_UNREADABLE,
  'recipient-not-here': {
    message: '对方不在你身边。',
    next: '先去找对方：go_to(destination="<对方ID>")，或发私信。',
  },
  'recipient-in-transit': {
    message: '对方正在路上，没法当面说话。',
    next: '等对方到了再说；有联系方式的话会直接发成私信。',
  },
  'loan-not-found': { message: '没有这笔贷款。', next: '你的贷款见 query_table(topic="bank")。' },
  'defaulted-debt-outstanding': {
    message: '你有逾期没还的贷款，还清以前不能再借。',
    next: '先还款：bank_account(action="repay", amount_yuan=<元>)。',
  },
  'labor-effort-spent': {
    message: '你现在的精力或健康撑不下这么长的班。',
    next: '把 hours 改短，或先 sleep_or_rest(action="sleep")。',
  },
  'study-place-required': {
    message: '这里不是上课的地方。',
    next: '上课的地方见 query_table(topic="places")。',
  },
  'not-a-final-good': { message: '这不是能直接用掉的东西。' },
  'not-edible': { message: '这不能吃。' },
  'not-eaten-alone': {
    message: '这是做菜的料，不能空口吃。',
    next: '在家和别的料一起下锅：cook_or_craft(action="try", ...)。',
  },
  'not-in-one-place': ({ residentId }) => ({
    message: '当面交东西，两个人要在同一个地方。',
    next: `先去找对方：go_to(destination="${residentId}")。`,
  }),
  'balance-short': ({ requiredCents, availableCents }, { yuan }) => ({
    message: `钱不够：需要 ${yuan(requiredCents)}，只有 ${yuan(availableCents)}。`,
    next: MONEY,
  }),
  'goods-short': ({ commodity, required, available }) => ({
    message: `${commodity} 不够：需要 ${required}，只有 ${available}。`,
  }),
  'stock-short': ({ commodity }) => ({ message: `${commodity} 的货不够。`, next: MARKET }),
  'port-does-not-trade': ({ commodity }) => ({
    message: `口岸不做「${commodity}」的买卖。`,
    next: '口岸只做镇上通行的商品，买进和卖出的品类也不一样，见 query_table(topic="market")；自己配方做的东西在镇上卖。',
  }),
  'port-depth': ({ commodity, remaining }) => ({
    message:
      remaining > 0
        ? `口岸今天只剩 ${remaining} 份${commodity}的额度。`
        : `口岸今天${commodity}的额度用完了，每天 00:00 换新额度，那时再试。`,
  }),
  'withdrawal-exceeds-deposit': ({ requestedCents, availableCents }, { yuan }) => ({
    message: `要取 ${yuan(requestedCents)}，能取的存款只有 ${yuan(availableCents)}。`,
    next: '你的存款见 query_table(topic="bank")。',
  }),
  'loan-limit': ({ open }) => ({
    message: `你已经有 ${open} 笔没还清的贷款，不能再借。`,
    next: '先还款：bank_account(action="repay", amount_yuan=<元>)。',
  }),
  'firm-credit-limit': ({ requestedCents, maxCents }, { yuan }) => ({
    message: `这笔店贷款要 ${yuan(requestedCents)}，超过这类借款的上限 ${yuan(maxCents)}（无抵押额度更低）。`,
    next: '少借一些或加抵押物；额度与利率见 query_table(topic="bank")。',
  }),
  'firm-loan-above-collateral': ({ requestedCents, maxCents, collateralValueCents }, { yuan }) => ({
    message: `抵押物估值 ${yuan(collateralValueCents)}，最多抵押贷 ${yuan(maxCents)}，你要借 ${yuan(requestedCents)}。`,
    next: '少借一些，或先 bank_account(action="quote", amount_yuan=<元>) 看能贷多少、利率多少。',
  }),
  'bank-reserve-short': ({ requestedCents, lendableCents, reserveRatioBps }) => ({
    message: `受银行存款准备金约束（准备金率 ${(reserveRatioBps / 100).toFixed(2)}%），现在最多可贷 ${lendableCents / 100} 元，不够借 ${requestedCents / 100} 元。`,
    next: '把金额降到可贷额度内，或等镇上存款增加后再借；当前可贷额见 query_table(topic="bank")。',
  }),
  'firm-collateral-not-available': ({ collateral }) => ({
    message: `「${collateral}」不能作这笔店贷款的抵押：不在店或老板名下、已经押出去，或店里没有这份存货或设备。`,
    next: '名下房产查 query_table(topic="property")，店里存货与设备查 query_table(topic="business", scope="mine")。',
  }),
  'public-loan-payment-too-small': (
    { monthlyPaymentCents, minMonthlyPaymentCents, maxTermMonths },
    { yuan },
  ) => ({
    message: `每月还 ${yuan(monthlyPaymentCents)} 太少，在 ${maxTermMonths} 个月上限内还不清；每月至少还约 ${yuan(minMonthlyPaymentCents)}。`,
    next: '提高 monthly_payment_yuan（每月还款元数），或改由上级出借。',
  }),
  'public-loan-project-invalid': ({ project }) => ({
    message: `借款工程「${project}」不是本镇写明的公共工程。`,
    next: 'project 可选：road、clinic、water-works、power-station（公路、诊所、水厂、供电扩容）。',
  }),
  'public-loan-lender-invalid': ({ lender }) => ({
    message: `出借方「${lender}」不对。`,
    next: 'lender 填 town-bank（镇银行）、superior（上级政府）或 residents（居民认购）。',
  }),
  'public-loan-above-limit': ({ requestedCents, maxCents }, { yuan }) => ({
    message: `这笔借款 ${yuan(requestedCents)} 超过该出借方的额度上限 ${yuan(maxCents)}。`,
    next: '减少 amount_yuan 再提交表决。',
  }),
  'guarantor-invalid': ({ guarantorId }) => ({
    message: `担保人「${guarantorId}」不合适：要是另一位在镇居民，不能由借款经办人自己担保自己。`,
    next: '换一位愿意签字的居民作担保人，或不填 guarantor_id（不填就只有店担责）。',
  }),
  'firm-close-insolvent': ({ owedCents, cashCents }, { yuan }) => ({
    message: `店还有银行贷款或欠款没付清（债约 ${yuan(owedCents)}，店账现金只有 ${yuan(cashCents)}）；普通关门不能把债丢下或把货分走躲债。`,
    next: '有钱就先还清，或走正式破产：manage_enterprise(action="bankrupt", firm_id="<店>")（清算按抵押、工钱、税社保、普通债、份额分，或提延期/减免方案请债主表决）。',
  }),
  'bankruptcy-in-progress': ({ caseId }) => ({
    message: `这家店已在破产程序里（案件 ${caseId}），不能走普通关门、分红或抽钱出来躲债。`,
    next: '案件进展、债权名单和方案票数见 query_table(topic="bank")；方案在表决期就由债主用原表决入口投票。',
  }),
  'bankruptcy-not-creditor-voter': ({ caseId }) => ({
    message: `重整方案只由本案列明的债主按欠款金额投票，你不在这份债权名单里（案件 ${caseId}）。`,
    next: '债权名单、你的票权和已投比例见 query_table(topic="bank")。',
  }),
  'bankruptcy-plan-not-open': ({ caseId }) => ({
    message: `破产案件 ${caseId} 的重整方案现在不在表决期（可能已过了期限或已有结果）。`,
    next: '最新状态和清算分配结果见 query_table(topic="bank")；谈不成会自动或按申请进入清算。',
  }),
  'bankruptcy-not-insolvent': ({ liabilitiesCents, assetsCents, overdueCents }, { yuan }) => ({
    message: `账上事实不够破产条件：账上负债约 ${yuan(liabilitiesCents)}，可变现资产约 ${yuan(assetsCents)}，到期未付欠款 ${yuan(overdueCents)}。`,
    next: '要有到期还不上（或逾期贷款）或欠的比有的多，才立得了破产案；店里账务见 query_table(topic="business", scope="mine")。',
  }),
  'bankruptcy-not-party': ({ enterpriseId }) => ({
    message: `你不是店 ${enterpriseId} 的负责人、合伙人或债主，不能替它提破产。`,
    next: '店主/管事人、合伙人或店老板可提：manage_enterprise(action="bankrupt", firm_id="<店>")；重整加延期或减免参数。',
  }),
  'bankruptcy-no-plan-terms': {
    message:
      '重整条款没写好：延期天数或减少欠款比例不能都不写（也不能全是 0），减免比例要小于 100%，且要有非工钱的债主欠款。',
    next: '例如延期一个月并减两成债：manage_enterprise(action="bankrupt", firm_id="<店>", extend_days=30, reduce_percent=20)。',
  },
  'job-named-as-a-public-post': ({ occupation }) => ({
    message: `「${occupation}」是镇上的公职，店里雇人不能叫这个名字。`,
    next: '在 occupation_name 里写这份活实际做什么，如 "看门保洁"。',
  }),
  'workplace-too-small': ({ holds }) => ({
    message: `地方不够：这里最多装得下 ${holds} 个人做工。`,
    next: `人手要再多，就换个大些的地方：盖楼，或租空铺 ${SHOPS}，再用 manage_enterprise(action="move", place_id="<地点ID>") 搬过去。`,
  }),
  'place-not-yours': ({ placeId }) => ({
    message: `${placeId} 是别人的楼，或者已经租给别人了，你不能在那里开店。`,
    next: `跟房主签租约，或换一个空着的铺面：${SHOPS}。`,
  }),
  'already-employed': ({ job }) => ({
    message: `你已经有工作「${job}」了。`,
    next: '想换工作就先调用 job_employment(action="leave") 离职。',
  }),
  'counter-buyer-must-be-at': AT_THE_COUNTER,
  'served-on-site-at': AT_THE_COUNTER,
  'own-goods-at-place': AT_THE_COUNTER,
  'own-goods-short': ({ held }) => ({
    message: `你自家店里只有 ${held} 份，不够。`,
    next: '减少数量再拿。',
  }),
  'agent-busy': ({ activity, until }, { endTime }) =>
    BUSY[activity]?.(endTime(until)) ?? BUSY_AT_WORK(endTime(until)),
  'firm-lacks-inputs': ({ commodities }) => ({
    message: `企业缺原料，没有开工${commodities.length === 0 ? '。' : `：${commodities.join('、')}。`}`,
    next: '用 port_trade(action="import", commodity="<原料>", quantity=<数量>, as_enterprise_id="<企业ID>") 或 market_buy 进货后再来。',
  }),
  'online-order-waits-at': ({ placeId }) => ({
    message: '包裹到了，要到取件点拿。',
    next: `先调用 go_to(destination="${placeId}")。`,
  }),
  'delivery-not-arrived': ({ arrivesAt }, { endTime }) => ({
    message: `包裹还在路上，${endTime(arrivesAt)} 到。`,
    next: '到了再办。',
  }),
  'outwork-stay': ({ minDays, maxDays }) => ({ message: `外出要待 ${minDays} 到 ${maxDays} 天。` }),
  'station-required': ({ station, nearestPlaceId }) => ({
    message: `这里没有空的${STATIONS[station]}。`,
    next: goThere(nearestPlaceId),
  }),
  'workplace-required': ({ nearestPlaceId }) => ({
    message: '上工要人在上班的地方。',
    next: goThere(nearestPlaceId),
  }),
  'shift-too-short': ({ shiftMinutes, needMinutes, baseMinutes, proficiencyPercent }) => ({
    message: `这一班 ${shiftMinutes} 分钟做不完一批：${
      baseMinutes === undefined || proficiencyPercent === undefined
        ? ''
        : `熟手要 ${baseMinutes} 分钟，按你的熟练度 ${proficiencyPercent}% `
    }要 ${needMinutes} 分钟，没有开工。`,
    next:
      needMinutes <= LONGEST_SHIFT_MINUTES
        ? `改传 hours=${Math.ceil(needMinutes / 30) / 2}，或换耗时更短的配方。`
        : '一班最多 8 小时，你现在的手艺一班做不完：换耗时更短的配方，或请熟手来做。',
  }),
  'dividend-cuts-payroll': ({ cashCents, reserveCents }, { yuan }) => ({
    message: `店里有 ${yuan(cashCents)}，要留 ${yuan(reserveCents)} 发在岗员工这一班的工资，最多能分 ${yuan(Math.max(0, cashCents - reserveCents))}。`,
    next: '把 amount_yuan 降到这个数以内再试。',
  }),
  'hire-refused': ({ cause }, say) =>
    HIRE_REFUSED[refusalCodeOf(cause)] ?? wordsFor(cause, say) ?? TOWNS_FAULT,
  'enterprise-owner-only': { message: '这件事只有老板能办。' },
  'state-owned-price-out-of-range': ({ minCents, maxCents }, { yuan }) => ({
    message: `国营水电的单价须在 ${yuan(minCents)} 到 ${yuan(maxCents)} 之间，含上下限。`,
    next: '在这个范围内填写 unit_price_yuan。',
  }),
  'state-owned-utility-reserve-protected': ({ minimum, commodity }) => ({
    message: `出口后仓库和柜台合计至少要留 ${minimum} 单位的${commodity}，供镇上使用。`,
  }),
  'state-owned-enterprise-no-private-dividend': {
    message: '国营企业赚的钱是镇上的，不能分红。',
  },
  'firm-needs-everybody': ({ waitingFor }) => ({
    message: `这件事要全体合伙人签字，还差 ${waitingFor.join('、')}。`,
    next: '用 manage_enterprise 提出来，镇上会请其他人签。',
  }),
  'above-solo-limit': ({ limitCents, outCents }, { yuan }) =>
    limitCents === 0
      ? {
          message: '这是大家一起管的钱，谁都不能单独动。',
          next: '付钱：transfer_pay(as_enterprise_id="<编号>", to_account="<收款人>", amount_yuan=<元>)，会请每个人签；要让一个人能经手，用 manage_enterprise(action="partners", run_by="<谁>", solo_limit_yuan=<一次最多>)，也要全员签。',
        }
      : {
          message: `这一笔要从店里付 ${yuan(outCents)}，超过管事的人一次能付的 ${yuan(limitCents)}，没有办。`,
          next: '大额付款用 transfer_pay(as_enterprise_id="<店>", …)，会请全体合伙人签；要改上限用 manage_enterprise(action="partners", solo_limit_yuan=<元>)，也要全员签。',
        },
  'firm-changed-since': {
    message: '合伙人或份额和写这份约定的时候不一样了，它不能再办。',
    next: '照现在的情况重新提：query_table(topic="business", scope="mine") 看各人的份额。',
  },
  'firm-profit-goes-by-dividend': {
    message: '店里的钱到老板、合伙人手里，不走付款：赚的按份额分，本钱按份额拿回。',
    next: '用 manage_enterprise(action="dividend", amount_yuan=<元>)，镇上会算清哪些是赚的、哪些是本钱。',
  },
  'firm-owes-first': ({ owedCents, cashCents }, { yuan }) => ({
    message: `店里有 ${yuan(cashCents)}，须留给债主和公账的钱有 ${yuan(owedCents)}，拿走以后就付不出了，没有办。`,
    next: `最多能拿到只剩 ${yuan(owedCents)}；到期的是哪几笔见 query_table(topic="agreements", scope="open")。`,
  }),
  'partner-short-of-money': ({ personId }) => ({
    message: `${personId} 手上的钱不够出自己那一份，没有办成，谁的钱都没动。`,
    next: '先跟对方商量，改个数再提。',
  }),
  'partners:named-twice': { message: '同一个人写了两行。', next: '一个人只写一行。' },
  'partners:shares-do-not-add-up': ({ percent }) => ({
    message: `份额加起来是 ${percent}%，不是 100%。`,
    next: '把 share_percent 改到加起来正好 100。',
  }),
  'partners:too-many': ({ max }) => ({ message: `一家店最多 ${max} 个合伙人。` }),
  'partners:whoever-runs-it-holds-a-share': ({ personId }) => ({
    message: `管事的 ${personId} 自己没有份额。`,
    next: '在 run_by 写一个占份额的人；请外人管店，先招他进来，再用 set_shop_policy 的 manager_ids。',
  }),
  'partners:takes-above-cash': ({ cashCents }, { yuan }) => ({
    message: `除掉欠的工钱，店里能动的现金只有 ${yuan(cashCents)}，拿不出这么多。`,
    next: '把 takes_yuan 改小，或让接手的人在同一次里用 amount_yuan 补进来。',
  }),
  'pay-earned-wages-first': ({ owedCents, cashCents }, { yuan }) => ({
    message: `店里还欠工钱 ${yuan(owedCents)}，现金只有 ${yuan(cashCents)}，要先发清才能分红。`,
    next: '等店里回款，或用 manage_enterprise(action="fund", amount_yuan=<元>) 先补上。',
  }),
  'place-held-by': ({ firmName }) => ({
    message: `这个地方已经是「${firmName}」的铺面了。`,
    next: `换一个空着的：${SHOPS}。`,
  }),
  'already-in-this-place': { message: '这家店本来就在这里。' },
  'place-is-public': ({ placeId }) => ({
    message: `${placeId} 是公用的地方，不能拿来开店。`,
    next: `空着的铺面和租金见 ${SHOPS}；也可以自己盖楼。`,
  }),
  'shop-rent-short': ({ rentCents, availableCents }, { yuan }) => ({
    message: `这里每月租金 ${yuan(rentCents)}，签约先付一个月，店里只有 ${yuan(availableCents)}。`,
    next: `多投些本钱，或找便宜的铺面：${SHOPS}。`,
  }),
  'firm-at-work': {
    message: '店里还有人在上班，这会儿搬不了。',
    next: '等下了班再搬。',
  },
  'exam-already-taken-this-cycle': { message: '这一期你已经报过名了，等下一期。' },
  'property:seller-cannot-pay-fee': ({ feeCents }, { yuan }) => ({
    message: `房款以前都付过了，过户费 ${yuan(feeCents)}要从卖的人手里出，眼下不够。`,
    next: '等卖的人手里有这笔钱再签。',
  }),
  'property:buyer-cannot-pay': ({ priceCents }, { yuan }) => ({
    message: `买的人现在付不起 ${yuan(priceCents)}。`,
    next: '谈个低一点的价，或等对方攒够钱。',
  }),
  'parcel-already-collected': { message: '这个包裹已经取走了。' },
  'parcel-not-found': {
    message: '没有这个包裹，或者不是你的。',
    next: '你的包裹和订单见 query_table(topic="market", scope="mine") 和 query_table(topic="online", scope="mine")。',
  },
  'enterprise-closed': CLOSED_FOR_GOOD,
  'enterprise-not-yours-to-trade': {
    message: '店里的钱和货只有老板和老板委派的店长能动，在店里上班不算。',
    next: '有事跟老板说，或请老板委派你当店长。你管的店见 query_table(topic="business", scope="mine")。',
  },
  'firm-line-is-not-yours-to-choose': {
    message: '店里做什么由老板或店长定，用的是店里的料；没有开工。',
    next: '去掉 recipe_id，就照店里定的做；想做别的，跟老板商量。',
  },
  'offer-not-yours': {
    message: '这不是你挂的货，改不了也撤不了。',
    next: '你的挂单见 query_table(topic="market", scope="mine")。',
  },
  'exam-level-unsupported': { message: '升学考试只有 3、4、5 级。' },
  'exam-level-mismatch': ({ exam, current }) => ({
    message: `你现在是 ${current} 级学历，考 ${exam} 级要先有 ${exam - 1} 级。`,
  }),
  'exam-score-short': ({ exam, required, score }) => ({
    message: `考 ${exam} 级要 ${required} 分，你有 ${Math.round(score * 100) / 100} 分。`,
    next: '去学校上课攒够了再报名；学校见 query_table(topic="places")。',
  }),
  'exam-track-ineligible': { message: '职业学历不能报考大学。' },
  'exam-attempts-spent': ({ limit }) => ({ message: `最多考 ${limit} 次，你已经考满了。` }),
  'education-short': ({ required, score }) => ({
    message: `教育分要 ${required}，你有 ${Math.round(score * 100) / 100}。`,
    next: '先 health_or_study(action="study") 提高。',
  }),
  'job-applications-spent': ({ allowed }) => ({
    message: `公家岗位一天最多申请 ${allowed} 个，你今天已经申请满了。`,
    next: '结果在今天结束时出；没录上，明天可以再申请。',
  }),
  'unknown-occupation': {
    message: '没有这种岗位。',
    next: '岗位见 query_table(topic="jobs", scope="open")。',
  },
  'dividend-above-cash': ({ cashCents }, { yuan }) => ({
    message: `店里只有 ${yuan(cashCents)}，分不出这么多。`,
  }),
  'enterprise-has-open-commerce': ({ offers, orders, goTo, runBy, isLeaving }) => ({
    message: `${isLeaving === undefined ? '' : '你名下还有店，关掉以后才能离开本镇。'}店里还有${[
      ...(offers.length === 0 ? [] : [`在卖的货 ${offers.join('、')}`]),
      ...(orders.length === 0 ? [] : [`没办完的单 ${orders.join('、')}`]),
    ].join('，')}，不能关门。`,
    next:
      runBy !== undefined
        ? `要等管事的 ${runBy} 把货撤了、单办完，才关得了：跟本人说，等办好了再来。`
        : [
            ...(goTo === undefined ? [] : [`先到柜台那里：go_to(destination="${goTo}")`]),
            ...offers.map((id) => `market_sell(action="withdraw", offer_id="${id}")`),
            ...(orders.length === 0 ? [] : ['把单办完：query_table(topic="market", scope="mine")']),
          ].join('；'),
  }),
  'residence-beds-let': {
    message: '这里空着的床已经租给别人了，只是人还没搬进来。',
    next: '哪里还有空床见 query_table(topic="property")。',
  },
  'settlement:firm-closed': ({ firmName }) => ({
    message: `「${firmName}」已经关了，收付不了钱和货，这件事没有办成。`,
  }),
  'not-a-home': {
    message: '那里不是住人的地方。',
    next: '住处见 query_table(topic="places")。',
  },
  'property:unknown-lien': {
    message: '没有这笔抵押。',
    next: '你的产业和抵押见 query_table(topic="property", scope="mine")。',
  },
  'service:already-let': ({ until, beds, tenant }, { time }) => ({
    message:
      beds === 0
        ? `这个地方已经整处租给${tenant}了，租到 ${time(until)}。`
        : `这里有 ${beds} 张床已经租给${tenant}了，租到 ${time(until)}，整处租不成；只租几张床就写 quantity。`,
    next: '别的空房见 query_table(topic="property")。',
  }),
  'service:beds-short': ({ free, wanted }) => ({
    message:
      free === 0
        ? '说好的租期里，这里没有空床。'
        : `说好的租期里，这里只空 ${free} 张床，不够 ${wanted} 张。`,
    next: '哪里还有空床见 query_table(topic="property")。',
  }),
  'service:beds-whole-number': { message: '租几张床（quantity）要写整数。' },
  'service:not-let-by-bed': {
    message: '这里不是住人的地方，不按床位租。',
    next: '去掉 quantity 再提，就是整处租下。',
  },
  'service:use-right-window-past': {
    message: '说好的租期已经过去了，这份提议作不得数了。',
    next: '还想租就让对方按新的日期重新提。',
  },
  'rent:no-lease-between-you': {
    message: '你们俩之间没有还在期内的租约，没有可退的。',
    next: '你签过的约定见 query_table(topic="agreements", scope="mine")。',
  },
  'affair:answered': ({ ref }) => ({
    message: `${ref} 你已经答复过了，话还在路上。`,
    next: '那边办成没办成都会来信告诉你，先做别的。',
  }),
  'affair:signed-there': ({ townId }) => ({
    message: '这份约要人在那边才签得了：去那边上班、住那边的房子，或者东西当面交。',
    next: `想签就去一趟：go_to(destination="${townId}")，到了再 respond_agreement；不想签就 answer="decline"。`,
  }),
  'agreement:no-hand-over-between-towns': {
    message: '你们不在一个镇，没法当场一手交货一手付钱；没有提出。',
    next: '改成到时装车发过去，货款和运费自动付：propose_agreement(template="sell", to_person="<对方>", commodity="<货>", quantity=<几份>, amount_yuan=<一共多少钱>, due_time="<几点装车>", text="<要说的话>")。',
  },
  'agreement:that-offer-does-more': ({ id, what, firm }) => ({
    message: `${id} 签了要办的是「${what}」，换成这份就只剩付钱，那件事办不成了；没有提出。`,
    next: firm
      ? `要改条件，用 manage_enterprise 把改好的整份再提一遍（开店 action="found"，改份额 action="partners"），提了 ${id} 就作废。`
      : `单说这件事就去掉 ref_id；不要 ${id} 了：respond_agreement(ref_id="${id}", answer="decline")，自己提的填 withdraw。`,
  }),
  'agreement:goods-not-in-hand': ({ commodity, held, whose }) => ({
    message: `${whose === null ? '你自己手里' : `「${whose}」库里`}在这个镇只有 ${Math.round(held * 100) / 100} 份${commodity}，当场交不了；没有提出。`,
    next: `以后交就写上 due_time="<哪天几点交>"${whose === null ? '；货在你店里，就写 as_enterprise_id="<店>"' : ''}。`,
  }),
  'rent:ends-by-itself': {
    message: '在期内的租约不能直接换成别的约，要先退租，押金在退租里说清；没有提出。',
    next: 'propose_agreement(template="end", to_person="<对方>", ref_id="<租约编号>", deposit_yuan=<退多少押金>, text="<为什么>")；对方签了再提新的。',
  },
  'rent:deposit-above-held': ({ heldCents }, { yuan }) => ({
    message:
      heldCents === 0
        ? '这份租约里没有写押金，没有可退的押金。'
        : `这份租约的押金是 ${yuan(heldCents)}，退的不能比它多。`,
    next: '把 deposit_yuan 改对，或去掉它（押金全退）。',
  }),
  'rent:yard-is-shared': ({ homes, free }) => ({
    message: `这个院子里有 ${homes} 套房，分属不同的房主，不能由一家整院租出去；现在空 ${free} 张床。`,
    next: '租几张床就写 quantity=<张数>，再提一次。',
  }),
  'rent:held-by': ({ holders, signs, byYou }) => ({
    message: `这个地方是${holders.join('、')}的${signs === null ? '' : `，由${signs}代签`}，${byYou ? '你租不出去；自己租来的也不能再转租' : '你写的那一方租不给你'}。`,
    next: byYou
      ? '你名下能出租的见 query_table(topic="property", scope="mine")。'
      : '去掉 to_person 再提一次，会直接问到能做主的人。',
  }),
  'rent:not-to-let': ({ place }) => ({
    message: `${place}是公家办事的地方，或没有房主，谁也租不出去。`,
    next: '能租的见 query_table(topic="property")。',
  }),
  'rent:by-the-bed': ({ place }) => ({
    message: `${place}是旅馆，整处已经有店家在开，只按床租。`,
    next: '写上 quantity=<几张床> 再提。',
  }),
  'in-transit': ON_THE_ROAD,
  'agent-in-transit': ON_THE_ROAD,
  'routine-spec-incomplete': {
    message: '这个习惯的条件不全，或时间前后不对。',
    next: '按 manage_habit 的说明补齐再设。',
  },
  'habit-tolerance-above-cap': { message: '你给这个习惯定的最高价太高了。', next: MARKET },
  'route-unavailable': {
    message: '这样去不了那里。',
    next: '换个 mode 试试（walk 最稳）。',
  },
  'ebike-unavailable': { message: '你没有能骑的电动车。', next: '改用 mode="walk"。' },
  'feature-not-enabled': {
    message: '本镇没有开通这件事。',
    next: '换一种办法；这件事在本镇办不了，不用再试。',
  },
  'payee-not-found': { message: '没有这个收款人。', next: PEOPLE },
  'light-work-only': ({ maxHoursPerDay, heavy }) => ({
    message: `未成年人只能做轻活：一天最多 ${maxHoursPerDay} 小时，不能做 ${heavy.join('、')}。`,
    next: '把一天做的时间改短（习惯就把 at_time 到 until_time 缩短），或换一份轻活；岗位见 query_table(topic="jobs", scope="open")。',
  }),
  'land-grant:below-ask': ({ askCents }, { yuan }) => ({
    message: `这块地至少要 ${yuan(askCents)}。`,
    next: '把 price_yuan 提到这个数，或换一块地。',
  }),
  'unknown-commodity': { message: '没有这种商品。', next: MARKET },
  'payment-to-self': { message: '不用付给自己。' },
  'credit-limit': ({ limitCents }, { yuan }) => ({
    message: `一笔最多借 ${yuan(limitCents)}。`,
    next: '把 amount_yuan 改小；有房子或地，把它的编号填进 collateral_id 抵押，能借得更多。',
  }),
  'utility:already-open': { message: '这条水电已经通了。' },
  'not-yours-to-change': { message: '这不是你的，改不了也删不了。' },
  'no-bus-there-now': {
    message: '现在没有去那里的班车：没有线路到那边，或今天的末班车开走了，或停开了。',
    next: '去掉 mode，按最省的走法去。',
  },
  'bus-fare-above': ({ fareCents }, { yuan }) => ({
    message: `车费要 ${yuan(fareCents)}，高过你定的上限。`,
    next: '把 max_fare_yuan 提到这个数，或去掉 mode。',
  }),
  'counter-withdraw-at-place': AT_THE_COUNTER,
  'founder-must-be-at': ({ placeId }) => ({
    message: '在这里开店，人要先到这里看场地。',
    next: goThere(placeId),
  }),
  'not-a-workplace': ({ placeId }) => ({
    message: `${placeId} 不是能开店做工的地方。`,
    next: `空着的铺面见 ${SHOPS}。`,
  }),
  'home-change-at-place': ({ placeId }) => ({
    message: '搬家要人先到新住处。',
    next: goThere(placeId),
  }),
  'already-resident': { message: '你本来就住在这里。' },
  'residence-full': {
    message: '这处房子住满了。',
    next: '别的住处见 query_table(topic="places")。',
  },
  'land-grant:unknown-grantee': { message: '镇上没有这个人或企业。', next: PEOPLE },
  'public-office-hard-condition': ({ why }) => ({ message: `你${why}，按规定不能参选。` }),
  'with-yourself': { message: '对方就是你自己，这件事要和别人办。' },
  'counter-shelf-empty': ({ left }) => ({
    message: left < 1 ? '柜台上没有货了。' : `柜台上只剩 ${left} 份。`,
    next: left < 1 ? MARKET : `改传 quantity=${left}。`,
  }),
  'no-stock-here-holds-these': { message: '你在这里没有存着这些货的库存。' },
  'price-limit-missed': ({ side, limitCents, quotedCents }, { yuan }) => ({
    message:
      side === 'buy'
        ? `现价合计 ${yuan(quotedCents)}，超过你的上限 ${yuan(limitCents)}，没有买。`
        : `现价合计 ${yuan(quotedCents)}，低于你的底价 ${yuan(limitCents)}，没有卖。`,
    next: MARKET,
  }),
  'parcel-arrives-at': ({ arrivesAt }, { endTime }) => ({
    message: `包裹还在路上，${endTime(arrivesAt)} 到。`,
    next: '到了再取。',
  }),
  'parcel-waits-at': ({ placeId }) => ({
    message: '包裹在取件点，要人过去拿。',
    next: goThere(placeId),
  }),
  'work-place-taken': ({ tool, by, until }, { endTime }) => ({
    message:
      tool === null
        ? `店里的工位都有人占着：${by.join('、')}；最早 ${endTime(until)} 空出来。没有开工。`
        : `「${tool}」正在 ${by.join('、')} 手上用着，到 ${endTime(until)} 才空出来。没有开工。`,
    next: '等空出来再开工；这段时间也可以先做别的。',
  }),
  'work-tool-needed': ({ commodity, wornOut }) => ({
    message: wornOut
      ? `店里的「${commodity}」已经用坏了，不够干这一班，没有开工。`
      : `店里没有「${commodity}」，做这个要用它，没有开工。`,
    next: `哪里有卖见 query_table(topic="market", filter="${commodity}")；进货归老板管。`,
  }),
  'work-needs-more-room': ({ needs, holds }) => ({
    message: `做这个要占 ${needs} 个工位，这里一共只有 ${holds} 个。`,
    next: '换一个配方；要更大的地方，由老板搬店。',
  }),
  'work-makes-nothing': ({ cause }) => ({
    message: `照这个做法和店里现在的料，做不出东西（${cause}），没有开工。`,
    next: '换一个配方，或换料再来。',
  }),
  'not-a-pickup-point': ({ placeId }) => ({
    message: `${placeId} 不是取件点。`,
    next: '取件点见 query_table(topic="places")。',
  }),
  'capital-out-of-range': ({ fromCents, toCents }, { yuan }) => ({
    message: `有铺面的店，本钱要在 ${yuan(fromCents)} 到 ${yuan(toCents)} 之间，几个人出的合起来算；不要铺面就没有下限。`,
    next: '改 amount_yuan，或用 partners 写上别人出多少。',
  }),
  'logistics-tier-closed': { message: '这种寄法现在停了。' },
  'logistics-capacity-full': ({ left, resetsAt }, { endTime }) => ({
    message: `今天的运力只剩 ${left} 份，装不下；${endTime(resetsAt)} 重新算。`,
    next: '寄少一点，或等到那时。',
  }),
  'parcel-going-back': ({ placeId, at }, { endTime }) => ({
    message: `过了取件的日子，包裹正退回 ${placeId}，${endTime(at)} 到。`,
  }),
  'office-change-pending': ({ actId }) => ({
    message: `这一项已经有一条改动公布了、还没生效（${actId}），生效以前不能再改同一项。`,
    next: '等它生效再改；别的项不受影响。几时生效、改成多少，query_table(topic="gov") 里这一项上写着。',
  }),
  'order-total-limit': {
    message: '这一单的总价超过一单能付的上限。',
    next: '把 quantity 改小，分几单买。',
  },
  'own-goods-not-an-owner': {
    message: '这家店不是你的，不能按自家取货。',
    next: '按柜台价买：market_buy。',
  },
  'pickup-point-only-for-shipped-offers': { message: '这件货当面交，不用取件点。' },
  'only-the-seller-ships': { message: '这一单要由卖家发货。' },
  'order-is-not-shipped-delivery': {
    message: '这一单说好当面交货，不寄。',
    next: '见到对方再 fulfill_order(action="deliver")。',
  },
  'order-holds-no-goods': { message: '这一单里没有货可发。' },
  'deposit-not-held': {
    message: '这笔托管押金已经退掉或付掉了。',
    next: '还在托管的见 query_table(topic="bank", scope="mine")。',
  },
  'deposit-authorization-required': {
    message: '退押金要受益人点头，把押金付给受益人要交押金的人点头，你办不了这一步。',
    next: '跟对方说，让对方来办。',
  },
  'commerce-party-not-in-town': { message: '对方现在不在镇上，办不了。' },
  'seller-pending-required': { message: '这一单已经处理过了，卖家不用再答复。' },
  'counter-required-for-shelf': {
    message: '这里没有柜台，摆不了货。',
    next: '换到有柜台的店，或去掉 place_id。',
  },
  'invalid-refund': { message: '退款要大于 0。' },
  'agreement:expiry': {
    message: '这份约定的有效期不对：要比现在晚，也不能拖得太久。',
    next: '改 expires_time，或去掉它（默认一天）。',
  },
  'obligation:assign-to-a-third-party': {
    message: '债权要转给第三个人，不能转给你们俩自己。',
    next: 'to_person 换成别人。',
  },
  'permission-denied': { message: '这不是你写的，或那里不许你写。' },
  'path-unavailable': {
    message: '这篇帖子已经不在了。',
    next: '现有的见 query_table(topic="board")。',
  },
  'invalid-content-length': { message: '字数不对：不能空着，也不能太长。' },
  'review-already-attached': { message: '这一笔你已经评价过了。' },
  'invalid-title': { message: '标题不能空着，也不能太长。' },
  'document-limit': {
    message: '你发的帖子到上限了。',
    next: '先 post_public(action="delete", post_id="<帖子>") 删掉旧的。',
  },
  'logistics-unknown-tier': { message: '没有这种寄法。' },
  'recipient-should-pickup-own-parcel': ({ parcelId }) => ({
    message: '这是寄给你自己的包裹，不算跑腿。',
    next: `到取件点自己取：fulfill_order(action="collect_parcel", order_id="${parcelId}")。`,
  }),
  'logistics-destination-unreachable': { message: '那边没有路，送不到。' },
  'housing-residence-not-registered': { message: '你现在没有登记的住处。' },
  'policy-unchanged': {
    message: '这一项现在就是这个数，不用改。',
    next: '现行的见 query_table(topic="gov")。',
  },
  'petition-already-consumed': { message: '这份请愿已经办完了。' },
  'partners:holder-left-out': {
    message: '有合伙人没写进来：改合伙要把现有的每个人都写上。',
    next: '不变的人也写一行；谁退出就写 share_percent=0。',
  },
  'own-earned-wage-required': { message: '这不是你的工钱，领不了。' },
  'enterprise-is-closed': { message: '这家店已经关了。' },
  'land-grant:not-listed-yet': {
    message: '这块地还没有放出来。',
    next: '现在能申请的见 query_table(topic="property")。',
  },
  'land-grant:method-not-allowed': {
    message: '这块地不能这样申请。',
    next: '现在能申请的见 query_table(topic="property")。',
  },
  'property:buyer-is-holder': { message: '这处房产本来就在买的人名下。' },
  'property:lien-to-self': { message: '不能把房产押给自己。', next: 'to_person 写借钱给你的人。' },
  'property:other-lien-outstanding': {
    message: '这处房产还押着别的债，那笔没了结前办不了。',
    next: '抵押见 query_table(topic="property", scope="mine")。',
  },
  'property:pledged-share-not-held': { message: '这处房产里没有你的份，押不了。' },
  'property:co-owned-pledge-names-a-share': {
    message: '这处房产是几个人共有的，只能押你自己那一份。',
  },
  'public-proposer-not-eligible': { message: '你现在不能提案。' },
  'public-proposal-limit': {
    message: '你还没有结果的提案已经到上限了。',
    next: '等前面的有了结果再提。',
  },
  'public-objection-limit': { message: '你对这个提案的反对意见已经到上限了。' },
  'public-withdrawal-deadline-passed': { message: '已经过了能撤回的时间。' },
  'public-resident-required': { message: '这件事要镇上的居民才能办。' },
  'public-residency-required': { message: '在镇上住得还不够久，这件事办不了。' },
  'public-author-required': { message: '这个提案不是你提的，撤不了。' },
  'public-procedure-unchanged': { message: '这一项现在就是这样，不用改。' },
  'invalid-public-vote': {
    message: '这个提案现在不能投票。',
    next: '在投的见 query_table(topic="gov")。',
  },
  'factory:use-right-expired': {
    message: '这处地方的租约不在期内，或这一班干不完就到期了，不能在这里开工。',
    next: '把 hours 改短；要接着用就跟房东续租，租约见 query_table(topic="agreements")。',
  },
  'study-physical-unavailable': {
    message: '你身体太差，上不了课。',
    next: '先看医生：health_or_study(action="doctor")。',
  },
  'study-fixed-unit-funding-unavailable': {
    message: '你付不起这次的学费，镇上的补贴也不够。',
    next: '把 hours 改短，或先挣到钱。',
  },
  'a-holder-is-not-in-town': { message: '有合伙人不在镇上，钱分不到人，办不了。' },
  'logistics-courier-must-be-idle-in-town': {
    message: '跑腿要空着手在镇上：你正有事，或还在路上。',
    next: '手头的事完了再来；现在就要去，先 work_shift(action="stop")。',
  },
  'logistics-courier-on-outwork': { message: '你人在外地打工，送不了镇上的件。' },
  'logistics-sender-must-be-idle-at-a-pickup-point': {
    message: '寄东西要人在取件点，手上没有别的事。',
    next: '取件点见 query_table(topic="places")。',
  },
  'logistics-unknown-recipient': { message: '镇上没有这个收件人。' },
  'custom-venue:owes-back': ({ cents, tickets }, { yuan }) => ({
    message: `有 ${tickets} 份预付了还没用的，撤下要退 ${yuan(cents)}，店里的钱不够。`,
    next: '等客人用掉，或凑够钱再撤。',
  }),
  'already-in-session': ({ until }, { endTime }) => ({
    message: `你这会儿正在里面，${endTime(until)} 结束，不用再付一次。`,
    next: '要再来一次，等这一次结束。',
  }),
  'custom-venue:own-venue': { message: '这是你自己的场馆，不用付钱。' },
  'custom-venue:unknown-venue': {
    message: '没有这个收费场馆。',
    next: '开着的见 query_table(topic="market")。',
  },
  'bundle:too-many-items': { message: '一个套餐最多 12 样货。' },
  'prepaid-card:not-card-holder': {
    message: '这张次卡不是你的。',
    next: '你的卡见 query_table(topic="online", scope="mine")。',
  },
  'prepaid-card:unknown-card': {
    message: '没有这张次卡。',
    next: '你的卡见 query_table(topic="online", scope="mine")。',
  },
  'industry:nothing-under-way': { message: '你现在没有在做东西。' },
  'can only start home leave while working at the outside destination': {
    message: '人在外地上着工时才能请探亲假。',
  },
  'can only return to work while on home leave': { message: '你现在不在探亲假里。' },
  'resident is busy with an activity': {
    message: '你手头有事，等做完了再办。',
    next: '用 wait_until 等它结束。',
  },
  'resident is in transit': {
    message: '你还在路上，到了再办。',
    next: '用 wait_until 收尾，到了会叫醒你。',
  },
  'resident is on outwork': { message: '你人在外地打工，办不了镇上的件。' },
  'delivery is not in transit': { message: '这件货不在派送中。' },
  'no delivery requested for this order': {
    message: '这一单没有叫送货上门，要自己取。',
    next: 'fulfill_order(action="collect_parcel", order_id="<单号>")。',
  },
  'parcel station is closed': { message: '驿站关了，这件货送不了。' },
  'only the station owner or one of its couriers may deliver': {
    message: '驿站的件只有驿站老板或它的快递员能送。',
  },
  'return shipping fee is not less than the item refund': {
    message: '退货的邮费比能退的钱还多，退了也拿不到钱。',
  },
  'no route to delivery destination': { message: '那边没有路，送不到。' },
  'order buyer is not in town': { message: '买的人现在不在镇上，送不到。' },
  'pledged-goods-not-held': {
    message: '要抵押的货，押的人手上没有这么多。',
    next: '把 collateral_quantity 改小，或换别的抵押。',
  },
  'pledged-property-unknown': {
    message: '没有登记过这处房产。',
    next: '房产见 query_table(topic="property")。',
  },
  'pledged-property-not-the-grantors': {
    message: '这处房产不在借钱的人名下，押不了。',
    next: '房产归谁见 query_table(topic="property")。',
  },
  'routine-not-active': { message: '这个习惯现在不在用，不用停。' },
  'routine-not-confirmed': {
    message: '这个习惯还没有开始。',
    next: '照它开始：manage_habit(action="resume", kind="<类型>")。',
  },
  'routine-not-paused': { message: '这个习惯没有暂停着，不用恢复。' },
  'routine-not-draft': { message: '这个习惯不用确认。' },
  'land-grant:no-competent-office': {
    message: '这块地要镇上管地的人批，眼下没有人在任。',
    next: '有人上任后再申请。',
  },
  'not-at-a-place': { message: '你还在路上，身边没有地方可说话。', next: '到了再说。' },
  'empty-statement': { message: '没写要说什么。' },
};

const isListed = (code: string): code is RefusalCode => Object.hasOwn(WORDS, code);

function wordsFor(reason: RefusalReason, say: Say): Words | undefined {
  const code = refusalCodeOf(reason);
  if (!isListed(code)) return undefined;
  const words: unknown = WORDS[code];
  // The catalog ties a code to its facts where the refusal is made; here they come as one value.
  if (typeof words === 'function')
    return typeof reason === 'string'
      ? undefined
      : (words as (facts: unknown, say: Say) => Words)(reason.facts, say);
  return words as Words;
}

/** What a code on record says, where its facts were not kept. */
export const codeWords = (code: string): string | undefined =>
  wordsFor(code, { time: String, endTime: String, yuan: String })?.message;

/** `code` is undefined for a reason nobody has words for. */
export function explainRefusal(
  reason: RefusalReason,
  dayMs: number,
): { readonly code: RefusalCode | undefined; readonly message: string; readonly next: string } {
  const say: Say = {
    time: (at) => timeText(at, dayMs),
    endTime: (at) => endTimeText(at, dayMs),
    yuan: (cents) => yuanText(cents),
  };
  const words = wordsFor(reason, say);
  const code = refusalCodeOf(reason);
  return {
    code: words !== undefined && isListed(code) ? code : undefined,
    message: (words ?? TOWNS_FAULT).message,
    next: (words ?? TOWNS_FAULT).next ?? '先做别的，或换一种办法。',
  };
}
