/**
 * The W1 world-event appliers (integration point).
 *
 * Wave 1b tracks froze their event payloads outside the `WorldEvent` union so an unhandled fact
 * could never enter a legacy town's replay. This module is the one place that joins them: every
 * implemented W1 event has exactly one branch here.
 *
 * Three families own projection state and apply it exactly:
 * - `PortTradeSettledV3` and `DefinitionTransferPosted` move inventory, an account and the money
 *   supply by the transaction their payload records;
 * - `ReportPeriodClosed` is a validated marker (the statements are folds of committed entries).
 *
 * The remaining W1 events are facts of aggregates that are not part of the world projection: the
 * qualification register, pledges and bilateral loans (`society`/`credit`), leases (`premises`),
 * standing orders (`commerce`) and dining/experience (`commerce`/`society`). Their handlers own
 * those ledgers; replaying the world projection must validate the fact, not create a second copy
 * of a ledger it does not own. A domestic balanced transaction carried by such an event (a
 * standing-order purchase or a sector-tax assessment) is applied to the named accounts so a later
 * event in the same journal sees the same balances.
 */
import {
  calculateCirculatingMoneyDelta,
  type AccountingTransaction,
  type EconomicAccountSector,
} from '@aivilization/economy';
import type { WorldProjection } from './projection';
import { cowRecord } from './projectionDraft';
import { applyDefinitionTransferPosted } from './handlers/definitionTransfers';
import { applyPortTradeSettledV3 } from './handlers/outsidePort';
import { applyReportPeriodClosed } from './handlers/reports';
import type { WorldEvent } from './events';

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

function applyDomesticTransaction(
  projection: WorldProjection,
  transaction: AccountingTransaction,
  eventType: string,
): WorldProjection {
  const delta = calculateCirculatingMoneyDelta(transaction);
  if (Math.abs(delta) > 1e-9) throw new Error(`w1-domestic-transaction-moves-supply:${eventType}`);
  let next = projection;
  for (const entry of transaction.entries) {
    if (entry.amount === 0) continue;
    const sector = entry.account.sector;
    const ownerId = entry.account.accountId.slice(sector.length + 1);
    if (!nonEmpty(ownerId)) throw new Error(`w1-transaction-account-missing:${eventType}`);
    next = creditAccount(next, sector, ownerId, entry.amount, eventType);
  }
  return next;
}

function creditAccount(
  projection: WorldProjection,
  sector: EconomicAccountSector,
  ownerId: string,
  amount: number,
  eventType: string,
): WorldProjection {
  if (sector === 'treasury') {
    const treasury = (projection.treasury ?? 0) + amount;
    if (treasury < -1e-9) throw new Error(`w1-treasury-overdrawn:${eventType}`);
    return { ...projection, treasury };
  }
  if (sector === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`w1-unknown-agent:${eventType}:${ownerId}`);
    if (agent.balance + amount < -1e-9)
      throw new Error(`w1-agent-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      agents: {
        ...cowRecord('agents', projection.agents),
        [ownerId]: { ...agent, balance: agent.balance + amount },
      },
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[ownerId];
    if (enterprise === undefined) throw new Error(`w1-unknown-enterprise:${eventType}:${ownerId}`);
    if (enterprise.balance + amount < -1e-9)
      throw new Error(`w1-enterprise-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      enterprises: {
        ...projection.enterprises,
        [ownerId]: { ...enterprise, balance: enterprise.balance + amount },
      },
    };
  }
  if (sector === 'collective') {
    const accounts = projection.commonAccounts;
    const account = accounts?.accounts[ownerId];
    if (accounts === undefined || account === undefined)
      throw new Error(`w1-unknown-collective:${eventType}:${ownerId}`);
    if (account.balance + amount < -1e-9)
      throw new Error(`w1-collective-overdrawn:${eventType}:${ownerId}`);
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
  throw new Error(`w1-transaction-sector-unsupported:${eventType}:${sector}`);
}

function requireName(value: unknown, field: string, eventType: string): void {
  if (!nonEmpty(value)) throw new Error(`w1-event-field-missing:${eventType}:${field}`);
}

/** One W1 event applied to the projection; `undefined` means "not a W1 event". */
export function applyW1ProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'PortTradeSettledV3':
      return applyPortTradeSettledV3(projection, event);
    case 'DefinitionTransferPosted':
      return applyDefinitionTransferPosted(projection, event);
    case 'ReportPeriodClosed':
      return applyReportPeriodClosed(projection, event);
    case 'StandingOrderExecuted': {
      const payload = event.payload;
      requireName(payload.orderId, 'orderId', event.type);
      if (payload.transaction === undefined) throw new Error('w1-event-field-missing:order-txn');
      return applyDomesticTransaction(projection, payload.transaction, event.type);
    }
    case 'StandingOrderStopped':
    case 'StandingOrderChanged':
    case 'DiningServiceServed':
    case 'LeaseSigned':
    case 'LeaseTransferred':
    case 'LeaseRentDue':
    case 'LeaseBreached':
    case 'PledgeRegistered':
    case 'PledgeReleased':
    case 'PledgeDefaultTransferred':
    case 'SkillTierPracticeRecorded':
    case 'SkillTierQualificationGranted':
    case 'SkillTierQualificationRevoked':
    case 'BilateralLoanIssued':
    case 'BilateralLoanPaid':
    case 'BilateralLoanBreached':
    case 'BilateralLoanDefaulted':
      // Fact-only for the world projection; the owning aggregate applies it in its own context.
      return projection;
    case 'SectorTaxCharged': {
      const payload = event.payload;
      if (payload.transaction === undefined) return projection;
      return applyDomesticTransaction(projection, payload.transaction, event.type);
    }
    default:
      return undefined;
  }
}
