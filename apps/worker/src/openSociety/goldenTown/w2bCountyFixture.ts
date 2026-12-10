/**
 * The W2b golden-town v3 fixture (W2b.3): a deterministic 24-person mini county built on v2.
 *
 * It is a scripted fixture, never a live town and never a claim about scale. The generator is pure
 * and clock-free: the same JSON comes out on every run, and `w2bCountyFixture.test.ts` compares it
 * with the committed file in `specs/data/w2b-county/`. The v2 fixture is not edited; this document
 * records its digest and adds only W2b clauses and the script beats later tracks run end to end.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { W2B_FEATURE_KEYS, type W2bFeatureKey } from '../featureRegistry';
import { w2aCountyFixture, type W2aPerson } from './w2aCountyFixture';

export const W2B_COUNTY_FIXTURE_VERSION = 'w2b-county-fixture-v1' as const;
const DAY_MS = 24 * 60 * 60 * 1_000;

export type W2bScenarioBeat = {
  readonly beat: string;
  readonly feature: W2bFeatureKey;
  readonly at: number;
  readonly summary: string;
  readonly trace: Readonly<Record<string, string | number | boolean>>;
};

export type W2bCountyFixture = {
  readonly version: typeof W2B_COUNTY_FIXTURE_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly seed: string;
  readonly definitionId: 'county-town-2024-v2b';
  readonly base: {
    readonly fixtureVersion: 'w2a-county-fixture-v1';
    readonly digest: string;
    readonly people: number;
    readonly visitors: number;
  };
  readonly people: readonly W2aPerson[];
  readonly clauses: readonly { readonly key: W2bFeatureKey; readonly present: true }[];
  readonly scenario: readonly W2bScenarioBeat[];
  readonly nameTables: {
    readonly goods: readonly string[];
    readonly occupations: readonly string[];
    readonly places: readonly string[];
  };
};

const beats: readonly Omit<W2bScenarioBeat, 'at'>[] = [
  {
    beat: 'direct-insurance-claim',
    feature: 'outside-insurance-v1',
    summary: '一栋建筑按最差状态投保火灾，损失事实附理赔经 BoP v3 赔付。',
    trace: { policyKind: 'direct', claimVia: 'bop-v3' },
  },
  {
    beat: 'stop-loss-layer-claim',
    feature: 'outside-insurance-v1',
    summary: '共同账户互助会申报敞口清单，损失越过起赔点后按超赔层理赔。',
    trace: { layerKind: 'stop-loss', attachment: 500, limit: 5_000 },
  },
  {
    beat: 'work-injury',
    feature: 'loss-facts-v1',
    summary: '一段超过定义加班时长的工段发生工伤，伤情进身体台账。',
    trace: { cause: 'work-injury', severity: 'moderate' },
  },
  {
    beat: 'hazard-rates-and-draw',
    feature: 'hazard-physics-v1',
    summary: '一栋建筑按建成状态与防护投入算出有界火灾率，并按日序确定性抽签。',
    trace: { rateBounded: true, drawIndependentOfOrder: true },
  },
  {
    beat: 'monthly-statistics-publication',
    feature: 'public-statistics-v1',
    summary: '月度发布五部门两套账、一格抑制并追加抑制次小格，物价指数一并发布。',
    trace: { suppressedCells: 2, statementErrors: 0 },
  },
  {
    beat: 'monthly-society-report',
    feature: 'society-report-v1',
    summary: '读侧按 observation-facts-v4 生成七节月报，特性关闭的节如实写明。',
    trace: { sections: 7, entersResidentContext: false },
  },
  {
    beat: 'attestation-positive',
    feature: 'attestations-v1',
    summary: '一次附带事实的正面证明。',
    trace: { polarity: 'positive', factRefs: 1 },
  },
  {
    beat: 'attestation-negative-rejected',
    feature: 'attestations-v1',
    summary: '一次没有事实或裁决编号的负面证明被拒。',
    trace: { polarity: 'negative', factRefs: 0, outcome: 'rejected' },
  },
  {
    beat: 'attestation-revoked-and-replied',
    feature: 'attestations-v1',
    summary: '签发人撤销一次证明并留痕，主体对另一份证明回复。',
    trace: { revoked: true, replied: true },
  },
  {
    beat: 'member-scope-notice',
    feature: 'scoped-visibility-v1',
    summary: '一份只对某主体成员可见的告示；离开成员后不再可读。',
    trace: { scope: 'member-scope' },
  },
  {
    beat: 'adjudication-enforced',
    feature: 'escrow-adjudicator-v1',
    summary: '私人裁决在上限内分配托管并执行，分配和等于托管额。',
    trace: { withinCap: true, appealWindowOpen: false },
  },
  {
    beat: 'adjudication-court-takeover',
    feature: 'escrow-adjudicator-v1',
    summary: '上诉窗内公共法院受理并冻结托管，判决覆盖私人裁决。',
    trace: { status: 'superseded', frozen: true },
  },
  {
    beat: 'condition-cites-statistics-and-attestation',
    feature: 'condition-sources-v2',
    summary: '一个条件同时引用已发布统计的一格与一份未撤销证明。',
    trace: { sources: 2, hasScore: false },
  },
  {
    beat: 'research-trial-and-registration',
    feature: 'invention-registry-v1',
    summary: '一次同族配方变体试验完成并登记，谱系引用父工件。',
    trace: { kind: 'recipe-variant', secrecy: 'public' },
  },
  {
    beat: 'duplicate-registration-rejected',
    feature: 'invention-registry-v1',
    summary: '同一内容哈希再次登记被拒，后到者得到既有引用。',
    trace: { duplicate: true, outcome: 'rejected' },
  },
  {
    beat: 'registration-audit-rejected',
    feature: 'research-trials-v1',
    summary: '一次试验设定未通过 T1/T2 复核，登记被拒且不收费。',
    trace: { auditRule: 'T1', outcome: 'rejected', feeCharged: false },
  },
  {
    beat: 'knowledge-transfer-replay',
    feature: 'knowledge-transfer-v1',
    summary: '一次传授写下副本的技法偏差，回放读回同一副本不重抽。',
    trace: { channel: 'teaching', replayIdentical: true },
  },
  {
    beat: 'mastery-month-end',
    feature: 'craft-mastery-v1',
    summary: '无练习的月末结算把熟练度降到档底；晋档时熟练度沿用并夹到新档底。',
    trace: { floorKept: true, tierNeverFalls: true },
  },
  {
    beat: 'commons-collapse-and-metered-quota',
    feature: 'regenerating-stock-v1',
    summary: '鱼塘在开放进入下跌破临界存量而崩溃；计量许可下超额被测量并对控制者可见。',
    trace: { openAccessCollapsed: true, overQuotaMeasured: true },
  },
  {
    beat: 'metered-deposit-adjudicated',
    feature: 'metered-access-v1',
    summary: '一份准入保证金的裁决方在本人同意上限内裁量，不自动处罚。',
    trace: { depositAdjudicated: true, automaticPenalty: false },
  },
  {
    beat: 'contact-required-and-fallbacks',
    feature: 'contact-book-v1',
    summary: '无联系方式的私信被拒；柜台、回复权、当面与公开路径不受影响。',
    trace: { directRejected: true, counterReached: true, replyRight: true },
  },
  {
    beat: 'introduction-accepted',
    feature: 'introductions-v1',
    summary: '持有双方联系方式的人引荐，双方都接受后才互相入册。',
    trace: { bothAccepted: true },
  },
  {
    beat: 'notice-with-contact',
    feature: 'place-notices-v1',
    summary: '在场者发布一份带联系方式的告示，读后取得回复权。',
    trace: { contactAttached: true },
  },
  {
    beat: 'encounter-recall',
    feature: 'encounter-recall-v1',
    summary: '同处留下的本人相遇片段只含次数与上次日期，不给分数。',
    trace: { fields: 2, score: false },
  },
];

/**
 * Deterministic W2b golden-town v3. The v2 people are copied as data; the only additions are the
 * nineteen clause markers and the scripted beats. No clock, no randomness and no I/O.
 */
export function w2bCountyFixture(): W2bCountyFixture {
  const base = w2aCountyFixture();
  return {
    version: W2B_COUNTY_FIXTURE_VERSION,
    evidence: 'scripted-fixture',
    seed: 'county-2024-v2b-seed-1',
    definitionId: 'county-town-2024-v2b',
    base: {
      fixtureVersion: base.version,
      digest: canonicalJsonDigest(base),
      people: base.people.length,
      visitors: base.visitors.length,
    },
    people: base.people,
    clauses: W2B_FEATURE_KEYS.map((key) => ({ key, present: true })),
    scenario: beats.map((beat, index) => ({ ...beat, at: (index + 1) * DAY_MS })),
    nameTables: base.nameTables,
  };
}

/** The W2b name tables the content-name scan must cover. */
export const W2B_DEFINITION_NAME_TABLES = w2bCountyFixture().nameTables;
