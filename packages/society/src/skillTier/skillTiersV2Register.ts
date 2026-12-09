/**
 * The `skill-tiers-v2` mechanism (W2a Track H, RFC §4 D14).
 *
 * W1's three fixed tiers become five data-driven tiers: the number of tiers, the practice hours
 * that earn each one and the exam gate are definition data (`SkillTiersV2Terms`). A certificate is
 * an objective fact and never decays; there is no revocation route and practice below a held tier
 * never lowers it.
 *
 * An apprenticeship is an employment agreement carrying a training obligation. Only supervised
 * practice (the master is present) counts toward the obligation, converted by the definition's
 * factor; supervised time also accumulates the ordinary practice hours. Vocational training is a
 * classroom process: it spends work hours and a fee on classroom capacity and targets one tier.
 *
 * Pure: no I/O, no wall clock, no randomness. `at` is an argument and the ledger is plain state.
 */
import {
  SKILL_TIERS_V2,
  isSkillTierV2,
  tierCovers,
  type ApprenticeshipTerms,
  type SkillTierV2,
  type SkillTiersV2Terms,
} from '../skillTiersV2';

export const SKILL_TIER_V2_ORIGINS = [
  'practice',
  'apprenticeship',
  'vocational',
  'exam',
  'education',
  'founding',
] as const;
export type SkillTierV2Origin = (typeof SKILL_TIER_V2_ORIGINS)[number];

/** The evidence a certificate was earned on; the way is auditable from the committed fact. */
export type SkillTierV2Evidence =
  | { readonly kind: 'practice'; readonly hours: number }
  | {
      readonly kind: 'apprenticeship';
      readonly apprenticeshipId: string;
      readonly masterId: string;
      readonly trainingHours: number;
    }
  | {
      readonly kind: 'vocational';
      readonly sessionId: string;
      readonly classroomId: string;
      readonly hours: number;
      readonly fee: number;
    }
  | { readonly kind: 'exam'; readonly examId: string; readonly score?: number }
  | {
      readonly kind: 'education';
      readonly credentialId: string;
      readonly institutionId?: string;
    }
  | { readonly kind: 'founding'; readonly note?: string };

/** One person's earned five-tier certificate in one industry tag. Never revoked. */
export type SkillTierV2QualificationFact = {
  readonly version: 'skill-tiers-v2';
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly origin: SkillTierV2Origin;
  readonly earnedAt: number;
};

/** A completed vocational-training session; a classroom can sell only its capacity. */
export type VocationalTrainingSession = {
  readonly sessionId: string;
  readonly classroomId: string;
  readonly traineeId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly hours: number;
  readonly fee: number;
  readonly at: number;
};

/** The qualifications, practice hours, agreements and sessions a commit applies to. */
export type SkillTierV2Ledger = {
  readonly terms: SkillTiersV2Terms;
  readonly qualifications: readonly SkillTierV2QualificationFact[];
  readonly practiceHours: Readonly<Record<string, number>>;
  /** Supervised hours converted by the apprenticeship factor, keyed by agreement id. */
  readonly trainingHours: Readonly<Record<string, number>>;
  readonly apprenticeships: Readonly<Record<string, ApprenticeshipTerms>>;
  readonly vocationalSessions: Readonly<Record<string, VocationalTrainingSession>>;
};

export type SkillTierV2Event =
  | {
      readonly type: 'ApprenticeshipAgreed';
      readonly apprenticeshipId: string;
      readonly terms: ApprenticeshipTerms;
      readonly at: number;
    }
  | {
      readonly type: 'SkillTierPracticeV2Recorded';
      readonly residentId: string;
      readonly industryTag: string;
      readonly hours: number;
      readonly accumulatedHours: number;
      readonly at: number;
      readonly apprenticeshipId?: string;
      readonly masterPresent?: boolean;
      readonly countedTrainingHours?: number;
      readonly accumulatedTrainingHours?: number;
    }
  | {
      readonly type: 'SkillTierCertificateV2Granted';
      readonly qualification: SkillTierV2QualificationFact;
      readonly evidence: SkillTierV2Evidence;
    }
  | {
      readonly type: 'VocationalTrainingCompleted';
      readonly session: VocationalTrainingSession;
      readonly qualification?: SkillTierV2QualificationFact;
    };

export type SkillTierV2Acceptance = {
  readonly accepted: true;
  readonly events: readonly SkillTierV2Event[];
  readonly next: SkillTierV2Ledger;
};
export type SkillTierV2Refusal = { readonly accepted: false; readonly reason: string };
export type SkillTierV2Decision = SkillTierV2Acceptance | SkillTierV2Refusal;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const refuse = (reason: string): SkillTierV2Refusal => ({ accepted: false, reason });

const invalid = (error: unknown): SkillTierV2Refusal =>
  refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);

/** The stable key of one person's practice in one industry tag. */
export function practiceKeyV2(residentId: string, industryTag: string): string {
  return JSON.stringify([residentId, industryTag]);
}

/** The stable id of one apprenticeship agreement (master, apprentice, industry tag). */
export function apprenticeshipKey(terms: ApprenticeshipTerms): string {
  return JSON.stringify([terms.masterId, terms.apprenticeId, terms.industryTag]);
}

/** Throws `apprenticeship:<detail>` for an invalid agreement. */
export function assertApprenticeshipTermsV2(terms: ApprenticeshipTerms): void {
  if (!isRecord(terms)) throw new Error('apprenticeship:shape');
  if (terms.version !== 'apprenticeship-v1') throw new Error('apprenticeship:version');
  if (!isName(terms.masterId) || !isName(terms.apprenticeId) || !isName(terms.industryTag))
    throw new Error('apprenticeship:party');
  if (terms.masterId === terms.apprenticeId) throw new Error('apprenticeship:self');
  if (!isPositive(terms.trainingHours)) throw new Error('apprenticeship:training-hours');
  if (
    typeof terms.masterPresentFactor !== 'number' ||
    !Number.isFinite(terms.masterPresentFactor) ||
    terms.masterPresentFactor <= 0 ||
    terms.masterPresentFactor > 1
  )
    throw new Error('apprenticeship:factor');
}

/** Throws `invalid-skill-tier-v2-evidence:<detail>`. */
export function assertSkillTierV2Evidence(evidence: SkillTierV2Evidence): void {
  if (!isRecord(evidence)) throw new Error('invalid-skill-tier-v2-evidence:shape');
  if (evidence.kind === 'practice') {
    if (!isPositive(evidence.hours)) throw new Error('invalid-skill-tier-v2-evidence:hours');
    return;
  }
  if (evidence.kind === 'apprenticeship') {
    if (!isName(evidence.apprenticeshipId)) throw new Error('invalid-skill-tier-v2-evidence:id');
    if (!isName(evidence.masterId)) throw new Error('invalid-skill-tier-v2-evidence:master');
    if (!isPositive(evidence.trainingHours))
      throw new Error('invalid-skill-tier-v2-evidence:training-hours');
    return;
  }
  if (evidence.kind === 'vocational') {
    if (!isName(evidence.sessionId)) throw new Error('invalid-skill-tier-v2-evidence:session');
    if (!isName(evidence.classroomId)) throw new Error('invalid-skill-tier-v2-evidence:classroom');
    if (!isPositive(evidence.hours)) throw new Error('invalid-skill-tier-v2-evidence:hours');
    if (typeof evidence.fee !== 'number' || !Number.isFinite(evidence.fee) || evidence.fee < 0)
      throw new Error('invalid-skill-tier-v2-evidence:fee');
    return;
  }
  if (evidence.kind === 'exam') {
    if (!isName(evidence.examId)) throw new Error('invalid-skill-tier-v2-evidence:exam');
    if (
      evidence.score !== undefined &&
      (!Number.isFinite(evidence.score) || evidence.score < 0 || evidence.score > 100)
    )
      throw new Error('invalid-skill-tier-v2-evidence:score');
    return;
  }
  if (evidence.kind === 'education') {
    if (!isName(evidence.credentialId))
      throw new Error('invalid-skill-tier-v2-evidence:credential');
    if (evidence.institutionId !== undefined && !isName(evidence.institutionId))
      throw new Error('invalid-skill-tier-v2-evidence:institution');
    return;
  }
  if (evidence.kind === 'founding') {
    if (evidence.note !== undefined && !isName(evidence.note))
      throw new Error('invalid-skill-tier-v2-evidence:note');
    return;
  }
  throw new Error(
    `invalid-skill-tier-v2-evidence:kind:${String((evidence as { kind?: unknown }).kind)}`,
  );
}

/** Throws `invalid-skill-tier-v2-qualification:<detail>`. */
export function assertSkillTierV2QualificationFact(fact: SkillTierV2QualificationFact): void {
  if (!isRecord(fact)) throw new Error('invalid-skill-tier-v2-qualification:shape');
  if (fact.version !== 'skill-tiers-v2')
    throw new Error(`invalid-skill-tier-v2-qualification:version:${String(fact.version)}`);
  if (!isName(fact.residentId)) throw new Error('invalid-skill-tier-v2-qualification:resident');
  if (!isName(fact.industryTag)) throw new Error('invalid-skill-tier-v2-qualification:tag');
  if (!isSkillTierV2(fact.tier))
    throw new Error(`invalid-skill-tier-v2-qualification:tier:${String(fact.tier)}`);
  if (!(SKILL_TIER_V2_ORIGINS as readonly unknown[]).includes(fact.origin))
    throw new Error(`invalid-skill-tier-v2-qualification:origin:${String(fact.origin)}`);
  if (!isTime(fact.earnedAt)) throw new Error('invalid-skill-tier-v2-qualification:earned-at');
}

/** A founding ledger from the definition's five-tier terms. */
export function createSkillTierV2Ledger(
  terms: SkillTiersV2Terms,
  foundingQualifications: readonly SkillTierV2QualificationFact[] = [],
): SkillTierV2Ledger {
  let ledger: SkillTierV2Ledger = {
    terms: structuredClone(terms),
    qualifications: [],
    practiceHours: {},
    trainingHours: {},
    apprenticeships: {},
    vocationalSessions: {},
  };
  for (const fact of foundingQualifications) {
    assertSkillTierV2QualificationFact(fact);
    ledger = applySkillTierV2Event(ledger, {
      type: 'SkillTierCertificateV2Granted',
      qualification: structuredClone(fact),
      evidence: { kind: 'founding' },
    });
  }
  return ledger;
}

/** The rule for a tier, or `undefined` when the definition does not name it. */
export function tierRuleV2(
  terms: SkillTiersV2Terms,
  tier: SkillTierV2,
): SkillTiersV2Terms['tiers'][number] | undefined {
  return terms.tiers.find((rule) => rule.tier === tier);
}

/** The highest certificate a person holds for a tag, or `undefined` when none was earned. */
export function heldTierV2(
  ledger: SkillTierV2Ledger,
  residentId: string,
  industryTag: string,
): SkillTierV2 | undefined {
  let held: SkillTierV2 | undefined;
  for (const fact of ledger.qualifications) {
    if (fact.residentId !== residentId || fact.industryTag !== industryTag) continue;
    if (held === undefined || SKILL_TIERS_V2.indexOf(fact.tier) > SKILL_TIERS_V2.indexOf(held))
      held = fact.tier;
  }
  return held;
}

/** True when a person holds a certificate at or above `required`. */
export function tierV2Satisfies(
  ledger: SkillTierV2Ledger,
  residentId: string,
  industryTag: string,
  required: SkillTierV2,
): boolean {
  const held = heldTierV2(ledger, residentId, industryTag);
  return held !== undefined && tierCovers(held, required);
}

/** The practice hours already accumulated for one person and tag. */
export function practiceHoursOfV2(
  ledger: SkillTierV2Ledger,
  residentId: string,
  industryTag: string,
): number {
  return ledger.practiceHours[practiceKeyV2(residentId, industryTag)] ?? 0;
}

/** The supervised hours already counted toward one apprenticeship agreement. */
export function trainingHoursOfV2(ledger: SkillTierV2Ledger, apprenticeshipId: string): number {
  return ledger.trainingHours[apprenticeshipId] ?? 0;
}

function nextTierAbove(tier: SkillTierV2): SkillTierV2 | undefined {
  const index = SKILL_TIERS_V2.indexOf(tier);
  return index < 0 ? undefined : SKILL_TIERS_V2[index + 1];
}

function qualificationOf(input: {
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly origin: SkillTierV2Origin;
  readonly at: number;
}): SkillTierV2QualificationFact {
  return {
    version: 'skill-tiers-v2',
    residentId: input.residentId,
    industryTag: input.industryTag,
    tier: input.tier,
    origin: input.origin,
    earnedAt: input.at,
  };
}

function grantIfUpgrade(
  ledger: SkillTierV2Ledger,
  input: {
    readonly residentId: string;
    readonly industryTag: string;
    readonly tier: SkillTierV2;
    readonly origin: SkillTierV2Origin;
    readonly evidence: SkillTierV2Evidence;
    readonly at: number;
  },
): SkillTierV2Event | undefined {
  const rule = tierRuleV2(ledger.terms, input.tier);
  if (rule === undefined) return undefined;
  const held = heldTierV2(ledger, input.residentId, input.industryTag);
  if (held !== undefined && tierCovers(held, input.tier)) return undefined;
  const qualification = qualificationOf(input);
  assertSkillTierV2QualificationFact(qualification);
  assertSkillTierV2Evidence(input.evidence);
  return {
    type: 'SkillTierCertificateV2Granted',
    qualification,
    evidence: structuredClone(input.evidence),
  };
}

/** The tiers practice hours alone earn: every non-exam rule at or below the accumulated hours. */
function practiceGrants(
  ledger: SkillTierV2Ledger,
  residentId: string,
  industryTag: string,
  accumulatedHours: number,
  at: number,
): readonly SkillTierV2Event[] {
  const events: SkillTierV2Event[] = [];
  let current = ledger;
  for (const rule of ledger.terms.tiers) {
    if (rule.requiresExam) continue;
    if (accumulatedHours < rule.practiceHours) continue;
    const event = grantIfUpgrade(current, {
      residentId,
      industryTag,
      tier: rule.tier,
      origin: 'practice',
      evidence: { kind: 'practice', hours: accumulatedHours },
      at,
    });
    if (event !== undefined) {
      events.push(event);
      current = applySkillTierV2Event(current, event);
    }
  }
  return events;
}

/**
 * Record practice in an industry tag. Practice alone earns only the tiers whose definition does
 * not require an exam; a tier that requires an exam must come from the exam/vocational route.
 * The first recorded hour earns the entry tier (its `practiceHours` is zero).
 */
export function decidePracticeV2(input: {
  readonly ledger: SkillTierV2Ledger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly hours: number;
  readonly at: number;
}): SkillTierV2Decision {
  if (!isName(input.residentId)) return refuse('skill-tier-v2:invalid-resident');
  if (!isName(input.industryTag)) return refuse('skill-tier-v2:invalid-tag');
  if (!isPositive(input.hours)) return refuse('skill-tier-v2:invalid-hours');
  if (!isTime(input.at)) return refuse('skill-tier-v2:invalid-time');
  const previous = practiceHoursOfV2(input.ledger, input.residentId, input.industryTag);
  const accumulatedHours = previous + input.hours;
  const recorded: SkillTierV2Event = {
    type: 'SkillTierPracticeV2Recorded',
    residentId: input.residentId,
    industryTag: input.industryTag,
    hours: input.hours,
    accumulatedHours,
    at: input.at,
  };
  let next = applySkillTierV2Event(input.ledger, recorded);
  const events: SkillTierV2Event[] = [recorded];
  const grants = practiceGrants(
    next,
    input.residentId,
    input.industryTag,
    accumulatedHours,
    input.at,
  );
  for (const grant of grants) {
    events.push(grant);
    next = applySkillTierV2Event(next, grant);
  }
  return { accepted: true, events, next };
}

/**
 * Record supervised practice under an apprenticeship. Only hours the master attended count toward
 * the training obligation, converted by the definition's factor; the raw hours always accumulate
 * as practice. Completing the obligation grants the next tier when that tier has no exam gate.
 */
export function decideApprenticePracticeV2(input: {
  readonly ledger: SkillTierV2Ledger;
  readonly masterId: string;
  readonly apprenticeId: string;
  readonly industryTag: string;
  readonly hours: number;
  readonly masterPresent: boolean;
  readonly at: number;
}): SkillTierV2Decision {
  if (!isName(input.masterId)) return refuse('skill-tier-v2:invalid-master');
  if (!isName(input.apprenticeId)) return refuse('skill-tier-v2:invalid-apprentice');
  if (input.masterId === input.apprenticeId) return refuse('skill-tier-v2:master-is-apprentice');
  if (!isName(input.industryTag)) return refuse('skill-tier-v2:invalid-tag');
  if (!isPositive(input.hours)) return refuse('skill-tier-v2:invalid-hours');
  if (!isTime(input.at)) return refuse('skill-tier-v2:invalid-time');
  const terms = input.ledger.apprenticeships;
  const termsMatch = Object.values(terms).find(
    (candidate) =>
      candidate.masterId === input.masterId &&
      candidate.apprenticeId === input.apprenticeId &&
      candidate.industryTag === input.industryTag,
  );
  const definitionMatch = input.ledger.terms.apprenticeships.find(
    (candidate) =>
      candidate.masterId === input.masterId &&
      candidate.apprenticeId === input.apprenticeId &&
      candidate.industryTag === input.industryTag,
  );
  const apprenticeship = termsMatch ?? definitionMatch;
  if (apprenticeship === undefined) return refuse('skill-tier-v2:no-apprenticeship');
  const apprenticeshipId = apprenticeshipKey(apprenticeship);
  const previousTraining = trainingHoursOfV2(input.ledger, apprenticeshipId);
  const counted = input.masterPresent ? input.hours * apprenticeship.masterPresentFactor : 0;
  const accumulatedTrainingHours = previousTraining + counted;
  const previousPractice = practiceHoursOfV2(input.ledger, input.apprenticeId, input.industryTag);
  const accumulatedHours = previousPractice + input.hours;
  const recorded: SkillTierV2Event = {
    type: 'SkillTierPracticeV2Recorded',
    residentId: input.apprenticeId,
    industryTag: input.industryTag,
    hours: input.hours,
    accumulatedHours,
    at: input.at,
    apprenticeshipId,
    masterPresent: input.masterPresent,
    countedTrainingHours: counted,
    accumulatedTrainingHours,
  };
  let next = applySkillTierV2Event(input.ledger, recorded);
  const events: SkillTierV2Event[] = [recorded];
  const practice = practiceGrants(
    next,
    input.apprenticeId,
    input.industryTag,
    accumulatedHours,
    input.at,
  );
  for (const grant of practice) {
    events.push(grant);
    next = applySkillTierV2Event(next, grant);
  }
  const held = heldTierV2(next, input.apprenticeId, input.industryTag);
  const crossedObligation =
    previousTraining < apprenticeship.trainingHours &&
    accumulatedTrainingHours >= apprenticeship.trainingHours;
  if (held !== undefined && crossedObligation) {
    const target = nextTierAbove(held);
    const rule = target === undefined ? undefined : tierRuleV2(next.terms, target);
    if (target !== undefined && rule !== undefined && !rule.requiresExam) {
      const grant = grantIfUpgrade(next, {
        residentId: input.apprenticeId,
        industryTag: input.industryTag,
        tier: target,
        origin: 'apprenticeship',
        evidence: {
          kind: 'apprenticeship',
          apprenticeshipId,
          masterId: input.masterId,
          trainingHours: accumulatedTrainingHours,
        },
        at: input.at,
      });
      if (grant !== undefined) {
        events.push(grant);
        next = applySkillTierV2Event(next, grant);
      }
    }
  }
  return { accepted: true, events, next };
}

/** Record an apprenticeship agreement as a committed fact. */
export function decideApprenticeshipAgreement(input: {
  readonly ledger: SkillTierV2Ledger;
  readonly terms: ApprenticeshipTerms;
  readonly at: number;
}): SkillTierV2Decision {
  try {
    assertApprenticeshipTermsV2(input.terms);
  } catch (error) {
    return invalid(error);
  }
  if (!isTime(input.at)) return refuse('skill-tier-v2:invalid-time');
  const apprenticeshipId = apprenticeshipKey(input.terms);
  if (input.ledger.apprenticeships[apprenticeshipId] !== undefined)
    return refuse('skill-tier-v2:duplicate-apprenticeship');
  const event: SkillTierV2Event = {
    type: 'ApprenticeshipAgreed',
    apprenticeshipId,
    terms: structuredClone(input.terms),
    at: input.at,
  };
  return {
    accepted: true,
    events: [event],
    next: applySkillTierV2Event(input.ledger, event),
  };
}

/**
 * A vocational-training process on classroom capacity. It targets one tier; the target must not be
 * exam-gated (the process is training, not an exam) and must be an upgrade. The fee and hours are
 * recorded so the application layer can settle capacity, time and money.
 */
export function decideVocationalTraining(input: {
  readonly ledger: SkillTierV2Ledger;
  readonly sessionId: string;
  readonly classroomId: string;
  readonly traineeId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly hours: number;
  readonly fee: number;
  readonly at: number;
}): SkillTierV2Decision {
  if (!isName(input.sessionId)) return refuse('skill-tier-v2:invalid-session');
  if (!isName(input.classroomId)) return refuse('skill-tier-v2:invalid-classroom');
  if (!isName(input.traineeId)) return refuse('skill-tier-v2:invalid-trainee');
  if (!isName(input.industryTag)) return refuse('skill-tier-v2:invalid-tag');
  if (!isSkillTierV2(input.tier)) return refuse('skill-tier-v2:invalid-tier');
  if (!isPositive(input.hours)) return refuse('skill-tier-v2:invalid-hours');
  if (typeof input.fee !== 'number' || !Number.isFinite(input.fee) || input.fee < 0)
    return refuse('skill-tier-v2:invalid-fee');
  if (!isTime(input.at)) return refuse('skill-tier-v2:invalid-time');
  if (input.ledger.vocationalSessions[input.sessionId] !== undefined)
    return refuse('skill-tier-v2:duplicate-session');
  const rule = tierRuleV2(input.ledger.terms, input.tier);
  if (rule === undefined) return refuse('skill-tier-v2:unknown-tier');
  if (rule.requiresExam) return refuse('skill-tier-v2:exam-required');
  const held = heldTierV2(input.ledger, input.traineeId, input.industryTag);
  if (held !== undefined && tierCovers(held, input.tier))
    return refuse('skill-tier-v2:not-an-upgrade');
  const session: VocationalTrainingSession = {
    sessionId: input.sessionId,
    classroomId: input.classroomId,
    traineeId: input.traineeId,
    industryTag: input.industryTag,
    tier: input.tier,
    hours: input.hours,
    fee: input.fee,
    at: input.at,
  };
  const qualification = qualificationOf({
    residentId: input.traineeId,
    industryTag: input.industryTag,
    tier: input.tier,
    origin: 'vocational',
    at: input.at,
  });
  const evidence: SkillTierV2Evidence = {
    kind: 'vocational',
    sessionId: input.sessionId,
    classroomId: input.classroomId,
    hours: input.hours,
    fee: input.fee,
  };
  try {
    assertSkillTierV2QualificationFact(qualification);
    assertSkillTierV2Evidence(evidence);
  } catch (error) {
    return invalid(error);
  }
  const event: SkillTierV2Event = {
    type: 'VocationalTrainingCompleted',
    session,
    qualification,
  };
  return { accepted: true, events: [event], next: applySkillTierV2Event(input.ledger, event) };
}

/** A passed exam grants the tier; the exam gate is the definition's. */
export function decideExamV2(input: {
  readonly ledger: SkillTierV2Ledger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly examId: string;
  readonly passed: boolean;
  readonly at: number;
  readonly score?: number;
}): SkillTierV2Decision {
  if (!input.passed) return refuse('skill-tier-v2:exam-not-passed');
  if (!isName(input.examId)) return refuse('skill-tier-v2:invalid-exam');
  if (!isTime(input.at)) return refuse('skill-tier-v2:invalid-time');
  const rule = tierRuleV2(input.ledger.terms, input.tier);
  if (rule === undefined) return refuse('skill-tier-v2:unknown-tier');
  if (!rule.requiresExam) return refuse('skill-tier-v2:exam-not-required');
  const grant = grantIfUpgrade(input.ledger, {
    residentId: input.residentId,
    industryTag: input.industryTag,
    tier: input.tier,
    origin: 'exam',
    evidence: {
      kind: 'exam',
      examId: input.examId,
      ...(input.score === undefined ? {} : { score: input.score }),
    },
    at: input.at,
  });
  if (grant === undefined) return refuse('skill-tier-v2:not-an-upgrade');
  return {
    accepted: true,
    events: [grant],
    next: applySkillTierV2Event(input.ledger, grant),
  };
}

/** An education credential grants the tier named by the definition's rule. */
export function decideEducationV2(input: {
  readonly ledger: SkillTierV2Ledger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierV2;
  readonly credentialId: string;
  readonly institutionId?: string;
  readonly at: number;
}): SkillTierV2Decision {
  if (!isName(input.credentialId)) return refuse('skill-tier-v2:invalid-credential');
  if (!isTime(input.at)) return refuse('skill-tier-v2:invalid-time');
  const rule = tierRuleV2(input.ledger.terms, input.tier);
  if (rule === undefined) return refuse('skill-tier-v2:unknown-tier');
  const grant = grantIfUpgrade(input.ledger, {
    residentId: input.residentId,
    industryTag: input.industryTag,
    tier: input.tier,
    origin: 'education',
    evidence: {
      kind: 'education',
      credentialId: input.credentialId,
      ...(input.institutionId === undefined ? {} : { institutionId: input.institutionId }),
    },
    at: input.at,
  });
  if (grant === undefined) return refuse('skill-tier-v2:not-an-upgrade');
  return {
    accepted: true,
    events: [grant],
    next: applySkillTierV2Event(input.ledger, grant),
  };
}

/** Apply one committed fact. The applier validates and folds; it never decides a tier. */
export function applySkillTierV2Event(
  ledger: SkillTierV2Ledger,
  event: SkillTierV2Event,
): SkillTierV2Ledger {
  if (!isRecord(event)) throw new Error('invalid-skill-tier-v2-event:shape');
  if (event.type === 'ApprenticeshipAgreed') {
    assertApprenticeshipTermsV2(event.terms);
    if (!isName(event.apprenticeshipId))
      throw new Error('invalid-skill-tier-v2-event:apprenticeship');
    if (ledger.apprenticeships[event.apprenticeshipId] !== undefined)
      throw new Error('invalid-skill-tier-v2-event:duplicate-apprenticeship');
    return {
      ...ledger,
      apprenticeships: {
        ...ledger.apprenticeships,
        [event.apprenticeshipId]: structuredClone(event.terms),
      },
    };
  }
  if (event.type === 'SkillTierPracticeV2Recorded') {
    if (!isName(event.residentId) || !isName(event.industryTag))
      throw new Error('invalid-skill-tier-v2-event:practice-identity');
    if (!isPositive(event.hours)) throw new Error('invalid-skill-tier-v2-event:practice-hours');
    if (!isTime(event.at) || !isPositive(event.accumulatedHours))
      throw new Error('invalid-skill-tier-v2-event:practice-time');
    const key = practiceKeyV2(event.residentId, event.industryTag);
    const previous = ledger.practiceHours[key] ?? 0;
    if (Math.abs(previous + event.hours - event.accumulatedHours) > 1e-9)
      throw new Error('invalid-skill-tier-v2-event:practice-total');
    let trainingHours = ledger.trainingHours;
    if (event.apprenticeshipId !== undefined) {
      if (!isName(event.apprenticeshipId))
        throw new Error('invalid-skill-tier-v2-event:apprenticeship-id');
      if (event.masterPresent !== true && event.masterPresent !== false)
        throw new Error('invalid-skill-tier-v2-event:master-present');
      const counted = event.countedTrainingHours;
      if (counted === undefined || !Number.isFinite(counted) || counted < 0)
        throw new Error('invalid-skill-tier-v2-event:counted-hours');
      if (!event.masterPresent && counted !== 0)
        throw new Error('invalid-skill-tier-v2-event:absent-master-counted');
      const previousTraining = ledger.trainingHours[event.apprenticeshipId] ?? 0;
      const accumulatedTraining = event.accumulatedTrainingHours;
      if (accumulatedTraining === undefined || !Number.isFinite(accumulatedTraining))
        throw new Error('invalid-skill-tier-v2-event:training-total');
      if (Math.abs(previousTraining + counted - accumulatedTraining) > 1e-9)
        throw new Error('invalid-skill-tier-v2-event:training-total-mismatch');
      trainingHours = { ...ledger.trainingHours, [event.apprenticeshipId]: accumulatedTraining };
    }
    return {
      ...ledger,
      practiceHours: { ...ledger.practiceHours, [key]: event.accumulatedHours },
      trainingHours,
    };
  }
  if (event.type === 'SkillTierCertificateV2Granted') {
    assertSkillTierV2QualificationFact(event.qualification);
    assertSkillTierV2Evidence(event.evidence);
    if (event.evidence.kind !== event.qualification.origin)
      throw new Error('invalid-skill-tier-v2-event:evidence-mismatch');
    if (
      ledger.qualifications.some(
        (fact) =>
          fact.residentId === event.qualification.residentId &&
          fact.industryTag === event.qualification.industryTag &&
          fact.tier === event.qualification.tier &&
          fact.earnedAt === event.qualification.earnedAt &&
          fact.origin === event.qualification.origin,
      )
    )
      throw new Error('invalid-skill-tier-v2-event:duplicate-qualification');
    return {
      ...ledger,
      qualifications: [...ledger.qualifications, structuredClone(event.qualification)],
    };
  }
  if (event.type === 'VocationalTrainingCompleted') {
    const session = event.session;
    if (
      !isName(session.sessionId) ||
      !isName(session.classroomId) ||
      !isName(session.traineeId) ||
      !isName(session.industryTag) ||
      !isSkillTierV2(session.tier) ||
      !isPositive(session.hours) ||
      typeof session.fee !== 'number' ||
      !Number.isFinite(session.fee) ||
      session.fee < 0 ||
      !isTime(session.at)
    )
      throw new Error('invalid-skill-tier-v2-event:vocational-session');
    if (ledger.vocationalSessions[session.sessionId] !== undefined)
      throw new Error('invalid-skill-tier-v2-event:duplicate-session');
    let next: SkillTierV2Ledger = {
      ...ledger,
      vocationalSessions: {
        ...ledger.vocationalSessions,
        [session.sessionId]: structuredClone(session),
      },
    };
    if (event.qualification !== undefined) {
      next = applySkillTierV2Event(next, {
        type: 'SkillTierCertificateV2Granted',
        qualification: event.qualification,
        evidence: {
          kind: 'vocational',
          sessionId: session.sessionId,
          classroomId: session.classroomId,
          hours: session.hours,
          fee: session.fee,
        },
      });
    }
    return next;
  }
  throw new Error(`invalid-skill-tier-v2-event:type:${String((event as { type?: unknown }).type)}`);
}

/** True when the value is one of this mechanism's facts. */
export function isSkillTierV2Event(event: { readonly type: string }): boolean {
  return (
    event.type === 'ApprenticeshipAgreed' ||
    event.type === 'SkillTierPracticeV2Recorded' ||
    event.type === 'SkillTierCertificateV2Granted' ||
    event.type === 'VocationalTrainingCompleted'
  );
}
