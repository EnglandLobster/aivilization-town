/**
 * What the level above lends a town whose treasury is empty, so that doctors, teachers, buses and
 * the water and power works go on (保工资、保运转、保基本民生): the county moves the town part of the
 * grant that is still to come (`superior-advance-v1`). It is a debt without interest, held back from
 * later grants a part a day, and no more than so many days' grants. It is for what must be paid
 * every day and nothing else: as much of the treasury as the town owes is not there for what whoever
 * governs decides to spend (`freeTreasuryCents`). What they spent stays spent.
 */
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
  type SuperiorAdvanceTerms,
} from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export type SuperiorAdvanceSettledPayload = {
  readonly at: number;
  /** Lent to the town, or held back from its grant. */
  readonly change: 'lent' | 'held-back';
  readonly amount: number;
  /** What the town owes after it. */
  readonly owedCents: number;
  readonly transaction: AccountingTransaction;
};
export type SuperiorAdvanceState = {
  readonly owedCents: number;
  /** When a part was last held back. */
  readonly heldBackAt?: number;
};

type WithAdvance = WorldProjection & { readonly superiorAdvance?: SuperiorAdvanceState };
const NOTHING_OWED: SuperiorAdvanceState = { owedCents: 0 };
export const superiorAdvanceOf = (w: WorldProjection): SuperiorAdvanceState =>
  (w as WithAdvance).superiorAdvance ?? NOTHING_OWED;

/** What of the treasury may go to what somebody decides on: all but what was lent for the rest. */
export const freeTreasuryCents = (w: WorldProjection): number =>
  Math.max(0, (w.treasury ?? 0) - superiorAdvanceOf(w).owedCents);

const DAY_MS = 86_400_000;

/**
 * What passes between the town and the level above now. Lent: when the treasury does not reach for a
 * day of what must be paid, enough for two. Held back: once a day, while more than that is left.
 */
export function decideSuperiorAdvance(input: {
  readonly projection: WorldProjection;
  readonly terms: SuperiorAdvanceTerms;
  /** A day's grant. */
  readonly grantCents: number;
  /** What must be paid in a day, as the last days went. */
  readonly neededCents: number;
  readonly transactionId: string;
}): SuperiorAdvanceSettledPayload | undefined {
  const { projection, terms, grantCents, transactionId } = input;
  const at = projection.clock.now;
  const treasury = Math.floor(projection.treasury ?? 0);
  const needed = Math.ceil(input.neededCents);
  const { owedCents, heldBackAt } = superiorAdvanceOf(projection);
  const town = economicAccount('treasury', 'public-treasury');
  const above = economicAccount('external', 'superior-government');
  if (treasury < needed) {
    const amount = Math.min(2 * needed - treasury, terms.mostGrantDays * grantCents - owedCents);
    if (amount <= 0) return undefined;
    return {
      at,
      change: 'lent',
      amount,
      owedCents: owedCents + amount,
      transaction: createMoneyTransfer({
        transactionId,
        reason: 'superior-advance-transfer',
        from: above,
        to: town,
        amount,
      }),
    };
  }
  const today = Math.floor(at / DAY_MS);
  if (owedCents <= 0 || (heldBackAt !== undefined && Math.floor(heldBackAt / DAY_MS) >= today))
    return undefined;
  const amount = Math.min(
    owedCents,
    Math.floor((grantCents * terms.heldBackBps) / 10_000),
    treasury - needed,
  );
  if (amount <= 0) return undefined;
  return {
    at,
    change: 'held-back',
    amount,
    owedCents: owedCents - amount,
    transaction: createMoneyTransfer({
      transactionId,
      reason: 'superior-advance-transfer-back',
      from: town,
      to: above,
      amount,
    }),
  };
}

export function applySuperiorAdvanceSettled(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'SuperiorAdvanceSettled') return undefined;
  const { at, change, amount, owedCents, transaction } = event.payload;
  const before = superiorAdvanceOf(projection);
  const delta = change === 'lent' ? amount : -amount;
  if (!(amount > 0) || owedCents !== before.owedCents + delta || owedCents < 0)
    throw new Error('superior-advance-amounts');
  assertMoneySupplyDelta({ transaction, moneySupplyDelta: delta });
  const treasury = (projection.treasury ?? 0) + delta;
  if (treasury < 0) throw new Error('superior-advance-treasury-short');
  return {
    ...projection,
    treasury,
    moneySupply: projection.moneySupply + delta,
    superiorAdvance: {
      ...before,
      owedCents,
      ...(change === 'held-back' ? { heldBackAt: at } : {}),
    },
  } as WithAdvance;
}

registerWorldEventApplier(applySuperiorAdvanceSettled);
