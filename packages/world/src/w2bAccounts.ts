/**
 * Balanced W2b money movements (RFC W2b §9 invariant 2).
 *
 * A registration fee, a teaching fee and a licence fee are transfers between accounts that already
 * exist: no branch here mints or destroys money, and a transaction that changes the circulating
 * supply is a defect, not a fact. The arithmetic mirrors the W1 applier so the same journal
 * produces the same balances.
 */
import { calculateCirculatingMoneyDelta, type AccountingTransaction } from '@aivilization/economy';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/** Apply one balanced domestic transaction; throws when it would mint, burn or overdraw. */
export function applyW2bTransfer(
  projection: WorldProjection,
  transaction: AccountingTransaction,
  eventType: string,
): WorldProjection {
  const delta = calculateCirculatingMoneyDelta(transaction);
  if (Math.abs(delta) > 1e-9) throw new Error(`w2b-transfer-moves-supply:${eventType}`);
  let next = projection;
  for (const entry of transaction.entries) {
    if (entry.amount === 0) continue;
    next = creditW2bAccount(
      next,
      entry.account.sector,
      entry.account.accountId,
      entry.amount,
      eventType,
    );
  }
  return next;
}

function creditW2bAccount(
  projection: WorldProjection,
  sector: string,
  accountId: string,
  amount: number,
  eventType: string,
): WorldProjection {
  const ownerId = accountId.slice(sector.length + 1);
  if (!nonEmpty(ownerId)) throw new Error(`w2b-transfer-account-missing:${eventType}`);
  if (sector === 'treasury') {
    const treasury = (projection.treasury ?? 0) + amount;
    if (treasury < -1e-9) throw new Error(`w2b-treasury-overdrawn:${eventType}`);
    return { ...projection, treasury };
  }
  if (sector === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`w2b-unknown-agent:${eventType}:${ownerId}`);
    if (agent.balance + amount < -1e-9)
      throw new Error(`w2b-agent-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, ownerId, {
        ...agent,
        balance: agent.balance + amount,
      }),
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[ownerId];
    if (enterprise === undefined) throw new Error(`w2b-unknown-enterprise:${eventType}:${ownerId}`);
    if (enterprise.balance + amount < -1e-9)
      throw new Error(`w2b-enterprise-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, ownerId, {
        ...enterprise,
        balance: enterprise.balance + amount,
      }),
    };
  }
  if (sector === 'collective') {
    const accounts = projection.commonAccounts;
    const account = accounts?.accounts[ownerId];
    if (accounts === undefined || account === undefined)
      throw new Error(`w2b-unknown-collective:${eventType}:${ownerId}`);
    if (account.balance + amount < -1e-9)
      throw new Error(`w2b-collective-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      commonAccounts: {
        ...accounts,
        accounts: {
          ...accounts.accounts,
          [ownerId]: {
            ...account,
            balance: account.balance + amount,
            revision: account.revision + 1,
          },
        },
      },
    };
  }
  throw new Error(`w2b-transfer-unsupported-sector:${eventType}:${sector}`);
}
