/**
 * The W3 golden-town v4 fixture (W3.3): the 24-person county split into three districts.
 *
 * It is a scripted fixture, never a live town and never a claim about scale. The generator is pure
 * and clock-free: the same JSON comes out on every run, and `w3CountyFixture.test.ts` compares it
 * with the committed file in `specs/data/w3-county/`. The W2b v3 fixture is not edited; this
 * document records its digest and adds only the W3 clause markers, the 8/8/8 district assignment
 * and one script beat per key (a success path plus a named refusal).
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { W3_FEATURE_KEYS, type W3FeatureKey } from '../featureRegistry';
import { w2aCountyFixture, type W2aPerson } from './w2aCountyFixture';
import { w2bCountyFixture, type W2bCountyFixture } from './w2bCountyFixture';

export const W3_COUNTY_FIXTURE_VERSION = 'w3-county-fixture-v1' as const;
const DAY_MS = 24 * 60 * 60 * 1_000;

export type W3DistrictId =
  | 'district-old-town-center'
  | 'district-west-residential'
  | 'district-east-industrial-logistics';

export type W3DistrictAssignment = {
  readonly districtId: W3DistrictId;
  readonly name: string;
  readonly function: 'old-town-center' | 'west-residential' | 'east-industrial-logistics';
  readonly memberIds: readonly string[];
};

export type W3ScenarioBeat = {
  readonly beat: string;
  readonly feature: W3FeatureKey;
  readonly at: number;
  readonly summary: string;
  readonly trace: Readonly<Record<string, string | number | boolean>>;
};

export type W3CountyFixture = {
  readonly version: typeof W3_COUNTY_FIXTURE_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly seed: string;
  readonly definitionId: 'county-town-2024-v3';
  readonly base: {
    readonly fixtureVersion: 'w2b-county-fixture-v1';
    readonly digest: string;
    readonly people: number;
    readonly visitors: number;
  };
  readonly people: readonly W2aPerson[];
  readonly districts: readonly W3DistrictAssignment[];
  readonly clauses: readonly { readonly key: W3FeatureKey; readonly present: true }[];
  readonly scenario: readonly W3ScenarioBeat[];
  readonly nameTables: W2bCountyFixture['nameTables'];
};

const DISTRICT_PLAN: readonly Omit<W3DistrictAssignment, 'memberIds'>[] = [
  {
    districtId: 'district-old-town-center',
    name: '老城中心',
    function: 'old-town-center',
  },
  {
    districtId: 'district-west-residential',
    name: '城西居住片区',
    function: 'west-residential',
  },
  {
    districtId: 'district-east-industrial-logistics',
    name: '城东工业物流片区',
    function: 'east-industrial-logistics',
  },
];

/** One beat per key: a success path plus a named refusal the block must reproduce. */
const beats: readonly Omit<W3ScenarioBeat, 'at'>[] = [
  {
    beat: 'cadence-day-and-month',
    feature: 'live-cadences-v1',
    summary: '危险率按日结、统计与熟练度按月发；一次结算与分段补算逐字节相等。',
    trace: { daySettled: true, monthSettled: true, refusal: 'cadence-not-registered' },
  },
  {
    beat: 'custody-closes-bop-gap',
    feature: 'court-custody-v1',
    summary: '托管裁决的押金进入国内托管户，窗口内“持有的钱 = 货币总量”成立。',
    trace: { inMoneySupply: true, windowBalanced: true, refusal: 'custody-not-a-domestic-account' },
  },
  {
    beat: 'insolvency-accept-and-liquidate',
    feature: 'insolvency-procedure-v1',
    summary: '债权人申请、法官受理、原授权暂停、管理人获裁定授予，清算分组表决后按顺位分配。',
    trace: {
      suspended: true,
      adjudicatedGrant: true,
      sumEqualsRealization: true,
      refusal: 'no-default-fact',
    },
  },
  {
    beat: 'claim-assignment-pays-new-holder',
    feature: 'transferable-claims-v1',
    summary: '一笔应收款经同意闸门登记让与，此后只向登记持有人付款。',
    trace: { registered: true, paysRegisteredHolder: true, refusal: 'transfer-restricted' },
  },
  {
    beat: 'non-compete-adjudicated',
    feature: 'restrictive-covenants-v1',
    summary: '竞业条款有范围、期限与按月补偿；违约事实留下，赔付只经托管裁决。',
    trace: {
      scope: 'occupation',
      compensated: true,
      automaticPenalty: false,
      refusal: 'scope-required',
    },
  },
  {
    beat: 'constitution-amendment',
    feature: 'constitution-grammar-v1',
    summary: '一次新设机构加新税基的修宪经公示与超多数生效；一次越上级法被拒并留事实。',
    trace: {
      components: 'institution+tax-base',
      effective: true,
      higherLawRefused: true,
      refusal: 'component-not-in-closed-set',
    },
  },
  {
    beat: 'public-debt-cap-and-recovery',
    feature: 'public-debt-v1',
    summary: '公债发行至上限后再发被拒；一次违约走紧缩、接管、清偿后恢复。',
    trace: {
      withinCap: true,
      tightening: true,
      receivership: true,
      recovered: true,
      refusal: 'above-ceiling',
    },
  },
  {
    beat: 'composite-registration',
    feature: 'composite-invention-v1',
    summary: '两个不同族的已登记中间品组合出新品并登记，T11/T12 先行复核。',
    trace: { parents: 2, families: 2, audit: 'T11/T12', refusal: 'same-family-parents' },
  },
  {
    beat: 'patent-licence-expiry',
    feature: 'patents-v1',
    summary: '专利公开、有期、按已提交产量计提许可费，到期自动转公有。',
    trace: {
      published: true,
      perUnit: true,
      expiredToPublicDomain: true,
      refusal: 'beyond-patent-term',
    },
  },
  {
    beat: 'franchise-sign',
    feature: 'franchise-v1',
    summary: '业态模板许可加名号使用与提成；约定到期后“加盟 X”撤下。',
    trace: { royaltyBps: 500, signWithdrawn: true, refusal: 'sign-after-expiry' },
  },
  {
    beat: 'permit-build-register',
    feature: 'development-permit-v1',
    summary: '一次许可、建造工序账本与完工登记，建材全部进建成存量或坏东西。',
    trace: { permit: 'granted', materialConserved: true, refusal: 'permit-required' },
  },
  {
    beat: 'property-sale-atomic',
    feature: 'property-transfer-v1',
    summary: '使用权与房屋买卖经托管户原子交割，被押产权拒绝转移。',
    trace: { custodySettled: true, lienBlocks: true, refusal: 'lien-blocks-transfer' },
  },
  {
    beat: 'mortgage-installment-and-auction',
    feature: 'mortgage-v1',
    summary: '按揭分期划扣、违约后司法拍卖，余款归业主、不足转普通债权。',
    trace: { installments: true, surplusToOwner: true, refusal: 'margin-call-without-comparable' },
  },
  {
    beat: 'three-district-opening',
    feature: 'functional-districts-v1',
    summary: '三个功能分化街区按 8/8/8 开局，分区序列按月发布并抑制小数目。',
    trace: {
      districts: 3,
      membersPerDistrict: 8,
      suppressionK: 3,
      refusal: 'land-price-score-not-allowed',
    },
  },
  {
    beat: 'cross-district-commute',
    feature: 'cross-district-transit-v1',
    summary: '一次跨区通勤门到门，班距与分段票价被公职改动后生效。',
    trace: { legs: 2, fareChanged: true, refusal: 'line-requires-two-districts' },
  },
  {
    beat: 'diffusion-day-equivalence',
    feature: 'field-diffusion-v1',
    summary: 'DF1 稳定门下扩散整日分段等价，源强不放大。',
    trace: { df1: true, segmentedEqualsWhole: true, refusal: 'df1-ratio-not-below-one' },
  },
  {
    beat: 'private-carriage-consolidated',
    feature: 'private-carriage-v1',
    summary: '同一车拼货，在途货不可重复卖；代码不派车、不撮合。',
    trace: { consolidated: true, inTransitNotResold: true, refusal: 'capacity-exceeded' },
  },
  {
    beat: 'migrant-hired-and-remits',
    feature: 'migrant-labor-v1',
    summary: '在镇非居民应聘受雇、租房并向镇外汇款；不入选民与人口统计。',
    trace: { countsInPopulation: false, remitted: true, refusal: 'non-resident-cannot-vote' },
  },
  {
    beat: 'naturalization-objective',
    feature: 'naturalization-v1',
    summary: '满足公开客观条件者由代码登记落户，边界钱包转为国内账户；不满条件被拒。',
    trace: { registeredByCode: true, walletConverted: true, refusal: 'conditions-not-met' },
  },
  {
    beat: 'subscription-visibility',
    feature: 'subscriptions-v1',
    summary: '订阅约定有效期内对方可读，到期不可读；不汇总、不排序。',
    trace: {
      scope: 'agreed-counterparty',
      readableInWindow: true,
      refusal: 'subscription-expired',
    },
  },
];

/**
 * Assign the 24 people in fixture order to the three districts, eight each. Visitors are people too:
 * a district is a place where they stay, never a social rank.
 */
function assignDistricts(people: readonly W2aPerson[]): readonly W3DistrictAssignment[] {
  const per = Math.floor(people.length / DISTRICT_PLAN.length);
  return DISTRICT_PLAN.map((plan, index) => {
    const start = index * per;
    const end = index === DISTRICT_PLAN.length - 1 ? people.length : start + per;
    return { ...plan, memberIds: people.slice(start, end).map((person) => person.id) };
  });
}

/** Deterministic W3 golden-town v4. The v3 people are copied as data; no clock, no randomness. */
export function w3CountyFixture(): W3CountyFixture {
  const base = w2bCountyFixture();
  const people = w2aCountyFixture().people;
  return {
    version: W3_COUNTY_FIXTURE_VERSION,
    evidence: 'scripted-fixture',
    seed: 'county-2024-v3-seed-1',
    definitionId: 'county-town-2024-v3',
    base: {
      fixtureVersion: base.version,
      digest: canonicalJsonDigest(base),
      people: base.base.people,
      visitors: base.base.visitors,
    },
    people,
    districts: assignDistricts(people),
    clauses: W3_FEATURE_KEYS.map((key) => ({ key, present: true })),
    scenario: beats.map((beat, index) => ({ ...beat, at: (index + 1) * DAY_MS })),
    nameTables: base.nameTables,
  };
}

/** The W3 name tables the content-name scan must cover. */
export const W3_DEFINITION_NAME_TABLES = w3CountyFixture().nameTables;
