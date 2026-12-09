/**
 * The W2a golden-town v2 fixture (W2a.3): a deterministic, ~24-person mini county.
 *
 * It is a scripted fixture, never a live town and never a claim about scale. The generator is pure
 * and clock-free: the same JSON comes out on every run, and `w2aCountyFixture.test.ts` compares it
 * with the committed file in `specs/data/w2a-county/`.
 *
 * It covers what later tracks and the observer side share: a three-generation household (with an
 * unborn child, a child near the brain threshold and a retired elder), a partnership noodle shop
 * with a manager and two employees, a tea house, an inn, a tailor and a repair shop, two
 * non-residents, one metered and one flat-rate utility connection, waste collection, opening
 * relations, and the RFC §7 script beats as facts.
 */

export const W2A_COUNTY_FIXTURE_VERSION = 'w2a-county-fixture-v1' as const;
const DAY_MS = 24 * 60 * 60 * 1_000;

export type W2aLifeStage = 'unborn' | 'infant' | 'child' | 'adolescent' | 'adult' | 'elder';

export type W2aPerson = {
  readonly id: string;
  readonly displayName: string;
  readonly householdId: string;
  readonly ageDays: number;
  readonly lifeStage: W2aLifeStage;
  readonly brain: 'none' | 'light' | 'full';
  readonly retired: boolean;
  readonly role: string;
  readonly employerId?: string;
  readonly placeId: string;
  readonly visitor?: boolean;
};

export type W2aRelation = {
  readonly fromId: string;
  readonly toId: string;
  readonly kind: 'family' | 'colleague' | 'neighbour' | 'counterparty';
};

export type W2aScenarioBeat = {
  readonly beat: string;
  readonly at: number;
  readonly summary: string;
  readonly factKind: string;
  readonly trace: Readonly<Record<string, string | number | boolean>>;
};

export type W2aCountyFixture = {
  readonly version: typeof W2A_COUNTY_FIXTURE_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly seed: string;
  readonly definitionId: 'county-town-2024-v2';
  readonly people: readonly W2aPerson[];
  readonly households: readonly {
    readonly householdId: string;
    readonly memberIds: readonly string[];
    readonly note: string;
  }[];
  readonly enterprises: readonly {
    readonly enterpriseId: string;
    readonly form: 'partnership' | 'sole';
    readonly managerId?: string;
    readonly memberIds: readonly string[];
    readonly employeeIds: readonly string[];
    readonly placeId: string;
  }[];
  readonly visitors: readonly { readonly visitorId: string; readonly walletId: string }[];
  readonly utilities: readonly {
    readonly connectionId: string;
    readonly accountId: string;
    readonly carrier: string;
    readonly mode: 'metered' | 'flat-rate';
    readonly monthlyPrice?: number;
    readonly meterId?: string;
  }[];
  readonly waste: { readonly routeId: string; readonly stops: readonly string[] };
  readonly relations: readonly W2aRelation[];
  readonly scenario: readonly W2aScenarioBeat[];
  readonly nameTables: {
    readonly goods: readonly string[];
    readonly occupations: readonly string[];
    readonly places: readonly string[];
  };
};

const people: readonly W2aPerson[] = [
  // 陈家：三代同堂，含在孕、临门槛儿童与退休老人。
  {
    id: 'r-chen-gusheng',
    displayName: '陈谷生',
    householdId: 'hh-chen',
    ageDays: 72 * 365,
    lifeStage: 'elder',
    brain: 'full',
    retired: true,
    role: '退休农户',
    placeId: 'home-chen',
  },
  {
    id: 'r-chen-men',
    displayName: '陈门氏',
    householdId: 'hh-chen',
    ageDays: 69 * 365,
    lifeStage: 'elder',
    brain: 'full',
    retired: true,
    role: '退休家务',
    placeId: 'home-chen',
  },
  {
    id: 'r-chen-dashan',
    displayName: '陈大山',
    householdId: 'hh-chen',
    ageDays: 45 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '农户',
    placeId: 'field-north',
  },
  {
    id: 'r-lin-xiu',
    displayName: '林秀',
    householdId: 'hh-chen',
    ageDays: 43 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '教师',
    placeId: 'school',
    employerId: 'e-school',
  },
  {
    id: 'r-chen-xiaohe',
    displayName: '陈小禾',
    householdId: 'hh-chen',
    ageDays: 14 * 365,
    lifeStage: 'adolescent',
    brain: 'full',
    retired: false,
    role: '学生',
    placeId: 'school',
  },
  {
    id: 'r-chen-xiaoman',
    displayName: '陈小满',
    householdId: 'hh-chen',
    ageDays: 8 * 365 - 20,
    lifeStage: 'child',
    brain: 'none',
    retired: false,
    role: '被监护人',
    placeId: 'home-chen',
  },
  {
    id: 'r-chen-ya',
    displayName: '陈芽',
    householdId: 'hh-chen',
    ageDays: 0,
    lifeStage: 'unborn',
    brain: 'none',
    retired: false,
    role: '在孕',
    placeId: 'home-chen',
  },
  // 周家与合伙面馆：经理、雇员与学徒。
  {
    id: 'r-zhou-mianxiang',
    displayName: '周面香',
    householdId: 'hh-zhou',
    ageDays: 50 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '面馆经理',
    placeId: 'noodle-shop',
    employerId: 'e-noodle',
  },
  {
    id: 'r-wu-tang',
    displayName: '吴汤',
    householdId: 'hh-zhou',
    ageDays: 46 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '厨师',
    placeId: 'noodle-shop',
    employerId: 'e-noodle',
  },
  {
    id: 'r-zhou-xiaoman',
    displayName: '周小满',
    householdId: 'hh-zhou',
    ageDays: 17 * 365,
    lifeStage: 'adolescent',
    brain: 'full',
    retired: false,
    role: '学徒',
    placeId: 'noodle-shop',
    employerId: 'e-noodle',
  },
  // 李家：泥瓦匠与窑工，带一个幼童。
  {
    id: 'r-li-qi',
    displayName: '李砌',
    householdId: 'hh-li',
    ageDays: 38 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '泥瓦匠',
    placeId: 'kiln',
  },
  {
    id: 'r-wang-yao',
    displayName: '王窑',
    householdId: 'hh-li',
    ageDays: 36 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '窑工',
    placeId: 'kiln',
    employerId: 'e-kiln',
  },
  {
    id: 'r-li-guo',
    displayName: '李果',
    householdId: 'hh-li',
    ageDays: 5 * 365,
    lifeStage: 'child',
    brain: 'none',
    retired: false,
    role: '被监护人',
    placeId: 'home-li',
  },
  // 赵家：公职与搬运。
  {
    id: 'r-zhao-gongzhi',
    displayName: '赵公职',
    householdId: 'hh-zhao',
    ageDays: 41 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '公职',
    placeId: 'town-hall',
  },
  {
    id: 'r-sun-jiaoli',
    displayName: '孙脚力',
    householdId: 'hh-zhao',
    ageDays: 39 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '搬运',
    placeId: 'market',
  },
  {
    id: 'r-zhao-miao',
    displayName: '赵苗',
    householdId: 'hh-zhao',
    ageDays: 10 * 365,
    lifeStage: 'child',
    brain: 'none',
    retired: false,
    role: '被监护人',
    placeId: 'school',
  },
  // 郑家：小卖部与茶馆。
  {
    id: 'r-zheng-xiaopu',
    displayName: '郑小铺',
    householdId: 'hh-zheng',
    ageDays: 44 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '小卖部老板',
    placeId: 'grocery',
    employerId: 'e-grocery',
  },
  {
    id: 'r-qian-zhanggui',
    displayName: '钱掌柜',
    householdId: 'hh-zheng',
    ageDays: 52 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '茶馆老板',
    placeId: 'tea-house',
    employerId: 'e-tea',
  },
  // 孙家：旅馆与成衣铺。
  {
    id: 'r-sun-lv',
    displayName: '孙旅',
    householdId: 'hh-sun',
    ageDays: 48 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '旅馆老板',
    placeId: 'inn',
    employerId: 'e-inn',
  },
  {
    id: 'r-sun-chengyi',
    displayName: '孙成衣',
    householdId: 'hh-sun',
    ageDays: 35 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '成衣匠',
    placeId: 'tailor-shop',
    employerId: 'e-tailor',
  },
  // 王家：修理铺。
  {
    id: 'r-wang-xiu',
    displayName: '王修',
    householdId: 'hh-wang',
    ageDays: 40 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '修理匠',
    placeId: 'repair-shop',
    employerId: 'e-repair',
  },
  {
    id: 'r-wang-qi',
    displayName: '王妻',
    householdId: 'hh-wang',
    ageDays: 38 * 365,
    lifeStage: 'adult',
    brain: 'full',
    retired: false,
    role: '家务',
    placeId: 'home-wang',
  },
  // 在镇非居民两名：过客，边界钱包。
  {
    id: 'v-traveler-a',
    displayName: '过客甲',
    householdId: 'outside',
    ageDays: 30 * 365,
    lifeStage: 'adult',
    brain: 'light',
    retired: false,
    role: '过客',
    placeId: 'inn',
    visitor: true,
  },
  {
    id: 'v-traveler-b',
    displayName: '过客乙',
    householdId: 'outside',
    ageDays: 27 * 365,
    lifeStage: 'adult',
    brain: 'light',
    retired: false,
    role: '过客',
    placeId: 'tea-house',
    visitor: true,
  },
];

const households: W2aCountyFixture['households'] = [
  {
    householdId: 'hh-chen',
    memberIds: [
      'r-chen-gusheng',
      'r-chen-men',
      'r-chen-dashan',
      'r-lin-xiu',
      'r-chen-xiaohe',
      'r-chen-xiaoman',
      'r-chen-ya',
    ],
    note: '三代同堂，含在孕、临门槛儿童与两名退休老人',
  },
  {
    householdId: 'hh-zhou',
    memberIds: ['r-zhou-mianxiang', 'r-wu-tang', 'r-zhou-xiaoman'],
    note: '合伙面馆一家，带一名学徒',
  },
  {
    householdId: 'hh-li',
    memberIds: ['r-li-qi', 'r-wang-yao', 'r-li-guo'],
    note: '工匠家庭，带一名幼童',
  },
  {
    householdId: 'hh-zhao',
    memberIds: ['r-zhao-gongzhi', 'r-sun-jiaoli', 'r-zhao-miao'],
    note: '公职与搬运家庭',
  },
  {
    householdId: 'hh-zheng',
    memberIds: ['r-zheng-xiaopu', 'r-qian-zhanggui'],
    note: '小卖部与茶馆',
  },
  { householdId: 'hh-sun', memberIds: ['r-sun-lv', 'r-sun-chengyi'], note: '旅馆与成衣铺' },
  { householdId: 'hh-wang', memberIds: ['r-wang-xiu', 'r-wang-qi'], note: '修理铺' },
];

const enterprises: W2aCountyFixture['enterprises'] = [
  {
    enterpriseId: 'e-noodle',
    form: 'partnership',
    managerId: 'r-zhou-mianxiang',
    memberIds: ['r-zhou-mianxiang', 'r-wu-tang'],
    employeeIds: ['r-wu-tang', 'r-zhou-xiaoman'],
    placeId: 'noodle-shop',
  },
  {
    enterpriseId: 'e-tea',
    form: 'sole',
    managerId: 'r-qian-zhanggui',
    memberIds: ['r-qian-zhanggui'],
    employeeIds: [],
    placeId: 'tea-house',
  },
  {
    enterpriseId: 'e-inn',
    form: 'sole',
    managerId: 'r-sun-lv',
    memberIds: ['r-sun-lv'],
    employeeIds: [],
    placeId: 'inn',
  },
  {
    enterpriseId: 'e-tailor',
    form: 'sole',
    managerId: 'r-sun-chengyi',
    memberIds: ['r-sun-chengyi'],
    employeeIds: [],
    placeId: 'tailor-shop',
  },
  {
    enterpriseId: 'e-repair',
    form: 'sole',
    managerId: 'r-wang-xiu',
    memberIds: ['r-wang-xiu'],
    employeeIds: [],
    placeId: 'repair-shop',
  },
  {
    enterpriseId: 'e-grocery',
    form: 'sole',
    managerId: 'r-zheng-xiaopu',
    memberIds: ['r-zheng-xiaopu'],
    employeeIds: [],
    placeId: 'grocery',
  },
  {
    enterpriseId: 'e-kiln',
    form: 'sole',
    managerId: 'r-wang-yao',
    memberIds: ['r-wang-yao'],
    employeeIds: [],
    placeId: 'kiln',
  },
  {
    enterpriseId: 'e-school',
    form: 'sole',
    managerId: 'r-lin-xiu',
    memberIds: ['r-lin-xiu'],
    employeeIds: [],
    placeId: 'school',
  },
];

const relations: readonly W2aRelation[] = [
  { fromId: 'r-chen-xiaoman', toId: 'r-chen-dashan', kind: 'family' },
  { fromId: 'r-chen-xiaoman', toId: 'r-lin-xiu', kind: 'family' },
  { fromId: 'r-chen-ya', toId: 'r-chen-dashan', kind: 'family' },
  { fromId: 'r-zhou-xiaoman', toId: 'r-zhou-mianxiang', kind: 'family' },
  { fromId: 'r-wu-tang', toId: 'r-zhou-mianxiang', kind: 'colleague' },
  { fromId: 'r-zhou-xiaoman', toId: 'r-wu-tang', kind: 'colleague' },
  { fromId: 'r-chen-dashan', toId: 'r-zheng-xiaopu', kind: 'counterparty' },
  { fromId: 'r-qian-zhanggui', toId: 'r-sun-lv', kind: 'neighbour' },
  { fromId: 'r-v-traveler-a', toId: 'r-sun-lv', kind: 'counterparty' },
];

const scenario: readonly W2aScenarioBeat[] = [
  {
    beat: 'directive-within-scope',
    at: 9 * 3_600_000,
    summary: '经理按签约范围排好面馆当天班次，编译为员工惯性',
    factKind: 'DirectiveIssued',
    trace: { managerId: 'r-zhou-mianxiang', workerId: 'r-wu-tang', withinScope: true },
  },
  {
    beat: 'directive-outside-scope',
    at: 10 * 3_600_000,
    summary: '一条超出工时上限的排班不执行，交回员工本人',
    factKind: 'DirectiveReturned',
    trace: { workerId: 'r-zhou-xiaoman', withinScope: false, reason: 'overtime-above-scope' },
  },
  {
    beat: 'birth',
    at: 2 * DAY_MS,
    summary: '登记伴侣双方同意后出生，新居民经登记进入',
    factKind: 'ResidentBorn',
    trace: { residentId: 'r-chen-ya', partnerCount: 2 },
  },
  {
    beat: 'brain-threshold',
    at: 3 * DAY_MS,
    summary: '临门槛儿童达到定义年龄，确定获得轻量大脑',
    factKind: 'ResidentReachedBrainThreshold',
    trace: { residentId: 'r-chen-xiaoman', profile: 'light' },
  },
  {
    beat: 'pension-posting',
    at: 4 * DAY_MS,
    summary: '退休老人按定义养老金日程收到第一笔给付',
    factKind: 'DefinitionTransferPosted',
    trace: { residentId: 'r-chen-gusheng', schedule: 'pension-v2' },
  },
  {
    beat: 'renovation',
    at: 5 * DAY_MS,
    summary: '面馆按工序翻修，存量条件恢复',
    factKind: 'BuiltStockRenovated',
    trace: { buildingId: 'b-noodle', condition: 0.98 },
  },
  {
    beat: 'inspection-reveal',
    at: 6 * DAY_MS,
    summary: '顾客现场验货揭晓隐藏质量档，并留下附事实评价',
    factKind: 'AttributeRevealed',
    trace: { commodity: 'noodles', timing: 'on-inspection', reviewed: true },
  },
  {
    beat: 'use-reveal',
    at: 6 * DAY_MS + 3_600_000,
    summary: '另一名顾客在使用时揭晓口感，未检验',
    factKind: 'AttributeRevealed',
    trace: { commodity: 'noodles', timing: 'on-use' },
  },
  {
    beat: 'rationing',
    at: 7 * DAY_MS,
    summary: '电网高峰按已公示规则配给，依赖工序真实变慢',
    factKind: 'NetworkRationed',
    trace: { connectionId: 'conn-chen-water-meter', ruleId: 'ration-electricity-peak' },
  },
  {
    beat: 'subsidy',
    at: 8 * DAY_MS,
    summary: '分类税 v2 的负税从点名预算科目付出，余额不足即不付',
    factKind: 'SectorSubsidyPaid',
    trace: { industryTag: 'retail', amount: 120, budgetAccountId: 'budget-affairs' },
  },
  {
    beat: 'guarantee-recourse',
    at: 9 * DAY_MS,
    summary: '担保违约后按约从保证人已有余额划转，货币总量不变',
    factKind: 'GuaranteeRecourseTaken',
    trace: { guaranteeId: 'g-noodle-flour', amount: 300 },
  },
  {
    beat: 'low-cash-reminder',
    at: 10 * DAY_MS,
    summary: '低现金只给老板本人一条提醒事实，无公开、无后果',
    factKind: 'LowCashReminded',
    trace: { enterpriseId: 'e-repair', threshold: 500, consequences: 'none' },
  },
  {
    beat: 'sleep-batched',
    at: 11 * DAY_MS + 2 * 3_600_000,
    summary: '睡眠中非例外私信合批，醒后一次送达',
    factKind: 'InterruptBatchDelivered',
    trace: { residentId: 'r-chen-dashan', messageCount: 3 },
  },
  {
    beat: 'sleep-exception-wake',
    at: 12 * DAY_MS + 2 * 3_600_000,
    summary: '被监护人出事属紧急类别，越过名单叫醒监护人',
    factKind: 'InterruptExceptionWoken',
    trace: { residentId: 'r-chen-dashan', category: 'ward-in-danger' },
  },
];

/** The committed fixture. Pure and deterministic: no clock, no randomness, no I/O. */
export function w2aCountyFixture(): W2aCountyFixture {
  return {
    version: W2A_COUNTY_FIXTURE_VERSION,
    evidence: 'scripted-fixture',
    seed: 'county-2024-v2-seed-1',
    definitionId: 'county-town-2024-v2',
    people,
    households,
    enterprises,
    visitors: [
      { visitorId: 'v-traveler-a', walletId: 'wallet-visitor-a' },
      { visitorId: 'v-traveler-b', walletId: 'wallet-visitor-b' },
    ],
    utilities: [
      {
        connectionId: 'conn-chen-water-meter',
        accountId: 'household-chen',
        carrier: 'water',
        mode: 'metered',
        meterId: 'meter-chen-water',
      },
      {
        connectionId: 'conn-zhou-electric-flat',
        accountId: 'e-noodle',
        carrier: 'electricity',
        mode: 'flat-rate',
        monthlyPrice: 80,
      },
    ],
    waste: {
      routeId: 'route-daily',
      stops: ['market', 'noodle-shop', 'tea-house', 'inn', 'tailor-shop', 'repair-shop'],
    },
    relations,
    scenario,
    nameTables: {
      goods: ['noodles', 'flour', 'grain', 'bricks', 'water', 'electricity'],
      occupations: [
        '农户',
        '面馆经理',
        '厨师',
        '学徒',
        '泥瓦匠',
        '窑工',
        '公职',
        '搬运',
        '教师',
        '小卖部老板',
        '茶馆老板',
        '旅馆老板',
        '成衣匠',
        '修理匠',
        '过客',
      ],
      places: [
        'home-chen',
        'noodle-shop',
        'tea-house',
        'inn',
        'tailor-shop',
        'repair-shop',
        'grocery',
        'field-north',
        'kiln',
        'school',
        'town-hall',
        'home-li',
        'home-zhao',
        'home-wang',
      ],
    },
  };
}

/** The W2 name tables the content-name scan must cover. */
export const W2A_DEFINITION_NAME_TABLES = w2aCountyFixture().nameTables;
