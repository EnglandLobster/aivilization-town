/**
 * The generation-2 clauses (`gen2`, owner decision 2026-12-12) as data: the agreement templates a
 * resident can start from, the remedies a resident judge may order, the menu bound, the habit
 * tolerance caps, the human-units port, overhearing and the stakes feed. Every generation-2 definition mounts these (a size
 * band of `county-town-2024-g2` included); a definition that needs other numbers writes its own.
 */
import { G2_GOODS_COVER } from './goodsCover';
import type {
  AgreementSide,
  AgreementTemplate,
  AgreementTemplateLeg,
  AgreementTemplateParameter,
  Gen2Terms,
} from '@aivilization/world';
import { COUNTY_CATALOG_SHELF_LIFE_MS } from './base/shelfLife';

/** Done once, or again every so many days: so many times in all, or until a day. */
const AGAIN = [
  { name: 'everyDays', label: '每几天一次', unit: 'quantity', optional: true },
  { name: 'count', label: '共几次', unit: 'quantity', optional: true },
  { name: 'until', label: '或者到什么时候为止（含当日）', unit: 'time', optional: true },
] as const satisfies readonly AgreementTemplateParameter[];
const REPEAT = { everyDays: '$everyDays', count: '$count', until: '$until' } as const;

/** The daily round of whoever works somewhere, as the habit their body keeps. */
const commute = (worker: AgreementSide): AgreementTemplateLeg => ({
  kind: 'habit',
  from: worker,
  spec: {
    kind: 'commute-work',
    occupationName: '$occupation',
    placeId: '$place',
    leaveAt: '$leaveAt',
    workUntil: '$workUntil',
    returnHome: true,
  },
  summary: '每天 $leaveAt 出门去 $place 做$occupation，干到 $workUntil',
});

export const GEN2_AGREEMENT_TEMPLATES: readonly AgreementTemplate[] = [
  {
    id: 'loan',
    label: '借钱',
    description:
      '你现在借给对方一笔钱，对方到期还你约定的数目；可以押一批货或一处房产，到期不还归你抵债。',
    example: '借给李四 800 元，第 40 天前还 850 元，押大米 50 斤',
    parameters: [
      { name: 'amount', label: '借出金额（元）', unit: 'yuan' },
      { name: 'repay', label: '到期归还（元）', unit: 'yuan' },
      { name: 'due', label: '还款期限', unit: 'time' },
      { name: 'collateral', label: '押的货', unit: 'commodity', optional: true },
      { name: 'collateralQuantity', label: '押的数量', unit: 'quantity', optional: true },
      { name: 'property', label: '抵押的房产', unit: 'property', optional: true },
    ],
    legs: [
      { kind: 'pay', from: 'proposer', amount: '$amount' },
      { kind: 'pay', from: 'counterparty', amount: '$repay', due: '$due' },
      {
        kind: 'pledge',
        from: 'counterparty',
        commodity: '$collateral',
        quantity: '$collateralQuantity',
        if: '$collateral',
      },
      { kind: 'pledge', from: 'counterparty', property: '$property', if: '$property' },
    ],
  },
  {
    id: 'payment',
    label: '到期付款',
    description:
      '你到期付给对方一笔钱，可以只付一次（欠条），也可以每几天付一次；到期自动从你账上付，付不出过了宽限期记违约。',
    example: '从第 3 天起每 30 天付给李四 500 元，共付 6 次',
    parameters: [
      { name: 'amount', label: '每次金额（元）', unit: 'yuan' },
      { name: 'due', label: '付款时间（分几次的，是第一次）', unit: 'time' },
      ...AGAIN,
    ],
    legs: [{ kind: 'pay', from: 'proposer', amount: '$amount', due: '$due', repeat: REPEAT }],
  },
  {
    id: 'sale',
    label: '买卖',
    description: '你现在交给对方一批货，对方当场付钱；说好了付款期限的，是赊账，到期付。',
    example: '卖给王五 大米 10 斤，每斤 3.2 元',
    parameters: [
      { name: 'commodity', label: '货品', unit: 'commodity' },
      { name: 'quantity', label: '数量', unit: 'quantity' },
      { name: 'unitPrice', label: '单价（元）', unit: 'yuan' },
      { name: 'due', label: '付款期限（不当场付的话）', unit: 'time', optional: true },
    ],
    legs: [
      {
        kind: 'deliver',
        from: 'proposer',
        commodity: '$commodity',
        quantity: '$quantity',
        unitPrice: '$unitPrice',
        unless: '$due',
      },
      {
        kind: 'deliver',
        from: 'proposer',
        commodity: '$commodity',
        quantity: '$quantity',
        if: '$due',
      },
      {
        kind: 'pay',
        from: 'counterparty',
        amount: '$unitPrice',
        per: '$quantity',
        due: '$due',
        if: '$due',
      },
    ],
  },
  {
    id: 'supply',
    label: '供货（货到付款）',
    description:
      '一方到约好的时间交一批货，货到对方当场付钱；可以只交一次，也可以每几天一次。各自开店的，货从卖方店里出、进买方店里，钱也走店里的账。货也可以只是交给对方保管、加工，还是原主的，不付货款。',
    example: '每 3 天供面馆 面粉 20 斤，每斤 4 元，第 3 天 08:00 第一次交，共 5 次',
    eitherSide: true,
    betweenFirms: true,
    parameters: [
      { name: 'commodity', label: '货品', unit: 'commodity' },
      { name: 'quantity', label: '每次交多少', unit: 'quantity' },
      { name: 'unitPrice', label: '单价（元）', unit: 'yuan', optional: true },
      { name: 'stays', label: '货还是交货一方的', unit: 'text', optional: true },
      { name: 'due', label: '交货时间（分几次的，是第一次）', unit: 'time' },
      ...AGAIN,
    ],
    legs: [
      {
        kind: 'deliver',
        from: 'provider',
        commodity: '$commodity',
        quantity: '$quantity',
        unitPrice: '$unitPrice',
        stays: '$stays',
        due: '$due',
        repeat: REPEAT,
      },
    ],
  },
  {
    id: 'paid_task',
    label: '雇人干活',
    description:
      '一方到期前替另一方做一件事；雇的人确认做到了，工钱当场付。到期没确认不会自动付，也不作废：可以催，谈不拢由法官定。',
    example: '请赵六 第 12 天 18:00 前在杂货店看店一天，付 150 元',
    eitherSide: true,
    parameters: [
      { name: 'task', label: '要做的事', unit: 'text' },
      { name: 'place', label: '在哪儿做', unit: 'text', optional: true },
      { name: 'amount', label: '每次的工钱（元）', unit: 'yuan' },
      { name: 'due', label: '期限（做几次的，是第一次）', unit: 'time' },
      ...AGAIN,
    ],
    legs: [
      {
        kind: 'deed',
        from: 'provider',
        text: '$task',
        place: '$place',
        price: '$amount',
        due: '$due',
        repeat: REPEAT,
      },
    ],
  },
  {
    id: 'shift',
    label: '排班（按班上工）',
    description:
      '东家请店里的人按班上工：每天到点去干活，干到点回家。对方答应后这就是对方自己的习惯，身体照班去；工钱照原来的发。',
    example: '请李四每天 8:00 到面馆做帮厨，干到 14:00',
    parameters: [
      { name: 'occupation', label: '做什么工', unit: 'text' },
      { name: 'place', label: '在哪儿上工（场所 ID）', unit: 'text' },
      { name: 'leaveAt', label: '几点出门（HH:MM）', unit: 'text' },
      { name: 'workUntil', label: '干到几点（HH:MM）', unit: 'text' },
    ],
    legs: [commute('counterparty')],
  },
  {
    id: 'employ',
    label: '长期雇工（日薪，定期结）',
    description:
      '开店的长期雇人：两边谁先提都行，对方答应了，做工的就进店里的名册，照班上工；工钱按日薪、按上工时长算，店里有钱当天就付；每隔几天的发薪日镇上把还欠的工钱结清，结不清过了宽限期算欠薪违约，可以讨薪、起诉。',
    example:
      '雇李四来老周磨坊做磨坊工，每天 08:00 到 16:00，日薪 160 元，每 30 天结一次，干到第 90 天',
    eitherSide: true,
    parameters: [
      { name: 'occupation', label: '做什么工', unit: 'text' },
      { name: 'place', label: '在哪儿上工（店的场所 ID）', unit: 'text' },
      { name: 'leaveAt', label: '几点出门（HH:MM）', unit: 'text', default: '08:00' },
      { name: 'workUntil', label: '干到几点（HH:MM）', unit: 'text', default: '16:00' },
      { name: 'wage', label: '日薪（元）', unit: 'yuan' },
      { name: 'payEvery', label: '几天结一次（天）', unit: 'quantity', default: 30 },
      { name: 'until', label: '干到什么时候', unit: 'time', default: '365 天后' },
    ],
    legs: [
      {
        kind: 'employ',
        from: 'payer',
        place: '$place',
        occupation: '$occupation',
        wage: '$wage',
        everyDays: '$payEvery',
        until: '$until',
      },
      commute('provider'),
    ],
  },
  {
    id: 'meet',
    label: '约见',
    description: '双方答应在某时某地见面。',
    example: '约李四 第 5 天 19:00 在老街面馆吃饭',
    parameters: [
      { name: 'task', label: '在哪见、做什么', unit: 'text' },
      { name: 'due', label: '时间', unit: 'time' },
    ],
    legs: [
      { kind: 'deed', from: 'proposer', text: '$task', due: '$due' },
      { kind: 'deed', from: 'counterparty', text: '$task', due: '$due' },
    ],
  },
  {
    id: 'promise',
    label: '承诺',
    description: '你答应对方到期做到一件事；做不到会留下违约记录。',
    example: '答应李四 第 8 天前把账本还给他',
    parameters: [
      { name: 'task', label: '答应做的事', unit: 'text' },
      { name: 'due', label: '期限', unit: 'time' },
    ],
    legs: [{ kind: 'deed', from: 'proposer', text: '$task', due: '$due' }],
  },
  {
    id: 'end',
    label: '了结约定',
    description: '双方说好，一份在办的约定到此为止，或里面的某一次免了；签成当场就停。',
    example: '和李四说好 A84 不做了',
    parameters: [],
    legs: [],
  },
];

export const GEN2_CLAUSES: Gen2Terms = {
  version: 'gen2-v1',
  agreements: {
    version: 'agreements-v1',
    maxOpenProposals: 8,
    defaultProposalHours: 24,
    maxProposalHours: 24 * 14,
    defaultGraceHours: 24,
    filingFee: 2000,
    remedies: ['transfer', 'fine', 'judgment-obligation', 'discharge', 'dismiss', 'foreclose'],
    templates: GEN2_AGREEMENT_TEMPLATES,
    // A ruling against the town it cannot pay at once: daily installments of at most half the
    // treasury, so the town keeps paying its posts (repository choice).
    townDebt: { version: 'town-debt-v1', installmentHours: 24, treasuryShareBps: 5_000 },
    // 最高人民法院《关于人民法院网络司法拍卖若干问题的规定》（法释〔2016〕18 号）: the first sale opens
    // at no less than 70% of what the house is worth (第十条), a second may ask up to 20% less (第二十六条).
    // How long each lasts is the town's own clock, on which a loan is in default after four days.
    courtSale: { version: 'court-sale-v1', roundHours: 72, shareBpsByRound: [7_000, 5_600] },
  },
  habits: {
    version: 'habit-v3',
    maxHabits: 12,
    maxPriceRisePercent: 50,
    maxNearbyWalkMinutes: 20,
  },
  units: { version: 'human-units-v1' },
  // perishable-loss-v1: a day's loss is one shelf life's share (the county catalog's shelf lives:
  // vegetables a week, pork three days, tofu two, cooked food and a bowl of noodles one).
  perishables: {
    version: 'perishable-loss-v1',
    dailyLoss: Object.fromEntries(
      Object.entries(COUNTY_CATALOG_SHELF_LIFE_MS).map(([good, ms]) => [
        good,
        Math.min(1, Math.round((86_400_000 / ms) * 10_000) / 10_000),
      ]),
    ),
  },

  goodsCover: G2_GOODS_COVER,

  // work-proficiency-v1 (by ROI, one scale): a newcomer to a trade makes 70% of a practised hand
  // in an hour and, where no wage was agreed, is paid 80% of the going rate; a week of full shifts
  // (80 h) brings 85% / 90%; about two months (300 h) is a practised hand, the rate the recipes
  // and wages are calibrated at. The opening's owners and hands are practised. Repository choices
  // in the range of the learning-curve literature (first-month productivity 60–80%).
  proficiency: {
    version: 'work-proficiency-v1',
    steps: [
      { fromHours: 0, label: '新手', output: 0.7, wage: 0.8 },
      { fromHours: 80, label: '生手', output: 0.85, wage: 0.9 },
      { fromHours: 300, label: '熟手', output: 1, wage: 1 },
    ],
    openingHours: 300,
  },

  // Track ②: up to six bystanders, in arrival order, hear one statement; a wake shows the last
  // eight it overheard; twelve ledger lines and twelve feed items. Repository choices.
  overhearing: { version: 'overhearing-v1', maxOverhearers: 6, maxShown: 8 },
  stakesFeed: { version: 'stakes-feed-v1', maxLines: 12, maxItems: 12 },
  // wake-window-v1: the clock runs at most 30 simulated minutes past the oldest running wake; at
  // one place wakes keep time order; first wakes spread over the opening hour (scheduler bench,
  // SOCIETY_STATUS §29).
  scheduling: {
    wakeWindow: { lookaheadMs: 30 * 60_000, holdAtPlace: true, openingSpreadMs: 60 * 60_000 },
  },
  // childhood-v1 (2026-12-13): a guardian feeds a child without a mind below 60 satiety, up to
  // three portions, buying six at the outside market when home has no food; below 35 the child
  // is visibly hungry. A child with a mind wakes on about 2,400 tokens and four steps. No
  // employment below 16; light work only until 18 (four hours a session, none of the heavy
  // trades). Repository choices after 劳动法 §15 and 《未成年工特殊保护规定》.
  childhood: {
    version: 'childhood-v1',
    // Coarsened per ROI: a child without a mind does not starve, tire or fall ill item by item.
    dependentBodies: 'not-simulated',
    care: {
      version: 'guardian-household-routine-v1',
      feedBelowSatiety: 60,
      maxPortions: 3,
      buyPortions: 6,
      hungryBelowSatiety: 35,
    },
    // ward-support-v1 (抚养费, 2026-12-14): the day's keep of a child, in portions by life stage.
    support: {
      version: 'ward-support-v1',
      portionsByStage: { infant: 1, child: 2, adolescent: 2 },
    },
    lightMind: { dossierTokens: 1_400, wakeTokens: 1_000, maxSteps: 4 },
    work: {
      minAgeDays: 16 * 365,
      lightWorkUntilAgeDays: 18 * 365,
      lightWorkMaxHoursPerDay: 4,
      heavyOccupations: ['屠宰工', '砖瓦工', '水泥工', '司机'],
    },
  },
  // life-course-aging-v2 (2026-12-15): the daily age mortality hazard follows China's current
  // life table (annual probability by age, converted to a day) instead of v1's Gompertz fit.
  aging: { version: 'life-course-aging-v2' },
  // resident-memory-v2 (2026-12-16): scenario dossier, append-only remember/recall, sleep
  // consolidation and forgetting. Old definitions without the clause keep the old notebook path.
  memory: { version: 'resident-memory-v2' },
  // resident-experience-graph (2026-12-19): default on for newly founded gen2 towns (private
  // personal memory graph, four-column brief, high-risk pre-commit fact check).
  // `spontaneousRecall` stays OFF by default.
  experienceGraph: { version: 'resident-experience-graph-v1' },
  // resident-perception-v1 (2026-12-16): a bounded natural perception projection (own body,
  // weather, who and what is here, own messages, own stakes) enters context before inquiry.
  perception: { version: 'resident-perception-v1' },
  // life-scheduler-v1 (2026-12-16): ordinary events merge into regular wake windows, major events
  // may interrupt, ordinary events do not wake a sleeping resident, free wakes state facts only.
  lifeScheduler: { version: 'life-scheduler-v1' },
  // resident-temperament-v1 (2026-12-16): deterministic natural-language founding tendencies
  // beside objective identity; no score, no behavior formula.
  temperament: { version: 'resident-temperament-v1' },
  // resident-intentions-v1 (2026-12-16): four-horizon intentions in the resident memory log,
  // surfaced only by person/place/opportunity/time cues; conflicts and shelving are allowed.
  intentions: { version: 'resident-intentions-v1' },
  // renqing-customs-v1 is off by ROI in generation-2 defaults (snapshot bloat; plain transfers/pay
  // cover ordinary gifts). Towns that explicitly need it may mount `gen2.renqing` themselves.
};

/**
 * The 150 and 300 bands' scheduling: a 60-minute lookahead (SOCIETY_ARCHITECTURE 附录 G §3: L is
 * chosen by the town's size). Live run 4 (150 residents, 48 slots) ran 24 wakes at once under the
 * 30-minute window. Its 1,960 wakes replayed through the real scheduler with their own latencies
 * (`bench-scheduler-trace.mjs`): 30 min, 24.1 at once and 62 min for the day (as the run); 60 min,
 * 27.5 and 54 min, no wake committing more than 60 simulated minutes after it began. The fishbowl
 * (40) keeps 30 minutes: it ran 9.5 at once, far below its slots, so the window did not bind it.
 */
export const GEN2_SCALE_SCHEDULING = {
  wakeWindow: { lookaheadMs: 60 * 60_000, holdAtPlace: true, openingSpreadMs: 60 * 60_000 },
} as const satisfies Gen2Terms['scheduling'];
