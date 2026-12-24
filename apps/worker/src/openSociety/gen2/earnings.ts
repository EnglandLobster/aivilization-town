import type { WorldEvent } from '@aivilization/world';
import { accountingTransactions } from '../moneyTrace';
import type { OpenSocietyManifest } from '../types';

/**
 * The gen2 application state: each resident's own earnings by simulated day, folded from the
 * committed money movements (the same balanced transactions the money trace reads). A resident's
 * earnings are what reaches their own account from someone else: wages, sales, transfers and
 * pensions. Credit (a loan's principal, a repayment received), their own savings moving
 * (also what they bring when they come from another town) and refunds are not earnings. Present only in a town whose definition carries `gen2.stakes` or
 * `gen2.mood`, so every other town's state bytes are unchanged.
 *
 * Read by the stakes ledger and mood v2 (relative income against one's own reference): never by a
 * rule that decides an act.
 */
export const GEN2_EARNINGS_DAYS = 8;
const DAY_MS = 86_400_000;
const NOT_EARNINGS =
  /(loan|deposit|withdraw|escrow|refund|principal|collateral|pledge|reserve|savings)/iu;

export type ResidentEarningsDay = { readonly day: number; readonly amount: number };

export type OpenSocietyGen2State = {
  /** By resident: the last `GEN2_EARNINGS_DAYS` days with earnings, oldest first. */
  readonly earnings: Readonly<Record<string, readonly ResidentEarningsDay[]>>;
  /** By resident: latest instant they received public relief or safety-net subsidy. */
  readonly lastReliefAt?: Readonly<Record<string, number>>;
  /** By resident: latest instant they suffered a committed work/fire injury loss. */
  readonly lastInjuryAt?: Readonly<Record<string, number>>;
};

export function gen2StateEnabled(manifest: Pick<OpenSocietyManifest, 'townDefinition'>): boolean {
  const gen2 = manifest.townDefinition?.gen2;
  return gen2?.stakes !== undefined || gen2?.mood !== undefined;
}

export function initialGen2State(
  manifest: Pick<OpenSocietyManifest, 'townDefinition'>,
): OpenSocietyGen2State | undefined {
  return gen2StateEnabled(manifest) ? { earnings: {} } : undefined;
}

/** One committed world event folded into the earnings. */
export function applyGen2StateEvent(
  state: OpenSocietyGen2State,
  event: WorldEvent,
): OpenSocietyGen2State {
  // What somebody has on them when they get off the bus was theirs before.
  if (event.type === 'ResidentArrivedFromTown') return state;
  let earnings: Record<string, readonly ResidentEarningsDay[]> | undefined;
  const day = Math.floor(event.occurredAt / DAY_MS);
  for (const transaction of accountingTransactions(event.payload)) {
    if (NOT_EARNINGS.test(transaction.reason)) continue;
    const net = new Map<string, number>();
    for (const entry of transaction.entries)
      if (entry.account.sector === 'agent' && entry.account.accountId.startsWith('agent:')) {
        const id = entry.account.accountId.slice('agent:'.length);
        net.set(id, (net.get(id) ?? 0) + entry.amount);
      }
    for (const [residentId, amount] of net) {
      if (!(amount > 1e-9)) continue;
      earnings ??= { ...state.earnings };
      const days = earnings[residentId] ?? [];
      const last = days.at(-1);
      const next =
        last !== undefined && last.day === day
          ? [...days.slice(0, -1), { day, amount: last.amount + amount }]
          : [...days, { day, amount }];
      earnings[residentId] = next.filter((entry) => entry.day > day - GEN2_EARNINGS_DAYS);
    }
  }
  let lastReliefAt: Record<string, number> | undefined;
  let lastInjuryAt: Record<string, number> | undefined;
  if (event.type === 'PublicReliefSettled') {
    for (const payment of event.payload.settlement.payments) {
      if (payment.paid > 0) {
        lastReliefAt ??= { ...(state.lastReliefAt ?? {}) };
        lastReliefAt[payment.residentId] = event.occurredAt;
      }
    }
  } else if (event.type === 'SubsidyPaid' && event.payload.amount > 0) {
    lastReliefAt ??= { ...(state.lastReliefAt ?? {}) };
    lastReliefAt[event.payload.agentId] = event.occurredAt;
  } else if (event.type === 'LossRecorded') {
    for (const injury of event.payload.loss.injuries) {
      lastInjuryAt ??= { ...(state.lastInjuryAt ?? {}) };
      lastInjuryAt[injury.residentId] = event.occurredAt;
    }
  }
  if (earnings === undefined && lastReliefAt === undefined && lastInjuryAt === undefined)
    return state;
  return {
    earnings: earnings ?? state.earnings,
    ...(lastReliefAt !== undefined
      ? { lastReliefAt }
      : state.lastReliefAt !== undefined
        ? { lastReliefAt: state.lastReliefAt }
        : {}),
    ...(lastInjuryAt !== undefined
      ? { lastInjuryAt }
      : state.lastInjuryAt !== undefined
        ? { lastInjuryAt: state.lastInjuryAt }
        : {}),
  };
}

/** Earnings in the `windowMs` before `at` (whole days, the current one included). */
export function earningsWithin(
  state: OpenSocietyGen2State | undefined,
  residentId: string,
  at: number,
  windowMs: number,
): number {
  const today = Math.floor(at / DAY_MS);
  const days = Math.max(1, Math.ceil(windowMs / DAY_MS));
  return (state?.earnings[residentId] ?? [])
    .filter((entry) => entry.day > today - days && entry.day <= today)
    .reduce((sum, entry) => sum + entry.amount, 0);
}
