import { refusal, RefusedError } from '@aivilization/sim-core';
import {
  initialOccupationNames,
  occupationRequirements,
  resolveOccupation,
  type OccupationCatalog,
} from './occupation-catalog';
import {
  calculateEffectiveKnowledgeThreshold,
  evaluateOccupationRequirements,
  type EducationScores,
  type OccupationApplicationDecision,
  type OccupationApplicationAgentState,
} from './occupation';
import type { GoodsCatalog } from '@aivilization/economy';
import type { RecruitmentCyclePolicy } from './recruitment';

export const PUBLIC_EMPLOYMENT_POLICY = {
  version: 'resident-public-employment-rules-v1',
  maxRevisions: 10000,
  maxQuota: 100,
  maxCapacity: 10000,
  maxHousingBands: 32,
} as const;
/**
 * The town definition's founding terms of public employment: whether each settlement (district or
 * area) opens the recruitment cycle's places per occupation, or the town opens them once.
 */
/** A public post: an occupation the town employs, and the places it is worked at. */
export type PublicPostTerms = {
  readonly occupation: string;
  readonly placeIds: readonly string[];
  /**
   * How many people the town employs in it (its establishment, 编制): recruitment admits only into
   * a vacant seat. Absent: as many as the recruitment cycle admits, every cycle.
   */
  readonly seats?: number;
  /** The account of the town its wages come out of; absent: the treasury. */
  readonly paidFrom?: string;
};
export type PublicEmploymentFoundingTerms = {
  readonly recruitmentCapacity: 'per-settlement' | 'town-wide';
  /**
   * The town's public posts: only these occupations are paid from public money, each only at its
   * places, and a firm's owner is not on the public payroll. Absent (every town before it): every
   * occupation is a public one, worked at any workplace.
   */
  readonly posts?: readonly PublicPostTerms[];
};
export function assertPublicEmploymentFoundingTerms(t: PublicEmploymentFoundingTerms): void {
  const ids = (v: unknown) =>
    Array.isArray(v) &&
    v.length > 0 &&
    new Set(v).size === v.length &&
    v.every((id) => typeof id === 'string' && id.trim() !== '');
  if (
    !t ||
    typeof t !== 'object' ||
    Object.keys(t).some((key) => key !== 'recruitmentCapacity' && key !== 'posts') ||
    (t.recruitmentCapacity !== 'per-settlement' && t.recruitmentCapacity !== 'town-wide') ||
    (t.posts !== undefined && !validPosts(t.posts, ids))
  )
    throw Error('invalid-public-employment-founding-terms');
}
function validPosts(posts: unknown, ids: (v: unknown) => boolean): boolean {
  if (!Array.isArray(posts) || posts.length === 0) return false;
  const entries = posts as readonly unknown[];
  return (
    entries.every(
      (post) =>
        post !== null &&
        typeof post === 'object' &&
        [
          'occupation,placeIds',
          'occupation,placeIds,seats',
          'occupation,paidFrom,placeIds,seats',
        ].includes(Object.keys(post).sort().join(',')) &&
        ids((post as PublicPostTerms).placeIds) &&
        ((post as PublicPostTerms).seats === undefined ||
          (Number.isSafeInteger((post as PublicPostTerms).seats) &&
            (post as PublicPostTerms).seats! >= 1)),
    ) && ids(entries.map((post) => (post as PublicPostTerms).occupation))
  );
}
/** The recruitment cycle public employment is founded on, for a town of `settlements`. */
export function foundingRecruitmentCycle<T extends RecruitmentCyclePolicy>(
  cycle: T,
  founding: PublicEmploymentFoundingTerms,
  settlements: number,
): T {
  assertPublicEmploymentFoundingTerms(founding);
  if (!Number.isSafeInteger(settlements) || settlements < 1)
    throw Error('invalid-public-employment-settlements');
  if (founding.recruitmentCapacity === 'town-wide') return cycle;
  return {
    ...cycle,
    defaultOccupationCapacity: cycle.defaultOccupationCapacity * settlements,
    occupationCapacityOverrides: Object.fromEntries(
      Object.entries(cycle.occupationCapacityOverrides).map(([name, n]) => [name, n * settlements]),
    ),
  };
}
export type EmploymentRankingField = 'knowledge' | 'housing' | 'submitted';
export type PublicOccupationRule = {
  readonly occupationName: string;
  readonly minimumResidentialTier: number;
  readonly educationFloor: number;
  readonly eligibilityShare: number;
  readonly prerequisiteCommodity: string | null;
};
export type PublicEmploymentTerms = {
  readonly occupations: readonly PublicOccupationRule[];
  readonly quotaByResidentialTier: readonly number[];
  readonly ranking: readonly EmploymentRankingField[];
  readonly defaultOccupationCapacity: number;
  readonly occupationCapacityOverrides: Readonly<Record<string, number>>;
};
export type PublicEmploymentRevision = {
  readonly revision: number;
  readonly recordedAt: number;
  readonly effectiveCycle: number;
  readonly terms: PublicEmploymentTerms;
  readonly source:
    | { readonly kind: 'inherited-scenario'; readonly version: string }
    | {
        readonly kind: 'public-decision';
        readonly proposalId: string;
        readonly actorId: string;
        readonly procedureRevision: number;
      };
};
export type PublicEmploymentState = {
  readonly policyVersion: typeof PUBLIC_EMPLOYMENT_POLICY.version;
  readonly cycleDurationMs: number;
  readonly revisions: readonly PublicEmploymentRevision[];
};
export type PublicEmploymentChanged = {
  readonly type: 'PublicEmploymentPolicyScheduled';
  readonly policyVersion: typeof PUBLIC_EMPLOYMENT_POLICY.version;
  readonly previousRevision: number;
  readonly policy: PublicEmploymentRevision;
};
/** The town's catalogs a decision about public terms is checked against. */
export type PublicTermsCatalogs = {
  readonly occupations: OccupationCatalog;
  readonly goods: GoodsCatalog;
};
const array = (v: unknown): boolean => Array.isArray(v);
const integer = (v: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(v) && v >= min && v <= max;
const exact = (v: object, keys: readonly string[]) =>
  !!v &&
  !array(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
/**
 * Shape and ranges of terms and the references within them, without the town's catalogs. Event
 * appliers use this alone, so a recorded revision replays whatever the catalogs say today.
 */
export function assertPublicEmploymentTerms(t: PublicEmploymentTerms) {
  if (
    !exact(t, [
      'occupations',
      'quotaByResidentialTier',
      'ranking',
      'defaultOccupationCapacity',
      'occupationCapacityOverrides',
    ]) ||
    !array(t.occupations) ||
    new Set(t.occupations.map((o) => o?.occupationName)).size !== t.occupations.length
  )
    throw Error('invalid-public-employment-terms');
  for (const o of t.occupations)
    if (
      !exact(o, [
        'occupationName',
        'minimumResidentialTier',
        'educationFloor',
        'eligibilityShare',
        'prerequisiteCommodity',
      ]) ||
      !text(o.occupationName) ||
      !integer(o.minimumResidentialTier, 1, 32) ||
      !Number.isFinite(o.educationFloor) ||
      o.educationFloor < 0 ||
      o.educationFloor > 1_000_000 ||
      !Number.isFinite(o.eligibilityShare) ||
      o.eligibilityShare <= 0 ||
      o.eligibilityShare > 1 ||
      (o.prerequisiteCommodity !== null && !text(o.prerequisiteCommodity))
    )
      throw Error('invalid-public-occupation-rule');
  if (
    !array(t.quotaByResidentialTier) ||
    !t.quotaByResidentialTier.length ||
    t.quotaByResidentialTier.length > PUBLIC_EMPLOYMENT_POLICY.maxHousingBands ||
    t.quotaByResidentialTier.some((n) => !integer(n, 0, PUBLIC_EMPLOYMENT_POLICY.maxQuota))
  )
    throw Error('invalid-public-employment-quota');
  if (
    !array(t.ranking) ||
    t.ranking.length > 3 ||
    new Set(t.ranking).size !== t.ranking.length ||
    t.ranking.some((f) => !['knowledge', 'housing', 'submitted'].includes(f))
  )
    throw Error('invalid-public-employment-ranking');
  const names = new Set(t.occupations.map((o) => o.occupationName));
  if (
    !integer(t.defaultOccupationCapacity, 0, PUBLIC_EMPLOYMENT_POLICY.maxCapacity) ||
    !t.occupationCapacityOverrides ||
    typeof t.occupationCapacityOverrides !== 'object' ||
    array(t.occupationCapacityOverrides) ||
    Object.entries(t.occupationCapacityOverrides).some(
      ([name, n]) => !names.has(name) || !integer(n, 0, PUBLIC_EMPLOYMENT_POLICY.maxCapacity),
    )
  )
    throw Error('invalid-public-employment-capacity');
}
/** Decision time: well-formed terms that list exactly the town's occupations and name its goods. */
export function assertPublicEmploymentTermsForTown(
  t: PublicEmploymentTerms,
  catalogs: PublicTermsCatalogs,
) {
  assertPublicEmploymentTerms(t);
  const names = new Set(initialOccupationNames(catalogs.occupations)),
    goods = new Set(catalogs.goods.goods.map((g) => g.name));
  if (t.occupations.length !== names.size) throw Error('invalid-public-employment-terms');
  for (const o of t.occupations)
    if (
      !names.has(o.occupationName) ||
      (o.prerequisiteCommodity !== null && !goods.has(o.prerequisiteCommodity))
    )
      throw Error('invalid-public-occupation-rule');
}
/** Copies the effective old requirements exactly; activation is not already a reform or a resident vote. */
export function inheritedPublicEmploymentTerms(
  quota: readonly number[],
  cycle: RecruitmentCyclePolicy,
  catalogs: PublicTermsCatalogs,
): PublicEmploymentTerms {
  const t: PublicEmploymentTerms = {
    occupations: catalogs.occupations.occupations.map((o) => {
      const required = occupationRequirements(o, catalogs.occupations);
      return {
        occupationName: o.name,
        minimumResidentialTier: required.minimumResidentialTier,
        educationFloor: required.educationFloor,
        eligibilityShare: o.eligibilityShare,
        prerequisiteCommodity: required.prerequisiteCommodity,
      };
    }),
    quotaByResidentialTier: [...quota],
    ranking: ['knowledge', 'housing', 'submitted'],
    defaultOccupationCapacity: cycle.defaultOccupationCapacity,
    occupationCapacityOverrides: { ...cycle.occupationCapacityOverrides },
  };
  assertPublicEmploymentTermsForTown(t, catalogs);
  return t;
}
export function initialPublicEmployment(input: {
  at: number;
  cycleDurationMs: number;
  terms: PublicEmploymentTerms;
  sourceVersion: string;
}): PublicEmploymentState {
  if (!integer(input.at, 0) || !integer(input.cycleDurationMs, 1) || !input.sourceVersion.trim())
    throw Error('invalid-public-employment-source');
  assertPublicEmploymentTerms(input.terms);
  return {
    policyVersion: PUBLIC_EMPLOYMENT_POLICY.version,
    cycleDurationMs: input.cycleDurationMs,
    revisions: [
      {
        revision: 1,
        recordedAt: input.at,
        effectiveCycle: Math.floor(input.at / input.cycleDurationMs),
        terms: structuredClone(input.terms),
        source: { kind: 'inherited-scenario', version: input.sourceVersion },
      },
    ],
  };
}
/**
 * Structural and state-internal only (event appliers and replay call it): every revision is well
 * formed and lists the same occupations as the founding revision. Catalog membership was checked
 * when each revision was decided.
 */
export function assertPublicEmploymentState(s: PublicEmploymentState) {
  if (
    s.policyVersion !== PUBLIC_EMPLOYMENT_POLICY.version ||
    !integer(s.cycleDurationMs, 1) ||
    !array(s.revisions) ||
    !s.revisions.length ||
    s.revisions.length > PUBLIC_EMPLOYMENT_POLICY.maxRevisions
  )
    throw Error('invalid-public-employment-state');
  let founding: ReadonlySet<string> | undefined;
  for (const [i, p] of s.revisions.entries()) {
    assertPublicEmploymentTerms(p.terms);
    founding ??= new Set(p.terms.occupations.map((o) => o.occupationName));
    if (
      p.terms.occupations.length !== founding.size ||
      p.terms.occupations.some((o) => !founding!.has(o.occupationName))
    )
      throw Error('invalid-public-employment-terms');
    if (
      p.revision !== i + 1 ||
      !integer(p.recordedAt, 0) ||
      !integer(p.effectiveCycle, 0) ||
      p.effectiveCycle !== Math.floor(p.recordedAt / s.cycleDurationMs) + (i === 0 ? 0 : 1) ||
      (i > 0 &&
        (p.recordedAt < s.revisions[i - 1]!.recordedAt ||
          p.effectiveCycle < s.revisions[i - 1]!.effectiveCycle))
    )
      throw Error('invalid-public-employment-revision');
    if (
      i === 0
        ? p.source.kind !== 'inherited-scenario' || !p.source.version.trim()
        : p.source.kind !== 'public-decision' ||
          !p.source.proposalId.trim() ||
          !p.source.actorId.trim() ||
          !integer(p.source.procedureRevision, 1)
    )
      throw Error('invalid-public-employment-authority-source');
  }
}
export function publicEmploymentAtCycle(
  s: PublicEmploymentState,
  cycle: number,
): PublicEmploymentRevision | undefined {
  if (!integer(cycle, 0)) throw Error('invalid-public-employment-cycle');
  for (let i = s.revisions.length - 1; i >= 0; i--)
    if (s.revisions[i]!.effectiveCycle <= cycle) return s.revisions[i];
  return undefined;
}
export function schedulePublicEmployment(input: {
  state: PublicEmploymentState;
  at: number;
  expectedRevision: number;
  terms: PublicEmploymentTerms;
  source: Extract<PublicEmploymentRevision['source'], { kind: 'public-decision' }>;
  catalogs: PublicTermsCatalogs;
}): PublicEmploymentChanged {
  assertPublicEmploymentState(input.state);
  assertPublicEmploymentTermsForTown(input.terms, input.catalogs);
  const previous = input.state.revisions[input.state.revisions.length - 1]!;
  if (input.expectedRevision !== previous.revision)
    throw Error('public-employment-revision-conflict');
  const event: PublicEmploymentChanged = {
    type: 'PublicEmploymentPolicyScheduled',
    policyVersion: PUBLIC_EMPLOYMENT_POLICY.version,
    previousRevision: previous.revision,
    policy: {
      revision: previous.revision + 1,
      recordedAt: input.at,
      effectiveCycle: Math.floor(input.at / input.state.cycleDurationMs) + 1,
      terms: structuredClone(input.terms),
      source: input.source,
    },
  };
  applyPublicEmploymentEvent(input.state, event);
  return event;
}
export function applyPublicEmploymentEvent(
  s: PublicEmploymentState,
  e: PublicEmploymentChanged,
): PublicEmploymentState {
  if (
    e.type !== 'PublicEmploymentPolicyScheduled' ||
    e.policyVersion !== s.policyVersion ||
    e.previousRevision !== s.revisions[s.revisions.length - 1]!.revision ||
    e.policy.revision !== e.previousRevision + 1
  )
    throw Error('public-employment-event-source-mismatch');
  const next = { ...s, revisions: [...s.revisions, structuredClone(e.policy)] };
  assertPublicEmploymentState(next);
  return next;
}
export function publicEmploymentQuota(
  terms: PublicEmploymentTerms,
  residentialTier: number,
): number {
  if (!integer(residentialTier, 1)) throw Error('invalid-public-employment-housing-tier');
  return terms.quotaByResidentialTier[
    Math.min(residentialTier - 1, terms.quotaByResidentialTier.length - 1)
  ]!;
}
/** Only institutional admission changes. No qualification, inventory, body or employment fact is written here. */
export function evaluatePublicOccupation(input: {
  terms: PublicEmploymentTerms;
  occupationName: string;
  agent: OccupationApplicationAgentState;
  populationEducationScores: EducationScores;
  catalog: OccupationCatalog;
}): OccupationApplicationDecision {
  const rule = input.terms.occupations.find((o) => o.occupationName === input.occupationName);
  if (!rule) throw new RefusedError(refusal('unknown-occupation'));
  const occupation = resolveOccupation({
    occupationName: rule.occupationName,
    catalog: input.catalog,
  });
  const threshold = calculateEffectiveKnowledgeThreshold({
    educationScores: input.populationEducationScores,
    educationFloor: rule.educationFloor,
    eligibilityShare: rule.eligibilityShare,
  });
  return evaluateOccupationRequirements({
    occupationName: occupation.name,
    jobTier: occupation.jobTier,
    agent: input.agent,
    minimumResidentialTier: rule.minimumResidentialTier,
    effectiveEducationThreshold: threshold,
    prerequisiteCommodity: rule.prerequisiteCommodity,
  });
}

/** Each completed cycle resolves against its own frozen institution, including during a multi-cycle advance. */
export function publicRecruitmentPolicy(
  state: PublicEmploymentState,
  cycle: number,
): RecruitmentCyclePolicy | undefined {
  const p = publicEmploymentAtCycle(state, cycle);
  if (!p) return undefined;
  return {
    policyVersion: PUBLIC_EMPLOYMENT_POLICY.version,
    cycleDurationMs: state.cycleDurationMs,
    employerRanking: p.terms.ranking,
    defaultOccupationCapacity: p.terms.defaultOccupationCapacity,
    occupationCapacityOverrides: p.terms.occupationCapacityOverrides,
  };
}
