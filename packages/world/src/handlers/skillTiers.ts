/**
 * `skill-tiers-v1` world handler (W1 Track C): the application edge around the pure qualification
 * register. It parses one command, delegates every rule to `@aivilization/society`, and exposes the
 * real query port a process session uses to ask "which tier does this person hold for this tag".
 *
 * It decides nothing about qualifications itself; a wage table is never consulted (RFC §4 D2).
 */
import {
  applySkillTierEvent,
  decideEducation,
  decideExam,
  decideRecordPractice,
  decideRevokeQualification,
  decideTraining,
  effectiveHeldTier,
  type SkillTierEvent,
  type SkillTierLedger,
  type SkillTierLevel,
} from '@aivilization/society';
import type { ProcessQualificationPort } from './productionProcess';

export type SkillTierCommand = {
  readonly id: string;
  readonly issuedAt: number;
  readonly payload: unknown;
};

export type SkillTierHandlerResult =
  | {
      readonly accepted: true;
      readonly events: readonly SkillTierEvent[];
      readonly next: SkillTierLedger;
    }
  | { readonly accepted: false; readonly reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTier = (value: unknown): value is SkillTierLevel =>
  value === 'general' || value === 'skilled' || value === 'professional';

const refuse = (reason: string): SkillTierHandlerResult => ({ accepted: false, reason });

function requireNames(
  payload: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) if (!isName(payload[key])) return `skill-tier:${key}`;
  return undefined;
}

/**
 * Earning is one command family with four auditable routes: practice hours, a training process
 * given by a qualified holder, a passed exam and an education credential.
 */
export function handleAgentEarnQualificationCommand(input: {
  readonly command: SkillTierCommand;
  readonly ledger: SkillTierLedger;
}): SkillTierHandlerResult {
  const payload = input.command.payload;
  if (!isRecord(payload)) return refuse('skill-tier:shape');
  const kind = payload.kind;
  const at = input.command.issuedAt;
  if (kind === 'practice') {
    const bad = requireNames(payload, ['residentId', 'industryTag']);
    if (bad !== undefined) return refuse(bad);
    if (typeof payload.hours !== 'number') return refuse('skill-tier:hours');
    return decideRecordPractice({
      ledger: input.ledger,
      residentId: payload.residentId as string,
      industryTag: payload.industryTag as string,
      hours: payload.hours,
      at,
    });
  }
  if (kind === 'training') {
    const bad = requireNames(payload, ['trainerId', 'traineeId', 'industryTag']);
    if (bad !== undefined) return refuse(bad);
    if (!isTier(payload.tier)) return refuse('skill-tier:tier');
    if (payload.sessionId !== undefined && !isName(payload.sessionId))
      return refuse('skill-tier:sessionId');
    return decideTraining({
      ledger: input.ledger,
      trainerId: payload.trainerId as string,
      traineeId: payload.traineeId as string,
      industryTag: payload.industryTag as string,
      tier: payload.tier,
      at,
      ...(payload.sessionId === undefined ? {} : { sessionId: payload.sessionId }),
    });
  }
  if (kind === 'exam') {
    const bad = requireNames(payload, ['residentId', 'industryTag', 'examId']);
    if (bad !== undefined) return refuse(bad);
    if (!isTier(payload.tier)) return refuse('skill-tier:tier');
    if (typeof payload.passed !== 'boolean') return refuse('skill-tier:passed');
    if (payload.score !== undefined && typeof payload.score !== 'number')
      return refuse('skill-tier:score');
    return decideExam({
      ledger: input.ledger,
      residentId: payload.residentId as string,
      industryTag: payload.industryTag as string,
      tier: payload.tier,
      examId: payload.examId as string,
      passed: payload.passed,
      at,
      ...(payload.score === undefined ? {} : { score: payload.score }),
    });
  }
  if (kind === 'education') {
    const bad = requireNames(payload, ['residentId', 'industryTag', 'credentialId']);
    if (bad !== undefined) return refuse(bad);
    if (!isTier(payload.tier)) return refuse('skill-tier:tier');
    if (payload.institutionId !== undefined && !isName(payload.institutionId))
      return refuse('skill-tier:institutionId');
    return decideEducation({
      ledger: input.ledger,
      residentId: payload.residentId as string,
      industryTag: payload.industryTag as string,
      tier: payload.tier,
      credentialId: payload.credentialId as string,
      at,
      ...(payload.institutionId === undefined ? {} : { institutionId: payload.institutionId }),
    });
  }
  return refuse(`skill-tier:unknown-kind:${String(kind)}`);
}

/** An explicit revocation; the only route down. */
export function handleAgentRevokeQualificationCommand(input: {
  readonly command: SkillTierCommand;
  readonly ledger: SkillTierLedger;
}): SkillTierHandlerResult {
  const payload = input.command.payload;
  if (!isRecord(payload)) return refuse('skill-tier:shape');
  const bad = requireNames(payload, ['residentId', 'industryTag', 'reason']);
  if (bad !== undefined) return refuse(bad);
  if (!isTier(payload.tier)) return refuse('skill-tier:tier');
  return decideRevokeQualification({
    ledger: input.ledger,
    residentId: payload.residentId as string,
    industryTag: payload.industryTag as string,
    tier: payload.tier,
    reason: payload.reason as string,
    at: input.command.issuedAt,
  });
}

/** One simulated hour in milliseconds; practice converts recorded work time into hours. */
export const PRACTICE_MS_PER_HOUR = 3_600_000;

/** The real qualification port: a process session asks this for a tier and never reads the ledger
 * shape. `undefined` means the person holds no fact for the tag.
 */
export function qualificationPortForLedger(ledger: SkillTierLedger): ProcessQualificationPort {
  return { tierFor: (actorId, industryTag) => effectiveHeldTier(ledger, actorId, industryTag) };
}

/**
 * Record practice from a completed work session: the session's committed work time is the
 * evidence, so hours accumulate from facts rather than from a resident's claim.
 */
export function handleProcessPracticeCommand(input: {
  readonly ledger: SkillTierLedger;
  readonly actorId: string;
  readonly industryTag: string;
  readonly workMs: number;
  readonly at: number;
}): SkillTierHandlerResult {
  if (!Number.isFinite(input.workMs) || input.workMs <= 0)
    return refuse('skill-tier:invalid-work-time');
  return decideRecordPractice({
    ledger: input.ledger,
    residentId: input.actorId,
    industryTag: input.industryTag,
    hours: input.workMs / PRACTICE_MS_PER_HOUR,
    at: input.at,
  });
}

/** Fold the qualification facts one command committed; replay and a live handler share one path. */
export function applyCommittedSkillTierEvents(
  ledger: SkillTierLedger,
  events: readonly SkillTierEvent[],
): SkillTierLedger {
  return events.reduce(applySkillTierEvent, ledger);
}
