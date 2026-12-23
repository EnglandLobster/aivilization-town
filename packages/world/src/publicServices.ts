import { reasonOfError, type RefusalReason } from '@aivilization/sim-core';
import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { publicEqual, type PublicProposal } from '@aivilization/governance';
import { type OccupationCatalog } from '@aivilization/society';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

/** Public budget accounts: what each pays from, and the wage the town's public jobs quote. */

/** Current balance of a public budget account (0 when nothing was ever allocated to it). */
export function publicServiceBalance(w: WorldProjection, service: string): number {
  return w.publicBudget?.serviceBalances[service] ?? 0;
}
/** Moves money into (+) or out of (-) a public budget account; never below zero. */
export function movePublicServiceBalance(
  w: WorldProjection,
  service: string,
  delta: number,
): WorldProjection {
  if (delta === 0) return w;
  const balance = publicServiceBalance(w, service) + delta;
  if (!Number.isFinite(balance) || balance < -1e-9) throw Error('public-service-account-overdrawn');
  return {
    ...w,
    publicBudget: {
      cumulativeSpendingByService: { ...w.publicBudget?.cumulativeSpendingByService },
      serviceBalances: { ...w.publicBudget?.serviceBalances, [service]: Math.max(0, balance) },
      lastSettledAt: w.publicBudget?.lastSettledAt ?? w.clock.now,
    },
  };
}

/** The wage per reference period a public occupation pays now: the residents' setting, or the founding one. */
export function publicLaborQuotedWage(w: WorldProjection, occupation: string): number | undefined {
  const c = w.publicLabor?.configuration;
  if (!c || !Object.hasOwn(c.occupationWages, occupation)) return undefined;
  return c.occupationWages[occupation];
}
