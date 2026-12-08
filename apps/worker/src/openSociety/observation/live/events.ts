import type { ObservationParty, ObservationSector } from '@aivilization/observability';
import type { OpenSocietyCommit } from '../../types';

const MAX_DEPTH = 12;

type AccountingEntry = {
  readonly account: { readonly accountId: string; readonly sector: string };
  readonly amount: number;
};

type AccountingTransaction = {
  readonly id: string;
  readonly reason: string;
  readonly entries: readonly AccountingEntry[];
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The observer's sector vocabulary for an economy account sector. The write side keeps its own
 * names; the mapping is one-way and total (anything unknown is `unknown`, never guessed).
 */
export function observationSectorOf(sector: string): ObservationSector {
  switch (sector) {
    case 'agent':
      return 'household';
    case 'enterprise':
      return 'enterprise';
    case 'treasury':
      return 'treasury';
    case 'bank':
      return 'bank';
    case 'market':
    case 'external':
      return 'outside';
    case 'monetary-authority':
      return 'monetary-authority';
    case 'public-service':
      return 'public-service';
    case 'collective':
      return 'collective';
    case 'estate':
      return 'estate';
    default:
      return 'unknown';
  }
}

/**
 * Every accounting transaction nested in an event payload. Events record money either as a nested
 * double-entry transaction or as a single event whose transfer is implicit; this finds the first
 * form and `counterpartyOf` handles the second.
 */
export function accountingTransactions(
  payload: unknown,
  found: AccountingTransaction[] = [],
  depth = 0,
): readonly AccountingTransaction[] {
  if (payload === null || typeof payload !== 'object' || depth > MAX_DEPTH) return found;
  if (Array.isArray(payload)) {
    for (const item of payload) accountingTransactions(item, found, depth + 1);
    return found;
  }
  const value = payload as Record<string, unknown>;
  if (typeof value.transactionId === 'string' && Array.isArray(value.entries)) {
    const entries = value.entries.filter((entry): entry is AccountingEntry => {
      if (!record(entry) || !record(entry.account)) return false;
      return (
        typeof entry.account.accountId === 'string' &&
        typeof entry.account.sector === 'string' &&
        typeof entry.amount === 'number' &&
        Number.isFinite(entry.amount)
      );
    });
    if (entries.length >= 2)
      found.push({
        id: value.transactionId,
        reason: typeof value.reason === 'string' ? value.reason : value.transactionId,
        entries,
      });
    return found;
  }
  for (const child of Object.values(value)) accountingTransactions(child, found, depth + 1);
  return found;
}

function payloadOf(event: unknown): Record<string, unknown> | undefined {
  return record(event) && record(event.payload) ? event.payload : undefined;
}

function eventType(event: unknown): string | undefined {
  return record(event) && typeof event.type === 'string' ? event.type : undefined;
}

function stringValue(record_: Record<string, unknown>, key: string): string | undefined {
  const value = record_[key];
  return typeof value === 'string' ? value : undefined;
}

/** The observer-side counterparty of one resident balance change inside a commit. */
export function counterpartyOf(commit: OpenSocietyCommit, residentId: string): ObservationParty {
  const account = `agent:${residentId}`;
  for (const event of commit.worldEvents ?? [])
    for (const transaction of accountingTransactions(event.payload)) {
      const mine = transaction.entries.find(
        (entry) => entry.account.accountId === account && entry.amount !== 0,
      );
      if (!mine) continue;
      const opposite = transaction.entries
        .filter(
          (entry) =>
            entry.account.accountId !== account &&
            Math.sign(entry.amount) === -Math.sign(mine.amount),
        )
        .sort(
          (left, right) =>
            Math.abs(right.amount) - Math.abs(left.amount) ||
            left.account.accountId.localeCompare(right.account.accountId),
        );
      const other = opposite[0];
      if (other)
        return {
          sector: observationSectorOf(other.account.sector),
          id: other.account.accountId,
        };
    }
  // Events whose transfer is implicit: the direction is already known from the balance delta.
  for (const event of commit.worldEvents ?? []) {
    const type = eventType(event);
    const payload = payloadOf(event);
    if (type === undefined || payload === undefined) continue;
    const agentId = stringValue(payload, 'agentId');
    const trader = record(payload.trader) ? payload.trader : undefined;
    const involved =
      agentId === residentId ||
      (trader !== undefined && stringValue(trader, 'agentId') === residentId);
    if (!involved) continue;
    switch (type) {
      case 'ExternalTradeExecuted':
      case 'MedicalTreatmentCharged':
        return { sector: 'outside' };
      case 'IncomeTaxCharged':
        return { sector: 'treasury' };
      case 'WagePaid': {
        const source = stringValue(payload, 'fundingSource');
        if (source === 'mint') return { sector: 'monetary-authority' };
        if (source === 'employer')
          return {
            sector: 'enterprise',
            ...(stringValue(payload, 'enterpriseId') === undefined
              ? {}
              : { id: stringValue(payload, 'enterpriseId')! }),
          };
        return { sector: 'treasury' };
      }
      case 'SubsidyPaid':
      case 'SafetyNetGranted':
      case 'PensionPaid':
        return {
          sector:
            stringValue(payload, 'fundingSource') === 'mint' ? 'monetary-authority' : 'treasury',
        };
      default:
        break;
    }
  }
  return { sector: 'unknown' };
}
