/**
 * The birth procedure under `life-course-v2` (RFC §4 D8, §9.6).
 *
 * Code never decides that a child is wanted. A pregnancy starts only when a registered pair's two
 * explicit consents for the same proposal are present; one consent, a decline or a stranger is a
 * stable rejection. Gestation has real consequences: a bounded daily cost and a lower labor
 * capacity for the carrying partner. At the due instant the birth is a deterministic registration
 * with a newborn who has a body, no brain yet, and a statutory guardian.
 */
import type { LifeCourseTerms } from './contract';

export const LIFE_COURSE_BIRTH_VERSION = 'birth-policy-v1' as const;
export type LifeCourseBirthVersion = typeof LIFE_COURSE_BIRTH_VERSION;

/** The physical terms of gestation. `gestationDays` itself comes from the definition. */
export type BirthPolicy = {
  readonly version: LifeCourseBirthVersion;
  /** Money (integer cents) the household spends per gestation day; the family pays it, never the town. */
  readonly gestationCostPerDay: number;
  /** The carrying partner's labor capacity while pregnant, as a fraction of their stage's. */
  readonly gestationLaborCapacityMultiplier: number;
};

export const DEFAULT_BIRTH_POLICY: BirthPolicy = {
  version: LIFE_COURSE_BIRTH_VERSION,
  /** 4 元/day in integer cents (`money-cents-v1`). */
  gestationCostPerDay: 400,
  gestationLaborCapacityMultiplier: 0.5,
};

export function assertBirthPolicy(policy: BirthPolicy): void {
  if (policy === null || typeof policy !== 'object') throw Error('invalid-birth-policy:shape');
  if (policy.version !== LIFE_COURSE_BIRTH_VERSION)
    throw Error(`invalid-birth-policy:version:${String(policy.version)}`);
  if (!Number.isFinite(policy.gestationCostPerDay) || policy.gestationCostPerDay < 0)
    throw Error('invalid-birth-policy:cost');
  if (
    !Number.isFinite(policy.gestationLaborCapacityMultiplier) ||
    policy.gestationLaborCapacityMultiplier <= 0 ||
    policy.gestationLaborCapacityMultiplier > 1
  )
    throw Error('invalid-birth-policy:labor');
}

/** One partner's explicit answer to one birth proposal. */
export type BirthConsent = {
  readonly consentId: string;
  readonly residentId: string;
  readonly at: number;
  readonly decision: 'consent' | 'decline';
};

/** The proposal both partners answer. `at` is when the family register records it. */
export type BirthIntent = {
  readonly householdId: string;
  readonly partnerIds: readonly [string, string];
  /** The partner who carries the pregnancy; the partners name them, code never guesses. */
  readonly carryingPartnerId: string;
  readonly consents: readonly BirthConsent[];
  readonly at: number;
};

export type PregnancyRecord = {
  readonly version: typeof LIFE_COURSE_BIRTH_VERSION;
  readonly pregnancyId: string;
  readonly householdId: string;
  readonly partnerIds: readonly [string, string];
  readonly carryingPartnerId: string;
  readonly startedAt: number;
  readonly dueAt: number;
  readonly gestationDays: number;
  readonly dailyCost: number;
  readonly laborCapacityMultiplier: number;
  readonly status: 'expecting' | 'completed';
};

export type BirthDecision =
  | { readonly accepted: true; readonly pregnancy: PregnancyRecord }
  | { readonly accepted: false; readonly reason: string };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Decides whether a pregnancy may start. `registeredPartners` is the household register's answer
 * for the pair; the caller supplies the deterministic `pregnancyId`. Every rejection reason is
 * stable and testable.
 */
export function decidePregnancy(input: {
  readonly terms: LifeCourseTerms;
  readonly policy?: BirthPolicy;
  readonly intent: BirthIntent;
  readonly pregnancyId: string;
  readonly dayLengthMs: number;
  readonly registeredPartners: (a: string, b: string) => boolean;
}): BirthDecision {
  const policy = input.policy ?? DEFAULT_BIRTH_POLICY;
  assertBirthPolicy(policy);
  if (!isName(input.pregnancyId)) return { accepted: false, reason: 'birth-pregnancy-id' };
  if (!Number.isFinite(input.dayLengthMs) || input.dayLengthMs <= 0)
    return { accepted: false, reason: 'birth-day-length' };
  const { intent } = input;
  if (!isName(intent.householdId)) return { accepted: false, reason: 'birth-household' };
  if (!isTimestamp(intent.at)) return { accepted: false, reason: 'birth-intent-time' };
  const [first, second] = intent.partnerIds;
  if (intent.partnerIds.length !== 2 || !isName(first) || !isName(second) || first === second)
    return { accepted: false, reason: 'birth-requires-two-partners' };
  if (
    !isName(intent.carryingPartnerId) ||
    (intent.carryingPartnerId !== first && intent.carryingPartnerId !== second)
  )
    return { accepted: false, reason: 'birth-carrying-partner' };
  if (!input.registeredPartners(first, second))
    return { accepted: false, reason: 'birth-partners-not-registered' };
  const byPartner = new Map<string, BirthConsent>();
  for (const consent of intent.consents) {
    if (consent.residentId !== first && consent.residentId !== second)
      return { accepted: false, reason: `birth-consent-unexpected:${consent.residentId}` };
    if (!isTimestamp(consent.at))
      return { accepted: false, reason: `birth-consent-time:${consent.residentId}` };
    if (consent.at > intent.at)
      return { accepted: false, reason: `birth-consent-from-future:${consent.residentId}` };
    if (!isName(consent.consentId))
      return { accepted: false, reason: `birth-consent-id:${consent.residentId}` };
    if (byPartner.has(consent.residentId))
      return { accepted: false, reason: `birth-consent-duplicate:${consent.residentId}` };
    byPartner.set(consent.residentId, consent);
  }
  for (const partnerId of [first, second]) {
    const consent = byPartner.get(partnerId);
    if (consent === undefined)
      return { accepted: false, reason: `birth-consent-missing:${partnerId}` };
    if (consent.decision !== 'consent')
      return { accepted: false, reason: `birth-consent-declined:${partnerId}` };
  }
  const gestationDays = input.terms.birth.gestationDays;
  if (!Number.isSafeInteger(gestationDays) || gestationDays <= 0)
    return { accepted: false, reason: 'birth-gestation-invalid' };
  return {
    accepted: true,
    pregnancy: {
      version: LIFE_COURSE_BIRTH_VERSION,
      pregnancyId: input.pregnancyId,
      householdId: intent.householdId,
      partnerIds: [first, second],
      carryingPartnerId: intent.carryingPartnerId,
      startedAt: intent.at,
      dueAt: intent.at + gestationDays * input.dayLengthMs,
      gestationDays,
      dailyCost: policy.gestationCostPerDay,
      laborCapacityMultiplier: policy.gestationLaborCapacityMultiplier,
      status: 'expecting',
    },
  };
}

export type PregnancyProgress = {
  readonly daysElapsed: number;
  readonly daysRemaining: number;
  readonly costAccrued: number;
  readonly costRemaining: number;
  readonly laborCapacityMultiplier: number;
  readonly due: boolean;
};

/** The physical state of a pregnancy at one instant; cost accrues only inside gestation. */
export function pregnancyProgress(pregnancy: PregnancyRecord, nowMs: number): PregnancyProgress {
  if (!Number.isFinite(nowMs) || nowMs < pregnancy.startedAt)
    throw Error('invalid-pregnancy-instant');
  const totalDays = pregnancy.gestationDays;
  const elapsedMs = Math.min(nowMs, pregnancy.dueAt) - pregnancy.startedAt;
  const daysElapsed = Math.min(
    totalDays,
    elapsedMs / ((pregnancy.dueAt - pregnancy.startedAt) / totalDays),
  );
  const daysRemaining = totalDays - daysElapsed;
  return {
    daysElapsed,
    daysRemaining,
    costAccrued: daysElapsed * pregnancy.dailyCost,
    costRemaining: daysRemaining * pregnancy.dailyCost,
    laborCapacityMultiplier: pregnancy.laborCapacityMultiplier,
    due: nowMs >= pregnancy.dueAt,
  };
}

/** The deterministic ID of the resident a pregnancy registers; the family name is a fact apart. */
export function birthResidentId(pregnancyId: string): string {
  if (!isName(pregnancyId)) throw Error('invalid-pregnancy-id');
  return `born-${pregnancyId}`;
}

export type BirthRegistration = {
  readonly version: typeof LIFE_COURSE_BIRTH_VERSION;
  readonly birthId: string;
  readonly pregnancyId: string;
  readonly residentId: string;
  readonly householdId: string;
  readonly partnerIds: readonly [string, string];
  readonly bornAt: number;
  readonly stage: 'infant';
  readonly brain: 'none';
  readonly guardianId: string;
  readonly source: 'birth-registration';
};

export type BirthCompletion =
  | { readonly accepted: true; readonly registration: BirthRegistration }
  | { readonly accepted: false; readonly reason: string };

/**
 * Completes a pregnancy exactly at or after its due instant. The newborn enters the population,
 * the family and the statutory guardianship at the same committed fact; before the due instant no
 * birth can be registered.
 */
export function completeBirth(input: {
  readonly pregnancy: PregnancyRecord;
  readonly nowMs: number;
  readonly newbornId: string;
  readonly guardianId: string;
  readonly birthId: string;
}): BirthCompletion {
  if (!isName(input.newbornId)) return { accepted: false, reason: 'birth-newborn-id' };
  if (!isName(input.guardianId)) return { accepted: false, reason: 'birth-guardian-id' };
  if (!isName(input.birthId)) return { accepted: false, reason: 'birth-registration-id' };
  if (input.guardianId === input.newbornId)
    return { accepted: false, reason: 'birth-guardian-is-newborn' };
  if (!Number.isFinite(input.nowMs) || input.nowMs < input.pregnancy.dueAt)
    return { accepted: false, reason: 'birth-not-due' };
  return {
    accepted: true,
    registration: {
      version: LIFE_COURSE_BIRTH_VERSION,
      birthId: input.birthId,
      pregnancyId: input.pregnancy.pregnancyId,
      residentId: input.newbornId,
      householdId: input.pregnancy.householdId,
      partnerIds: input.pregnancy.partnerIds,
      bornAt: input.pregnancy.dueAt,
      stage: 'infant',
      brain: 'none',
      guardianId: input.guardianId,
      source: 'birth-registration',
    },
  };
}
