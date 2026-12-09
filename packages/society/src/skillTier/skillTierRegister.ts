/**
 * The `skill-tiers-v1` mechanism (W1 Track C): earned qualification facts per person and industry
 * tag, the practice ledger that earns them and the explicit revocation that is the only way a tier
 * goes down.
 *
 * Every grant names its evidence (practice hours, a training process given by a higher-tier holder,
 * an exam or an education credential). A higher tier covers lower-tier work; a lower tier never
 * covers a higher one. The process executor asks through a port and never reads a wage table
 * (RFC §4 D2).
 *
 * No I/O, no wall clock, no randomness: `at` is an argument and the ledger is plain state.
 */
import {
  QUALIFICATION_ORIGINS,
  SKILL_TIER_LEVELS,
  SKILL_TIERS_VERSION,
  assertQualificationRevocationFact,
  assertSkillTierQualificationFact,
  skillTierCovers,
  skillTierRank,
  type QualificationOriginKind,
  type QualificationRevocationFact,
  type SkillTierLevel,
  type SkillTierQualificationFact,
} from '../skillTiers';

/** The town-wide calibration: which industry tags exist and the hours that earn the two upper tiers. */
export type SkillTierPolicy = {
  readonly version: typeof SKILL_TIERS_VERSION;
  readonly industryTags: readonly string[];
  /** Practice hours from first learning a tag to `skilled` and to `professional`. */
  readonly practiceHoursToTier: readonly number[];
};

/** How a qualification was earned; carried beside every grant so the way is auditable. */
export type SkillTierEvidence =
  | { readonly kind: 'practice'; readonly hours: number }
  | { readonly kind: 'training'; readonly trainerId: string; readonly sessionId?: string }
  | { readonly kind: 'exam'; readonly examId: string; readonly score?: number }
  | {
      readonly kind: 'education';
      readonly credentialId: string;
      readonly institutionId?: string;
    }
  | { readonly kind: 'founding'; readonly note?: string };

/** The qualifications, revocations and accumulated practice hours a commit applies to. */
export type SkillTierLedger = {
  readonly policy: SkillTierPolicy;
  readonly qualifications: readonly SkillTierQualificationFact[];
  readonly revocations: readonly QualificationRevocationFact[];
  /** Practice hours keyed by the stable pair of resident and tag. */
  readonly practiceHours: Readonly<Record<string, number>>;
};

/** A qualification fact this mechanism commits. */
export type SkillTierEvent =
  | {
      readonly type: 'SkillTierPracticeRecorded';
      readonly residentId: string;
      readonly industryTag: string;
      readonly hours: number;
      readonly accumulatedHours: number;
      readonly at: number;
    }
  | {
      readonly type: 'SkillTierQualificationGranted';
      readonly qualification: SkillTierQualificationFact;
      readonly evidence: SkillTierEvidence;
    }
  | {
      readonly type: 'SkillTierQualificationRevoked';
      readonly revocation: QualificationRevocationFact;
    };

export type SkillTierAcceptance = {
  readonly accepted: true;
  readonly events: readonly SkillTierEvent[];
  readonly next: SkillTierLedger;
};

export type SkillTierRefusal = { readonly accepted: false; readonly reason: string };

export type SkillTierDecision = SkillTierAcceptance | SkillTierRefusal;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const refuse = (reason: string): SkillTierRefusal => ({ accepted: false, reason });

const invalid = (error: unknown): SkillTierRefusal =>
  refuse(`invalid:${error instanceof Error ? error.message : String(error)}`);

/** The stable key of one person's practice hours in one industry tag. */
export function practiceKey(residentId: string, industryTag: string): string {
  return JSON.stringify([residentId, industryTag]);
}

/** Throws `invalid-skill-tier-policy:<detail>`. */
export function assertSkillTierPolicy(policy: SkillTierPolicy): void {
  if (!isRecord(policy)) throw new Error('invalid-skill-tier-policy:shape');
  if (policy.version !== SKILL_TIERS_VERSION)
    throw new Error(`invalid-skill-tier-policy:version:${String(policy.version)}`);
  if (!Array.isArray(policy.industryTags) || policy.industryTags.length === 0)
    throw new Error('invalid-skill-tier-policy:tags');
  if (!policy.industryTags.every(isName)) throw new Error('invalid-skill-tier-policy:tag');
  if (new Set(policy.industryTags).size !== policy.industryTags.length)
    throw new Error('invalid-skill-tier-policy:duplicate-tag');
  if (!Array.isArray(policy.practiceHoursToTier) || policy.practiceHoursToTier.length !== 2)
    throw new Error('invalid-skill-tier-policy:practice-hours');
  if (!policy.practiceHoursToTier.every((hours) => Number.isFinite(hours) && hours >= 0))
    throw new Error('invalid-skill-tier-policy:practice-hours');
  if (policy.practiceHoursToTier[0]! > policy.practiceHoursToTier[1]!)
    throw new Error('invalid-skill-tier-policy:practice-hours-order');
}

/** Throws `invalid-skill-tier-evidence:<detail>`. */
export function assertSkillTierEvidence(evidence: SkillTierEvidence): void {
  if (!isRecord(evidence)) throw new Error('invalid-skill-tier-evidence:shape');
  if (evidence.kind === 'practice') {
    if (!isPositive(evidence.hours)) throw new Error('invalid-skill-tier-evidence:hours');
    return;
  }
  if (evidence.kind === 'training') {
    if (!isName(evidence.trainerId)) throw new Error('invalid-skill-tier-evidence:trainer');
    if (evidence.sessionId !== undefined && !isName(evidence.sessionId))
      throw new Error('invalid-skill-tier-evidence:session');
    return;
  }
  if (evidence.kind === 'exam') {
    if (!isName(evidence.examId)) throw new Error('invalid-skill-tier-evidence:exam');
    if (
      evidence.score !== undefined &&
      (!Number.isFinite(evidence.score) || evidence.score < 0 || evidence.score > 100)
    )
      throw new Error('invalid-skill-tier-evidence:score');
    return;
  }
  if (evidence.kind === 'education') {
    if (!isName(evidence.credentialId)) throw new Error('invalid-skill-tier-evidence:credential');
    if (evidence.institutionId !== undefined && !isName(evidence.institutionId))
      throw new Error('invalid-skill-tier-evidence:institution');
    return;
  }
  if (evidence.kind === 'founding') {
    if (evidence.note !== undefined && !isName(evidence.note))
      throw new Error('invalid-skill-tier-evidence:note');
    return;
  }
  throw new Error(
    `invalid-skill-tier-evidence:kind:${String((evidence as { kind?: unknown }).kind)}`,
  );
}

function tagKnown(policy: SkillTierPolicy, industryTag: string): boolean {
  return policy.industryTags.includes(industryTag);
}

/**
 * True when a revocation at or before `at` (or at any time when `at` is absent) cancels the fact.
 * A fact earned after a revocation is a new fact and stays valid.
 */
function factRevoked(
  revocations: readonly QualificationRevocationFact[],
  fact: SkillTierQualificationFact,
  at?: number,
): boolean {
  return revocations.some(
    (revocation) =>
      revocation.residentId === fact.residentId &&
      revocation.industryTag === fact.industryTag &&
      revocation.tier === fact.tier &&
      revocation.revokedAt >= fact.earnedAt &&
      (at === undefined || revocation.revokedAt <= at),
  );
}

/** The highest tier the ledger still supports, or undefined when no fact survives revocation. */
export function effectiveHeldTier(
  ledger: SkillTierLedger,
  residentId: string,
  industryTag: string,
  at?: number,
): SkillTierLevel | undefined {
  let held: SkillTierLevel | undefined;
  for (const fact of ledger.qualifications) {
    if (fact.residentId !== residentId || fact.industryTag !== industryTag) continue;
    if (at !== undefined && fact.earnedAt > at) continue;
    if (factRevoked(ledger.revocations, fact, at)) continue;
    if (held === undefined || skillTierRank(fact.tier) > skillTierRank(held)) held = fact.tier;
  }
  return held;
}

/** True when the resident holds a tier that covers `required` at `at`. */
export function tierSatisfies(
  ledger: SkillTierLedger,
  residentId: string,
  industryTag: string,
  required: SkillTierLevel,
  at?: number,
): boolean {
  const held = effectiveHeldTier(ledger, residentId, industryTag, at);
  return held !== undefined && skillTierCovers(held, required);
}

/** The practice hours already accumulated for one person and tag. */
export function practiceHoursOf(
  ledger: SkillTierLedger,
  residentId: string,
  industryTag: string,
): number {
  return ledger.practiceHours[practiceKey(residentId, industryTag)] ?? 0;
}

/** A founding ledger: the calibration's facts applied as committed facts. */
export function createSkillTierLedger(
  policy: SkillTierPolicy,
  foundingQualifications: readonly SkillTierQualificationFact[] = [],
): SkillTierLedger {
  assertSkillTierPolicy(policy);
  let ledger: SkillTierLedger = {
    policy: structuredClone(policy),
    qualifications: [],
    revocations: [],
    practiceHours: {},
  };
  for (const fact of foundingQualifications) {
    assertSkillTierQualificationFact(fact);
    if (!tagKnown(policy, fact.industryTag))
      throw new Error(`unknown-skill-tier-tag:${fact.industryTag}`);
    ledger = applySkillTierEvent(ledger, {
      type: 'SkillTierQualificationGranted',
      qualification: structuredClone(fact),
      evidence: { kind: 'founding' },
    });
  }
  return ledger;
}

function nextTier(rank: number): SkillTierLevel | undefined {
  return SKILL_TIER_LEVELS[rank];
}

/**
 * Record hours worked in an industry tag. The first hour creates the `general` fact; crossing a
 * practice threshold grants the tier it names. Only ascending grants are emitted: a resident who
 * already holds a higher tier gains nothing from practice below it.
 */
export function decideRecordPractice(input: {
  readonly ledger: SkillTierLedger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly hours: number;
  readonly at: number;
}): SkillTierDecision {
  if (!isName(input.residentId)) return refuse('skill-tier:invalid-resident');
  if (!isName(input.industryTag)) return refuse('skill-tier:invalid-tag');
  if (!tagKnown(input.ledger.policy, input.industryTag))
    return refuse(`skill-tier:unknown-industry:${input.industryTag}`);
  if (!isPositive(input.hours)) return refuse('skill-tier:invalid-hours');
  if (!isTime(input.at)) return refuse('skill-tier:invalid-time');
  const previous = practiceHoursOf(input.ledger, input.residentId, input.industryTag);
  const accumulatedHours = previous + input.hours;
  const recorded: SkillTierEvent = {
    type: 'SkillTierPracticeRecorded',
    residentId: input.residentId,
    industryTag: input.industryTag,
    hours: input.hours,
    accumulatedHours,
    at: input.at,
  };
  let next = applySkillTierEvent(input.ledger, recorded);
  let events: SkillTierEvent[] = [recorded];
  const grants: SkillTierLevel[] = [];
  if (effectiveHeldTier(next, input.residentId, input.industryTag, input.at) === undefined)
    grants.push('general');
  for (const [index, threshold] of input.ledger.policy.practiceHoursToTier.entries())
    if (accumulatedHours >= threshold) {
      const tier = nextTier(index + 1);
      if (tier !== undefined) grants.push(tier);
    }
  for (const tier of grants) {
    const held = effectiveHeldTier(next, input.residentId, input.industryTag, input.at);
    if (held !== undefined && skillTierRank(held) >= skillTierRank(tier)) continue;
    const grant = qualificationGrant(next, {
      residentId: input.residentId,
      industryTag: input.industryTag,
      tier,
      origin: 'practice',
      evidence: { kind: 'practice', hours: accumulatedHours },
      at: input.at,
    });
    if (!grant.accepted) return grant;
    next = grant.next;
    events = [...events, ...grant.events];
  }
  return { accepted: true, events, next };
}

function qualificationGrant(
  ledger: SkillTierLedger,
  input: {
    readonly residentId: string;
    readonly industryTag: string;
    readonly tier: SkillTierLevel;
    readonly origin: QualificationOriginKind;
    readonly evidence: SkillTierEvidence;
    readonly at: number;
    readonly requireUpgrade?: boolean;
  },
): SkillTierDecision {
  if (!isName(input.residentId)) return refuse('skill-tier:invalid-resident');
  if (!isName(input.industryTag)) return refuse('skill-tier:invalid-tag');
  if (!tagKnown(ledger.policy, input.industryTag))
    return refuse(`skill-tier:unknown-industry:${input.industryTag}`);
  if (!(SKILL_TIER_LEVELS as readonly unknown[]).includes(input.tier))
    return refuse(`skill-tier:invalid-tier:${String(input.tier)}`);
  if (!(QUALIFICATION_ORIGINS as readonly unknown[]).includes(input.origin))
    return refuse(`skill-tier:invalid-origin:${String(input.origin)}`);
  if (!isTime(input.at)) return refuse('skill-tier:invalid-time');
  try {
    assertSkillTierEvidence(input.evidence);
  } catch (error) {
    return invalid(error);
  }
  if (input.evidence.kind !== input.origin)
    return refuse(`skill-tier:evidence-mismatch:${input.evidence.kind}:${input.origin}`);
  const held = effectiveHeldTier(ledger, input.residentId, input.industryTag, input.at);
  if (
    input.requireUpgrade !== false &&
    held !== undefined &&
    skillTierRank(held) >= skillTierRank(input.tier)
  )
    return refuse('skill-tier:not-an-upgrade');
  const qualification: SkillTierQualificationFact = {
    version: SKILL_TIERS_VERSION,
    residentId: input.residentId,
    industryTag: input.industryTag,
    tier: input.tier,
    origin: input.origin,
    earnedAt: input.at,
  };
  try {
    assertSkillTierQualificationFact(qualification);
  } catch (error) {
    return invalid(error);
  }
  const event: SkillTierEvent = {
    type: 'SkillTierQualificationGranted',
    qualification,
    evidence: structuredClone(input.evidence),
  };
  return { accepted: true, events: [event], next: applySkillTierEvent(ledger, event) };
}

/**
 * A short training process given by a holder whose own tier covers the target. The trainee must
 * not already hold the target or a higher tier; a trainer cannot train themselves.
 */
export function decideTraining(input: {
  readonly ledger: SkillTierLedger;
  readonly trainerId: string;
  readonly traineeId: string;
  readonly industryTag: string;
  readonly tier: SkillTierLevel;
  readonly at: number;
  readonly sessionId?: string;
}): SkillTierDecision {
  if (!isName(input.trainerId)) return refuse('skill-tier:invalid-trainer');
  if (!isName(input.traineeId)) return refuse('skill-tier:invalid-trainee');
  if (input.trainerId === input.traineeId) return refuse('skill-tier:trainer-is-trainee');
  const trainer = effectiveHeldTier(input.ledger, input.trainerId, input.industryTag, input.at);
  if (trainer === undefined || !skillTierCovers(trainer, input.tier))
    return refuse('skill-tier:trainer-not-qualified');
  return qualificationGrant(input.ledger, {
    residentId: input.traineeId,
    industryTag: input.industryTag,
    tier: input.tier,
    origin: 'training',
    evidence: {
      kind: 'training',
      trainerId: input.trainerId,
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    },
    at: input.at,
  });
}

/** A passed exam grants the tier; a failed exam is a refusal, never a silent lower tier. */
export function decideExam(input: {
  readonly ledger: SkillTierLedger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierLevel;
  readonly examId: string;
  readonly passed: boolean;
  readonly at: number;
  readonly score?: number;
}): SkillTierDecision {
  if (!input.passed) return refuse('skill-tier:exam-not-passed');
  return qualificationGrant(input.ledger, {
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
}

/** An education credential granted by the education authority. */
export function decideEducation(input: {
  readonly ledger: SkillTierLedger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierLevel;
  readonly credentialId: string;
  readonly institutionId?: string;
  readonly at: number;
}): SkillTierDecision {
  return qualificationGrant(input.ledger, {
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
}

/**
 * Revoke one earned tier explicitly. Revocation is the only way down; a higher tier earned
 * separately stays in force, so the effective tier is always recomputed from surviving facts.
 */
export function decideRevokeQualification(input: {
  readonly ledger: SkillTierLedger;
  readonly residentId: string;
  readonly industryTag: string;
  readonly tier: SkillTierLevel;
  readonly reason: string;
  readonly at: number;
}): SkillTierDecision {
  if (!isName(input.residentId)) return refuse('skill-tier:invalid-resident');
  if (!isName(input.industryTag)) return refuse('skill-tier:invalid-tag');
  if (!tagKnown(input.ledger.policy, input.industryTag))
    return refuse(`skill-tier:unknown-industry:${input.industryTag}`);
  if (!(SKILL_TIER_LEVELS as readonly unknown[]).includes(input.tier))
    return refuse(`skill-tier:invalid-tier:${String(input.tier)}`);
  if (!isName(input.reason)) return refuse('skill-tier:invalid-reason');
  if (!isTime(input.at)) return refuse('skill-tier:invalid-time');
  const hasFact = input.ledger.qualifications.some(
    (fact) =>
      fact.residentId === input.residentId &&
      fact.industryTag === input.industryTag &&
      fact.tier === input.tier &&
      fact.earnedAt <= input.at &&
      !factRevoked(input.ledger.revocations, fact, input.at),
  );
  if (!hasFact) return refuse('skill-tier:no-such-qualification');
  const revocation: QualificationRevocationFact = {
    version: SKILL_TIERS_VERSION,
    residentId: input.residentId,
    industryTag: input.industryTag,
    tier: input.tier,
    revokedAt: input.at,
    reason: input.reason,
  };
  try {
    assertQualificationRevocationFact(revocation);
  } catch (error) {
    return invalid(error);
  }
  const event: SkillTierEvent = {
    type: 'SkillTierQualificationRevoked',
    revocation,
  };
  return { accepted: true, events: [event], next: applySkillTierEvent(input.ledger, event) };
}

/**
 * Apply one qualification fact. The applier validates what it records and folds it; it never
 * decides whether a person should have earned the tier.
 */
export function applySkillTierEvent(
  ledger: SkillTierLedger,
  event: SkillTierEvent,
): SkillTierLedger {
  if (!isRecord(event)) throw new Error('invalid-skill-tier-event:shape');
  if (event.type === 'SkillTierPracticeRecorded') {
    if (!isName(event.residentId) || !isName(event.industryTag))
      throw new Error('invalid-skill-tier-event:practice-identity');
    if (!isPositive(event.hours)) throw new Error('invalid-skill-tier-event:practice-hours');
    if (!isTime(event.at) || !isPositive(event.accumulatedHours))
      throw new Error('invalid-skill-tier-event:practice-time');
    const key = practiceKey(event.residentId, event.industryTag);
    const previous = ledger.practiceHours[key] ?? 0;
    if (Math.abs(previous + event.hours - event.accumulatedHours) > 1e-9)
      throw new Error('invalid-skill-tier-event:practice-total');
    return {
      ...ledger,
      practiceHours: { ...ledger.practiceHours, [key]: event.accumulatedHours },
    };
  }
  if (event.type === 'SkillTierQualificationGranted') {
    try {
      assertSkillTierQualificationFact(event.qualification);
      assertSkillTierEvidence(event.evidence);
    } catch (error) {
      throw new Error(
        `invalid-skill-tier-event:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (event.evidence.kind !== event.qualification.origin)
      throw new Error('invalid-skill-tier-event:evidence-mismatch');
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
      throw new Error('invalid-skill-tier-event:duplicate-qualification');
    return {
      ...ledger,
      qualifications: [...ledger.qualifications, structuredClone(event.qualification)],
    };
  }
  if (event.type === 'SkillTierQualificationRevoked') {
    try {
      assertQualificationRevocationFact(event.revocation);
    } catch (error) {
      throw new Error(
        `invalid-skill-tier-event:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const revocation = event.revocation;
    const hasFact = ledger.qualifications.some(
      (fact) =>
        fact.residentId === revocation.residentId &&
        fact.industryTag === revocation.industryTag &&
        fact.tier === revocation.tier &&
        fact.earnedAt <= revocation.revokedAt,
    );
    if (!hasFact) throw new Error('invalid-skill-tier-event:revocation-without-qualification');
    return { ...ledger, revocations: [...ledger.revocations, structuredClone(revocation)] };
  }
  throw new Error(`invalid-skill-tier-event:type:${String((event as { type?: unknown }).type)}`);
}

/** True when the event is one of this mechanism's facts. */
export function isSkillTierEvent(event: { readonly type: string }): event is SkillTierEvent {
  return (
    event.type === 'SkillTierPracticeRecorded' ||
    event.type === 'SkillTierQualificationGranted' ||
    event.type === 'SkillTierQualificationRevoked'
  );
}
