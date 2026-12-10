/**
 * `restrictive-covenants-v1`: the covenant register and its decisions (RFC W3 §4 D8).
 *
 * A covenant is a clause both parties agreed to. `partyIds[0]` is the restricted party (the one who
 * promises not to compete, disclose or deal elsewhere) and `partyIds[1]` the beneficiary, who pays
 * the agreed consideration. The register never blocks a breach: a breach is a fact either party may
 * record, with the committed facts it rests on. Relief exists only as a decision by the adjudicator
 * both parties named, or by a sitting judge who is not a party, and only up to the damages cap the
 * restricted party agreed to. The code never computes a penalty, counts breaches or punishes.
 */
import {
  assertRestrictiveCovenant,
  type RestrictiveCovenant,
  type RestrictiveCovenantTerms,
} from './covenants';
import type { CustodyDecision } from './custodyLedger';

const MONTH_MS = 30 * 86_400_000;

export type CovenantBreach = {
  readonly breachId: string;
  readonly recordedBy: string;
  readonly factRefs: readonly string[];
  readonly at: number;
};

export type CovenantAward = {
  readonly awardId: string;
  readonly breachId: string;
  readonly decidedBy: string;
  readonly amount: number;
  readonly at: number;
  /** Paid into custody at the decision and out to the beneficiary at enforcement. */
  readonly enforcedAt?: number;
};

export type CovenantRecord = {
  readonly covenant: RestrictiveCovenant;
  readonly adjudicatorId: string;
  /** The most the restricted party agreed an adjudicator may award in total. */
  readonly damagesCap: number;
  /** The consideration the beneficiary paid the restricted party at registration. */
  readonly consideration: number;
  readonly breaches: readonly CovenantBreach[];
  readonly awards: readonly CovenantAward[];
};

export type CovenantRegister = Readonly<Record<string, CovenantRecord>>;

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Whole months of a term, rounded up: the consideration is paid for every started month. */
export function covenantMonths(termMs: number): number {
  return Math.max(1, Math.ceil(termMs / MONTH_MS));
}

/** The consideration a covenant carries: a non-compete pays every month of its term. */
export function covenantConsideration(covenant: RestrictiveCovenant): number {
  return covenant.kind === 'non-compete'
    ? (covenant.compensationPerMonth ?? 0) * covenantMonths(covenant.termMs)
    : 0;
}

/** True while the covenant's term runs. */
export function covenantActive(covenant: RestrictiveCovenant, at: number): boolean {
  return at >= covenant.agreedAt && at < covenant.agreedAt + covenant.termMs;
}

/** Register a covenant both parties consented to; the shape and the definition caps are checked. */
export function registerCovenant(
  register: CovenantRegister,
  input: {
    readonly covenant: RestrictiveCovenant;
    readonly terms: RestrictiveCovenantTerms;
    readonly adjudicatorId: string;
    readonly damagesCap: number;
  },
): CustodyDecision<CovenantRecord> {
  try {
    assertRestrictiveCovenant(input.covenant, input.terms);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'invalid-restrictive-covenant';
    return no(message.replace(/^invalid-restrictive-covenant:/, ''));
  }
  if (register[input.covenant.covenantId] !== undefined) return no('duplicate');
  if (!isName(input.adjudicatorId) || input.covenant.partyIds.includes(input.adjudicatorId))
    return no('adjudicator-must-be-a-third-party');
  if (!isAmount(input.damagesCap)) return no('damages-cap');
  return ok({
    covenant: input.covenant,
    adjudicatorId: input.adjudicatorId,
    damagesCap: input.damagesCap,
    consideration: covenantConsideration(input.covenant),
    breaches: [],
    awards: [],
  });
}

/** Record a breach as a fact. Either party may; the register never stops the act itself. */
export function recordCovenantBreach(
  register: CovenantRegister,
  input: {
    readonly covenantId: string;
    readonly breachId: string;
    readonly recordedBy: string;
    readonly factRefs: readonly string[];
    readonly at: number;
  },
): CustodyDecision<CovenantBreach> {
  const record = register[input.covenantId];
  if (record === undefined) return no('unknown');
  if (!record.covenant.partyIds.includes(input.recordedBy)) return no('not-a-party');
  if (!covenantActive(record.covenant, input.at)) return no('not-in-term');
  if (input.factRefs.length === 0 || !input.factRefs.every(isName)) return no('fact-refs');
  if (record.breaches.some((breach) => breach.breachId === input.breachId))
    return no('duplicate-breach');
  return ok({
    breachId: input.breachId,
    recordedBy: input.recordedBy,
    factRefs: [...input.factRefs],
    at: input.at,
  });
}

/**
 * Decide relief for one recorded breach: the named adjudicator, or a sitting judge who is not a
 * party, awards an amount inside the remaining agreed cap. One award per breach.
 */
export function decideCovenantRelief(
  register: CovenantRegister,
  input: {
    readonly covenantId: string;
    readonly breachId: string;
    readonly awardId: string;
    readonly decidedBy: string;
    readonly isSittingJudge: boolean;
    readonly amount: number;
    readonly payerBalance: number;
    readonly at: number;
  },
): CustodyDecision<CovenantAward> {
  const record = register[input.covenantId];
  if (record === undefined) return no('unknown');
  const party = record.covenant.partyIds.includes(input.decidedBy);
  if (party || (input.decidedBy !== record.adjudicatorId && !input.isSittingJudge))
    return no('not-the-adjudicator');
  if (!record.breaches.some((breach) => breach.breachId === input.breachId))
    return no('unknown-breach');
  if (record.awards.some((award) => award.breachId === input.breachId))
    return no('breach-already-decided');
  if (!(typeof input.amount === 'number' && Number.isFinite(input.amount) && input.amount > 0))
    return no('amount');
  const awarded = record.awards.reduce((sum, award) => sum + award.amount, 0);
  if (awarded + input.amount > record.damagesCap + 1e-9) return no('above-agreed-cap');
  if (input.payerBalance + 1e-9 < input.amount) return no('payer-insufficient-funds');
  return ok({
    awardId: input.awardId,
    breachId: input.breachId,
    decidedBy: input.decidedBy,
    amount: input.amount,
    at: input.at,
  });
}
