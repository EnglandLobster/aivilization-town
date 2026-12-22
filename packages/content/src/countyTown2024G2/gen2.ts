/**
 * The generation-2 clauses (`gen2`, owner decision 2026-12-12) as data: the agreement templates a
 * resident can start from, the remedies a resident judge may order, the menu bound, the habit
 * tolerance caps, the human-units port, overhearing and the stakes feed. Every generation-2 definition mounts these (a size
 * band of `county-town-2024-g2` included); a definition that needs other numbers writes its own.
 */
import type { AgreementTemplate, Gen2Terms } from '@aivilization/world';
import { COUNTY_CATALOG_SHELF_LIFE_MS } from './base/shelfLife';

/** Starting forms; a resident may also write the legs out without one. */
export const GEN2_AGREEMENT_TEMPLATES: readonly AgreementTemplate[] = [
  {
    id: 'loan',
    label: '借钱',
    description: '你现在借给对方一笔钱，对方到期还你约定的数目。',
    example: '借给李四 500 元，第 33 天 18:00 前还 520 元',
    parameters: [
      { name: 'amount', label: '借出金额（元）', unit: 'yuan' },
      { name: 'repay', label: '到期归还（元）', unit: 'yuan' },
      { name: 'due', label: '还款期限', unit: 'time' },
    ],
    legs: [
      { kind: 'pay', from: 'proposer', amount: '$amount' },
      { kind: 'pay', from: 'counterparty', amount: '$repay', due: '$due' },
    ],
  },
  {
    id: 'secured-loan',
    label: '押货借钱',
    description:
      '你现在借给对方一笔钱，对方到期还你约定的数目，并拿一批货作押；到期不还，你可以把押的货收走抵债。',
    example: '借给李四 800 元，第 40 天前还 850 元，押大米 50 斤',
    parameters: [
      { name: 'amount', label: '借出金额（元）', unit: 'yuan' },
      { name: 'repay', label: '到期归还（元）', unit: 'yuan' },
      { name: 'due', label: '还款期限', unit: 'time' },
      { name: 'collateral', label: '押的货', unit: 'commodity' },
      { name: 'collateralQuantity', label: '押的数量', unit: 'quantity' },
    ],
    legs: [
      { kind: 'pay', from: 'proposer', amount: '$amount' },
      { kind: 'pay', from: 'counterparty', amount: '$repay', due: '$due' },
      {
        kind: 'pledge',
        from: 'counterparty',
        commodity: '$collateral',
        quantity: '$collateralQuantity',
      },
    ],
  },
  {
    id: 'mortgage',
    label: '房产抵押借钱',
    description:
      '你现在借给对方一笔钱，对方到期还你约定的数目，并以一处房产作抵押（登记在产权上）；到期不还，房产归你抵债。',
    example: '借给李四 30000 元，第 200 天前还 33000 元，抵押他的门面房',
    parameters: [
      { name: 'amount', label: '借出金额（元）', unit: 'yuan' },
      { name: 'repay', label: '到期归还（元）', unit: 'yuan' },
      { name: 'due', label: '还款期限', unit: 'time' },
      { name: 'property', label: '抵押的房产', unit: 'property' },
    ],
    legs: [
      { kind: 'pay', from: 'proposer', amount: '$amount' },
      { kind: 'pay', from: 'counterparty', amount: '$repay', due: '$due' },
      { kind: 'pledge', from: 'counterparty', property: '$property' },
    ],
  },
  {
    id: 'sale',
    label: '买卖（钱货两清）',
    description: '你交给对方一批货，对方当场付钱。',
    example: '卖给王五 大米 10 斤，每斤 3.2 元',
    parameters: [
      { name: 'commodity', label: '货品', unit: 'commodity' },
      { name: 'quantity', label: '数量', unit: 'quantity' },
      { name: 'unitPrice', label: '单价（元）', unit: 'yuan' },
    ],
    legs: [
      {
        kind: 'deliver',
        from: 'proposer',
        commodity: '$commodity',
        quantity: '$quantity',
        unitPrice: '$unitPrice',
      },
    ],
  },
  {
    id: 'credit-sale',
    label: '赊账',
    description: '你现在交货，对方到期付钱。',
    example: '赊给王五 面粉 5 斤，每斤 4 元，第 30 天前付',
    parameters: [
      { name: 'commodity', label: '货品', unit: 'commodity' },
      { name: 'quantity', label: '数量', unit: 'quantity' },
      { name: 'unitPrice', label: '单价（元）', unit: 'yuan' },
      { name: 'due', label: '付款期限', unit: 'time' },
    ],
    legs: [
      { kind: 'deliver', from: 'proposer', commodity: '$commodity', quantity: '$quantity' },
      {
        kind: 'pay',
        from: 'counterparty',
        amount: '$unitPrice',
        per: '$quantity',
        due: '$due',
      },
    ],
  },
  {
    id: 'supply',
    label: '供货（货到付款）',
    description:
      '一方到约好的时间交一批货，货到对方当场付钱；可以只交一次，也可以每几天一次、共几次。各自开店的，货从卖方店里出、进买方店里，钱也走店里的账。',
    example: '每 3 天供面馆 面粉 20 斤，每斤 4 元，第 3 天 08:00 第一次交，共 5 次',
    eitherSide: true,
    betweenFirms: true,
    parameters: [
      { name: 'commodity', label: '货品', unit: 'commodity' },
      { name: 'quantity', label: '每次交多少', unit: 'quantity' },
      { name: 'unitPrice', label: '单价（元）', unit: 'yuan' },
      { name: 'start', label: '第一次交货时间', unit: 'time' },
      { name: 'everyDays', label: '每几天交一次', unit: 'quantity', optional: true },
      { name: 'count', label: '共交几次', unit: 'quantity', optional: true },
    ],
    legs: [
      {
        kind: 'deliver',
        from: 'provider',
        commodity: '$commodity',
        quantity: '$quantity',
        unitPrice: '$unitPrice',
        due: '$start',
        repeat: { everyDays: '$everyDays', count: '$count' },
      },
    ],
  },
  {
    id: 'hire',
    label: '雇人干活',
    description:
      '一方到期前替另一方做一件事；雇的人确认做到了，工钱当场付。到期没确认不会自动付，也不作废：可以催，谈不拢由法官定。',
    example: '请赵六 第 12 天 18:00 前在杂货店看店一天，付 150 元',
    eitherSide: true,
    parameters: [
      { name: 'task', label: '要做的事', unit: 'text' },
      { name: 'place', label: '在哪儿做', unit: 'text', optional: true },
      { name: 'price', label: '每次的工钱（元）', unit: 'yuan' },
      { name: 'due', label: '期限（做几次的，是第一次）', unit: 'time' },
      { name: 'everyDays', label: '每几天做一次', unit: 'quantity', optional: true },
      { name: 'count', label: '共做几次', unit: 'quantity', optional: true },
    ],
    legs: [
      {
        kind: 'deed',
        from: 'provider',
        text: '$task',
        place: '$place',
        price: '$price',
        due: '$due',
        repeat: { everyDays: '$everyDays', count: '$count' },
      },
    ],
  },
  {
    id: 'shift',
    label: '排班（按班上工）',
    description:
      '你（东家或经理）请对方按班上工：每天到点去干活，干到点回家。对方答应后这就是对方自己的习惯，身体照班去；工钱照雇佣关系发。',
    example: '请李四每天 8:00 到面馆做帮厨，干到 14:00',
    parameters: [
      { name: 'occupation', label: '做什么工', unit: 'text' },
      { name: 'place', label: '在哪儿上工（场所 ID）', unit: 'text' },
      { name: 'leaveAt', label: '几点出门（HH:MM）', unit: 'text' },
      { name: 'workUntil', label: '干到几点（HH:MM）', unit: 'text' },
    ],
    legs: [
      {
        kind: 'habit',
        from: 'counterparty',
        spec: {
          kind: 'commute-work',
          occupationName: '$occupation',
          placeId: '$place',
          leaveAt: '$leaveAt',
          workUntil: '$workUntil',
          returnHome: true,
        },
        summary: '每天 $leaveAt 出门去 $place 做$occupation，干到 $workUntil',
      },
    ],
  },
  {
    id: 'employ',
    label: '长期雇工（日薪，定期结）',
    description:
      '你（开店的）长期雇对方来你店里干活：对方答应就进你店里的名册，照班上工；工钱按日薪、按上工时长算，店里有钱当天就付；每隔几天的发薪日镇上把还欠的工钱结清，结不清过了宽限期算欠薪违约，对方可以讨薪、起诉。',
    example:
      '雇李四来老周磨坊做磨坊工，每天 08:00 到 16:00，日薪 160 元，每 30 天结一次，干到第 90 天',
    parameters: [
      { name: 'occupation', label: '做什么工', unit: 'text' },
      { name: 'place', label: '在哪儿上工（你店的场所 ID）', unit: 'text' },
      { name: 'leaveAt', label: '几点出门（HH:MM）', unit: 'text' },
      { name: 'workUntil', label: '干到几点（HH:MM）', unit: 'text' },
      { name: 'wage', label: '日薪（元）', unit: 'yuan' },
      { name: 'payEvery', label: '几天结一次（天）', unit: 'quantity' },
      { name: 'until', label: '雇到什么时候', unit: 'time' },
    ],
    legs: [
      {
        kind: 'employ',
        from: 'proposer',
        place: '$place',
        occupation: '$occupation',
        wage: '$wage',
        everyDays: '$payEvery',
        until: '$until',
      },
      {
        kind: 'habit',
        from: 'counterparty',
        spec: {
          kind: 'commute-work',
          occupationName: '$occupation',
          placeId: '$place',
          leaveAt: '$leaveAt',
          workUntil: '$workUntil',
          returnHome: true,
        },
        summary: '每天 $leaveAt 出门去 $place 做$occupation，干到 $workUntil',
      },
    ],
  },
  {
    id: 'apply-job',
    label: '应聘（请店主雇我）',
    description:
      '你请开店的对方长期雇你：对方答应你才进店里名册，照班上工；工钱按日薪、按上工时长算，店里有钱当天就付，每隔几天的发薪日镇上把还欠的工钱结清。答不答应由店主定。',
    example:
      '请王五雇我在老周磨坊做磨坊工，每天 08:00 到 16:00，日薪 160 元，每 30 天结一次，干到第 90 天',
    parameters: [
      { name: 'occupation', label: '做什么工', unit: 'text' },
      { name: 'place', label: '对方的店（场所 ID）', unit: 'text' },
      { name: 'leaveAt', label: '几点出门（HH:MM）', unit: 'text' },
      { name: 'workUntil', label: '干到几点（HH:MM）', unit: 'text' },
      { name: 'wage', label: '日薪（元）', unit: 'yuan' },
      { name: 'payEvery', label: '几天结一次（天）', unit: 'quantity' },
      { name: 'until', label: '干到什么时候', unit: 'time' },
    ],
    legs: [
      {
        kind: 'employ',
        from: 'counterparty',
        place: '$place',
        occupation: '$occupation',
        wage: '$wage',
        everyDays: '$payEvery',
        until: '$until',
      },
      {
        kind: 'habit',
        from: 'proposer',
        spec: {
          kind: 'commute-work',
          occupationName: '$occupation',
          placeId: '$place',
          leaveAt: '$leaveAt',
          workUntil: '$workUntil',
          returnHome: true,
        },
        summary: '每天 $leaveAt 出门去 $place 做$occupation，干到 $workUntil',
      },
    ],
  },
  // The old `rent` template is gone from generation 2: renting a room is a `service-orders-v1`
  // use-right order (S5/S6), not an agreements-v1 template. Opening tenancies and generation-1
  // towns keep their historical records/replay paths untouched.
  {
    id: 'pay-every',
    label: '定期付款（每 N 天付一次，到某日为止）',
    description:
      '你从某天开始，每过 N 天付给对方一笔钱，到约定的日期为止；付款日到期自动从你账上付，付不出在宽限期后记违约，可被宽限、豁免或起诉。',
    example: '从第 3 天起每 7 天付给李四 150 元，到第 60 天为止',
    parameters: [
      { name: 'amount', label: '每次金额（元）', unit: 'yuan' },
      { name: 'everyDays', label: '每几天付一次', unit: 'quantity' },
      { name: 'start', label: '第一次付款时间', unit: 'time' },
      { name: 'until', label: '付到什么时候（含当日）', unit: 'time' },
    ],
    legs: [
      {
        kind: 'pay-every',
        from: 'proposer',
        amount: '$amount',
        everyDays: '$everyDays',
        start: '$start',
        until: '$until',
      },
    ],
  },
  {
    id: 'pay-every-times',
    label: '定期付款（每 N 天付一次，共付几次）',
    description:
      '你从某天开始，每过 N 天付给对方一笔钱，共付约定的次数；付款日到期自动从你账上付，付不出在宽限期后记违约，可被宽限、豁免或起诉。',
    example: '从第 3 天起每 30 天付给李四 500 元，共付 6 次',
    parameters: [
      { name: 'amount', label: '每次金额（元）', unit: 'yuan' },
      { name: 'everyDays', label: '每几天付一次', unit: 'quantity' },
      { name: 'start', label: '第一次付款时间', unit: 'time' },
      { name: 'count', label: '共付几次', unit: 'quantity' },
    ],
    legs: [
      {
        kind: 'pay-every',
        from: 'proposer',
        amount: '$amount',
        everyDays: '$everyDays',
        start: '$start',
        count: '$count',
      },
    ],
  },
  {
    id: 'meet',
    label: '约见',
    description: '双方答应在某时某地见面。',
    example: '约李四 第 5 天 19:00 在老街面馆吃饭',
    parameters: [
      { name: 'plan', label: '在哪见、做什么', unit: 'text' },
      { name: 'at', label: '时间', unit: 'time' },
    ],
    legs: [
      { kind: 'deed', from: 'proposer', text: '$plan', due: '$at' },
      { kind: 'deed', from: 'counterparty', text: '$plan', due: '$at' },
    ],
  },
  {
    id: 'promise',
    label: '承诺',
    description: '你答应对方到期做到一件事；做不到会留下违约记录。',
    example: '答应李四 第 8 天前把账本还给他',
    parameters: [
      { name: 'what', label: '答应做的事', unit: 'text' },
      { name: 'due', label: '期限', unit: 'time' },
    ],
    legs: [{ kind: 'deed', from: 'proposer', text: '$what', due: '$due' }],
  },
  {
    id: 'iou',
    label: '欠条',
    description: '你承认欠对方一笔钱，到期归还。',
    example: '欠张三 300 元，第 20 天前还清',
    parameters: [
      { name: 'amount', label: '金额（元）', unit: 'yuan' },
      { name: 'due', label: '期限', unit: 'time' },
    ],
    legs: [{ kind: 'pay', from: 'proposer', amount: '$amount', due: '$due' }],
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
    remedies: ['transfer', 'fine', 'judgment-obligation', 'discharge', 'dismiss', 'share-transfer'],
    templates: GEN2_AGREEMENT_TEMPLATES,
    // A ruling against the town it cannot pay at once: daily installments of at most half the
    // treasury, so the town keeps paying its posts (repository choice).
    townDebt: { version: 'town-debt-v1', installmentHours: 24, treasuryShareBps: 5_000 },
  },
  recurringPayments: { version: 'recurring-payments-v1' },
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
