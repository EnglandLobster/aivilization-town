/**
 * The `credit-guarantee-v1` mechanism (W2a Track H, RFC §4 D14).
 *
 * A guarantee is a third party's agreed obligation on a loan. On breach, recourse takes only the
 * guarantor's existing balance, never more than the agreed cap, and real balances move so the
 * circulating total is unchanged. A guarantor who cannot pay in full passes the shortfall to the
 * guarantee they themselves gave as debtor — a real multi-hop chain, with cycles refused.
 *
 * Visibility is per contract, not per person: only a party to that contract may see it. A guarantor
 * sees whom they guaranteed, never whom the debtor guaranteed in turn or anyone's second layer.
 *
 * Pure: no I/O, no wall clock, no randomness.
 */
import { assertGuaranteeTerms, canViewGuarantee, type GuaranteeTerms } from '../guarantee';

/** One committed recourse step: money actually moved from a guarantor's existing balance. */
export type GuaranteeRecourseRecord = {
  readonly guaranteeId: string;
  readonly contractId: string;
  readonly debtorId: string;
  readonly guarantorId: string;
  readonly creditorId: string;
  readonly amount: number;
  readonly at: number;
};

/** The guarantees a town has committed and every recourse it has taken. */
export type GuaranteeLedger = {
  readonly guarantees: Readonly<Record<string, GuaranteeTerms>>;
  readonly recourses: readonly GuaranteeRecourseRecord[];
};

export type GuaranteeDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const refuse = (reason: string): { readonly accepted: false; readonly reason: string } => ({
  accepted: false,
  reason,
});

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const EPSILON = 1e-9;

/** A founding ledger from the definition's guarantee clauses. */
export function createGuaranteeLedger(guarantees: readonly GuaranteeTerms[] = []): GuaranteeLedger {
  let ledger: GuaranteeLedger = { guarantees: {}, recourses: [] };
  for (const terms of guarantees) ledger = registerGuarantee(ledger, terms);
  return ledger;
}

/** Commit one guarantee. Only the party's agreed cap is stored; nothing moves yet. */
export function registerGuarantee(ledger: GuaranteeLedger, terms: GuaranteeTerms): GuaranteeLedger {
  assertGuaranteeTerms(terms);
  if (ledger.guarantees[terms.guaranteeId] !== undefined)
    throw new Error(`guarantee:duplicate:${terms.guaranteeId}`);
  return {
    ...ledger,
    guarantees: { ...ledger.guarantees, [terms.guaranteeId]: structuredClone(terms) },
  };
}

/** The guarantee as visible to one viewer; `undefined` when the viewer is not a party. */
export function guaranteeVisibleTo(
  ledger: GuaranteeLedger,
  guaranteeId: string,
  viewerId: string,
): GuaranteeTerms | undefined {
  const terms = ledger.guarantees[guaranteeId];
  if (terms === undefined) return undefined;
  return canViewGuarantee(terms, viewerId) ? terms : undefined;
}

/**
 * Every guarantee the viewer is a party to. This is the whole visibility rule: the debtor, the
 * creditor and that contract's guarantor only. It deliberately never returns a guarantee reached
 * through the viewer's counterparties' other contracts.
 */
export function guaranteesVisibleTo(
  ledger: GuaranteeLedger,
  viewerId: string,
): readonly GuaranteeTerms[] {
  return Object.values(ledger.guarantees)
    .filter((terms) => canViewGuarantee(terms, viewerId))
    .sort((left, right) =>
      left.guaranteeId < right.guaranteeId ? -1 : left.guaranteeId > right.guaranteeId ? 1 : 0,
    );
}

/** Every guarantee the viewer gave as guarantor, and only those. */
export function guaranteesGuaranteedBy(
  ledger: GuaranteeLedger,
  guarantorId: string,
): readonly GuaranteeTerms[] {
  return Object.values(ledger.guarantees)
    .filter((terms) => terms.guarantorId === guarantorId)
    .sort((left, right) =>
      left.guaranteeId < right.guaranteeId ? -1 : left.guaranteeId > right.guaranteeId ? 1 : 0,
    );
}

/** The cap still available on one guarantee after earlier recourses. */
export function guaranteeCapRemaining(ledger: GuaranteeLedger, guaranteeId: string): number {
  const terms = ledger.guarantees[guaranteeId];
  if (terms === undefined) return 0;
  const taken = ledger.recourses
    .filter((record) => record.guaranteeId === guaranteeId)
    .reduce((sum, record) => sum + record.amount, 0);
  return Math.max(0, terms.maxAmount - taken);
}

export type GuaranteeRecourseResolution = {
  readonly steps: readonly GuaranteeRecourseRecord[];
  /** The part no guarantor in the chain could cover from existing balances. */
  readonly unpayable: number;
};

/**
 * Resolve recourse for one defaulted contract. Each hop takes at most the guarantor's existing
 * balance and the guarantee's remaining cap; a shortfall continues to a guarantee where the
 * current guarantor is the debtor. A guarantee already visited stops the walk, so cycles end.
 */
export function resolveGuaranteeRecourse(input: {
  readonly ledger: GuaranteeLedger;
  readonly guaranteeId: string;
  readonly amount: number;
  readonly at: number;
  /** Current balances keyed by account owner; the caller sees them unchanged. */
  readonly balances: Readonly<Record<string, number>>;
}): GuaranteeDecision<GuaranteeRecourseResolution> {
  const first = input.ledger.guarantees[input.guaranteeId];
  if (first === undefined) return refuse(`guarantee:unknown:${input.guaranteeId}`);
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    return refuse('guarantee:invalid-amount');
  if (!Number.isSafeInteger(input.at) || input.at < 0) return refuse('guarantee:invalid-at');

  const balances: Record<string, number> = { ...input.balances };
  const capUsed: Record<string, number> = {};
  const takenOn = (guaranteeId: string): number => {
    const fromLedger = input.ledger.recourses
      .filter((record) => record.guaranteeId === guaranteeId)
      .reduce((sum, record) => sum + record.amount, 0);
    return fromLedger + (capUsed[guaranteeId] ?? 0);
  };
  const capOf = (guaranteeId: string): number => {
    const terms = input.ledger.guarantees[guaranteeId];
    return terms === undefined ? 0 : Math.max(0, terms.maxAmount - takenOn(guaranteeId));
  };

  let remaining = input.amount;
  const visited = new Set<string>();
  const steps: GuaranteeRecourseRecord[] = [];
  let current: GuaranteeTerms | undefined = first;
  while (current !== undefined && remaining > EPSILON) {
    if (visited.has(current.guaranteeId)) break;
    visited.add(current.guaranteeId);
    const available = Math.max(0, balances[current.guarantorId] ?? 0);
    const pay = Math.min(remaining, available, capOf(current.guaranteeId));
    if (pay > EPSILON) {
      balances[current.guarantorId] = available - pay;
      capUsed[current.guaranteeId] = (capUsed[current.guaranteeId] ?? 0) + pay;
      remaining -= pay;
      steps.push({
        guaranteeId: current.guaranteeId,
        contractId: current.contractId,
        debtorId: current.debtorId,
        guarantorId: current.guarantorId,
        creditorId: current.creditorId,
        amount: pay,
        at: input.at,
      });
    }
    if (remaining <= EPSILON) break;
    const guarantor: string = current.guarantorId;
    current = Object.values(input.ledger.guarantees)
      .filter(
        (candidate) =>
          candidate.debtorId === guarantor &&
          !visited.has(candidate.guaranteeId) &&
          capOf(candidate.guaranteeId) > EPSILON,
      )
      .sort((left, right) =>
        left.guaranteeId < right.guaranteeId ? -1 : left.guaranteeId > right.guaranteeId ? 1 : 0,
      )[0];
  }
  return {
    accepted: true,
    value: { steps, unpayable: Math.max(0, remaining) },
  };
}

/** Fold one recourse fact; the shares are validated against the guarantee's cap. */
export function applyGuaranteeRecourse(
  ledger: GuaranteeLedger,
  record: GuaranteeRecourseRecord,
): GuaranteeLedger {
  const terms = ledger.guarantees[record.guaranteeId];
  if (terms === undefined) throw new Error(`guarantee:unknown:${record.guaranteeId}`);
  if (!isName(record.debtorId) || !isName(record.guarantorId) || !isName(record.creditorId))
    throw new Error('guarantee:invalid-recourse-party');
  if (record.debtorId !== terms.debtorId || record.guarantorId !== terms.guarantorId)
    throw new Error('guarantee:recourse-party-mismatch');
  if (!Number.isFinite(record.amount) || record.amount <= 0)
    throw new Error('guarantee:invalid-recourse-amount');
  if (record.amount - guaranteeCapRemaining(ledger, record.guaranteeId) > EPSILON)
    throw new Error('guarantee:recourse-above-cap');
  if (!Number.isSafeInteger(record.at) || record.at < 0)
    throw new Error('guarantee:invalid-recourse-at');
  return { ...ledger, recourses: [...ledger.recourses, { ...record }] };
}
