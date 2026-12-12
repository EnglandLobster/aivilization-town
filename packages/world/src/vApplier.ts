/**
 * The Track V world-event appliers (`visitors-v1`, pension transfer schedule, `sector-tax-v2`).
 *
 * Three boundary facts own projection state:
 * - a visitor's boundary wallet, which never enters domestic circulation until a purchase;
 * - an in-town purchase, which is an export: the seller is credited and the supply rises by exactly
 *   the export amount, while the wallet at departure keeps its leftover outside;
 * - a scheduled pension transfer, paid from the outside pension fund and raising the supply by
 *   exactly the transfer; and a classified subsidy, a domestic transfer that must never overdraft
 *   its named budget account and never moves the supply.
 *
 * Registration is a side effect of importing this module; `worldAppliers.ts` imports it, so
 * `projection.ts` is never edited for a new family (RFC §8). Every slice is optional and is created
 * only by this family's events, so a legacy town's snapshot and bytes are untouched.
 */
import { assertMoneySupplyDelta, calculateCirculatingMoneyDelta } from '@aivilization/economy';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { registerWorldEventApplier } from './applierRegistry';

/** One committed visitor and its boundary wallet. */
export type VisitorProjectionRecord = {
  readonly visitorId: string;
  readonly walletId: string;
  readonly balance: number;
  readonly arrivedAt: number;
  readonly leftAt?: number;
  readonly spent: number;
};

export type VisitorProjectionState = {
  readonly visitors: Readonly<Record<string, VisitorProjectionRecord>>;
};

/** One committed scheduled transfer (a pension benefit). */
export type TransferScheduleProjectionRecord = {
  readonly scheduleId: string;
  readonly kind: 'pension';
  readonly beneficiaryId: string;
  readonly period: string;
  readonly amount: number;
  readonly at: number;
};

export type TransferScheduleProjectionState = {
  readonly postings: Readonly<Record<string, TransferScheduleProjectionRecord>>;
};

/** Committed subsidy facts: what was paid and what was refused, keyed by tag|period|recipient. */
export type SectorSubsidyProjectionState = {
  readonly paid: Readonly<Record<string, number>>;
  readonly refused: Readonly<Record<string, string>>;
};

/** The optional Track V slices; absence is the feature-off state. */
export type VProjectionSlice = {
  readonly w2aVisitors?: VisitorProjectionState;
  readonly w2aTransferSchedule?: TransferScheduleProjectionState;
  readonly w2aSectorSubsidies?: SectorSubsidyProjectionState;
};

export type VProjection = WorldProjection & VProjectionSlice;

const asV = (projection: WorldProjection): VProjection => projection;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

function requireName(value: unknown, where: string): string {
  if (!isName(value)) throw new Error(`v-event-field-missing:${where}`);
  return value;
}

function visitorsOf(projection: WorldProjection): VisitorProjectionState {
  return asV(projection).w2aVisitors ?? { visitors: {} };
}

function withVisitors(projection: WorldProjection, state: VisitorProjectionState): WorldProjection {
  return { ...projection, w2aVisitors: state } as VProjection;
}

function withRecord(
  projection: WorldProjection,
  visitorId: string,
  record: VisitorProjectionRecord,
): WorldProjection {
  const state = visitorsOf(projection);
  return withVisitors(projection, {
    visitors: { ...state.visitors, [visitorId]: record },
  });
}

function requireVisitor(projection: WorldProjection, visitorId: string): VisitorProjectionRecord {
  const record = visitorsOf(projection).visitors[visitorId];
  if (record === undefined) throw new Error(`v-unknown-visitor:${visitorId}`);
  return record;
}

function creditDomestic(
  projection: WorldProjection,
  accountId: string,
  amount: number,
  kind: 'agent' | 'enterprise' | undefined,
): WorldProjection {
  // An account is `<sector>:<id>` or a bare id; a bare id may itself hold a colon (the civ-v5
  // namespaces, `bl:ctv2-r123`), so only a known sector prefix is stripped. Every id without a
  // colon reads exactly as before.
  const prefixed = ['agent', 'enterprise'].find((sector) => accountId.startsWith(`${sector}:`));
  const separator = accountId.indexOf(':');
  const sector = kind ?? prefixed ?? (separator >= 0 ? accountId.slice(0, separator) : 'agent');
  const id =
    prefixed !== undefined
      ? accountId.slice(prefixed.length + 1)
      : separator >= 0 && kind === undefined
        ? accountId.slice(separator + 1)
        : accountId;
  if (sector === 'agent') {
    const agent = projection.agents[id];
    if (agent === undefined) throw new Error(`v-unknown-account:agent:${id}`);
    return {
      ...projection,
      agents: { ...projection.agents, [id]: { ...agent, balance: agent.balance + amount } },
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[id];
    if (enterprise === undefined) throw new Error(`v-unknown-account:enterprise:${id}`);
    return {
      ...projection,
      enterprises: {
        ...projection.enterprises,
        [id]: { ...enterprise, balance: enterprise.balance + amount },
      },
    };
  }
  throw new Error(`v-unsupported-account-sector:${sector}`);
}

function applyVisitorArrived(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'VisitorArrived' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.change !== 'arrived') throw new Error('v-visitor-arrival-change');
  if (payload.at !== event.occurredAt) throw new Error('v-visitor-arrival-instant');
  const visitorId = requireName(payload.visitorId, 'visitor');
  const walletId = requireName(payload.walletId, 'wallet');
  if (visitorsOf(projection).visitors[visitorId] !== undefined)
    throw new Error(`v-visitor-exists:${visitorId}`);
  const initialBalance = payload.initialBalance ?? 0;
  if (!Number.isFinite(initialBalance) || initialBalance < 0)
    throw new Error('v-visitor-initial-balance');
  return withRecord(projection, visitorId, {
    visitorId,
    walletId,
    balance: initialBalance,
    arrivedAt: payload.at,
    spent: 0,
  });
}

function applyVisitorSpent(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'VisitorSpent' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.at !== event.occurredAt) throw new Error('v-visitor-spend-instant');
  const visitorId = requireName(payload.visitorId, 'visitor');
  const sellerId = requireName(payload.sellerId, 'seller');
  if (!isName(payload.period)) throw new Error('v-visitor-spend-period');
  if (!isPositive(payload.amount)) throw new Error('v-visitor-spend-amount');
  const record = requireVisitor(projection, visitorId);
  if (record.leftAt !== undefined) throw new Error(`v-visitor-already-left:${visitorId}`);
  if (payload.amount > record.balance)
    throw new Error(`v-visitor-wallet-insufficient:${visitorId}`);
  if (payload.transaction === undefined) throw new Error('v-visitor-spend-missing-transaction');
  assertMoneySupplyDelta({ transaction: payload.transaction, moneySupplyDelta: payload.amount });
  const sellerKind =
    payload.sellerKind ?? (projection.enterprises[sellerId] !== undefined ? 'enterprise' : 'agent');
  const credited = creditDomestic(projection, sellerId, payload.amount, sellerKind);
  const next = withRecord(credited, visitorId, {
    ...record,
    balance: record.balance - payload.amount,
    spent: record.spent + payload.amount,
  });
  return { ...next, moneySupply: projection.moneySupply + payload.amount };
}

function applyVisitorDeparted(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'VisitorDeparted' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.change !== 'departed') throw new Error('v-visitor-departure-change');
  if (payload.at !== event.occurredAt) throw new Error('v-visitor-departure-instant');
  const visitorId = requireName(payload.visitorId, 'visitor');
  const record = requireVisitor(projection, visitorId);
  if (record.leftAt !== undefined) throw new Error(`v-visitor-already-left:${visitorId}`);
  const leftover = payload.leftover ?? record.balance;
  if (leftover !== record.balance) throw new Error(`v-visitor-leftover-mismatch:${visitorId}`);
  return withRecord(projection, visitorId, { ...record, leftAt: payload.at });
}

function applyTransferSchedulePosted(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'TransferSchedulePosted' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.kind !== 'pension') throw new Error('v-transfer-kind');
  if (payload.at !== event.occurredAt) throw new Error('v-transfer-instant');
  const scheduleId = requireName(payload.scheduleId, 'schedule');
  const beneficiaryId = requireName(payload.beneficiaryId, 'beneficiary');
  if (!isName(payload.period)) throw new Error('v-transfer-period');
  if (!isPositive(payload.amount)) throw new Error('v-transfer-amount');
  if (payload.transaction === undefined) throw new Error('v-transfer-missing-transaction');
  assertMoneySupplyDelta({ transaction: payload.transaction, moneySupplyDelta: payload.amount });
  const target = payload.transaction.entries.find(
    (entry) => entry.account.accountId === `agent:${beneficiaryId}`,
  );
  if (target === undefined || target.amount !== payload.amount)
    throw new Error('v-transfer-beneficiary-mismatch');
  const credited = creditDomestic(projection, beneficiaryId, payload.amount, 'agent');
  const state = asV(projection).w2aTransferSchedule ?? { postings: {} };
  const key = `${scheduleId}|${payload.period}|${beneficiaryId}`;
  return {
    ...credited,
    moneySupply: projection.moneySupply + payload.amount,
    w2aTransferSchedule: {
      postings: {
        ...state.postings,
        [key]: {
          scheduleId,
          kind: 'pension',
          beneficiaryId,
          period: payload.period,
          amount: payload.amount,
          at: payload.at,
        },
      },
    },
  } as VProjection;
}

function applySectorSubsidyPaid(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'SectorSubsidyPaid' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.at !== event.occurredAt) throw new Error('v-subsidy-instant');
  const budgetAccountId = requireName(payload.budgetAccountId, 'budget');
  const recipientId = requireName(payload.recipientId, 'recipient');
  if (!isName(payload.industryTag) || !isName(payload.period))
    throw new Error('v-subsidy-identity');
  if (!isPositive(payload.amount)) throw new Error('v-subsidy-amount');
  const budget = projection.publicBudget;
  if (budget === undefined) throw new Error('v-subsidy-not-enabled');
  const balance = budget.serviceBalances[budgetAccountId];
  if (balance === undefined) throw new Error(`v-subsidy-unknown-budget:${budgetAccountId}`);
  if (payload.amount > balance) throw new Error(`v-subsidy-budget-insufficient:${budgetAccountId}`);
  if (payload.transaction !== undefined) {
    if (Math.abs(calculateCirculatingMoneyDelta(payload.transaction)) > 1e-9)
      throw new Error('v-subsidy-moves-supply');
    const target = payload.transaction.entries.find((entry) =>
      entry.account.accountId.endsWith(`:${recipientId}`),
    );
    if (target === undefined || target.amount !== payload.amount)
      throw new Error('v-subsidy-recipient-mismatch');
  }
  const recipientKind = projection.enterprises[recipientId] !== undefined ? 'enterprise' : 'agent';
  const credited = creditDomestic(projection, recipientId, payload.amount, recipientKind);
  const state = asV(projection).w2aSectorSubsidies ?? { paid: {}, refused: {} };
  const key = `${payload.industryTag}|${payload.period}|${recipientId}`;
  return {
    ...credited,
    publicBudget: {
      ...budget,
      serviceBalances: {
        ...budget.serviceBalances,
        [budgetAccountId]: balance - payload.amount,
      },
    },
    w2aSectorSubsidies: {
      ...state,
      paid: { ...state.paid, [key]: (state.paid[key] ?? 0) + payload.amount },
    },
  } as VProjection;
}

function applySectorSubsidyRefused(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'SectorSubsidyRefused' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.at !== event.occurredAt) throw new Error('v-subsidy-refusal-instant');
  requireName(payload.budgetAccountId, 'budget');
  const recipientId = requireName(payload.recipientId, 'recipient');
  if (!isName(payload.industryTag) || !isName(payload.period) || !isName(payload.reason))
    throw new Error('v-subsidy-refusal-identity');
  if (
    !Number.isFinite(payload.requestedAmount) ||
    payload.requestedAmount < 0 ||
    !Number.isFinite(payload.available) ||
    payload.available < 0
  )
    throw new Error('v-subsidy-refusal-amount');
  const state = asV(projection).w2aSectorSubsidies ?? { paid: {}, refused: {} };
  const key = `${payload.industryTag}|${payload.period}|${recipientId}`;
  return {
    ...projection,
    w2aSectorSubsidies: {
      ...state,
      refused: { ...state.refused, [key]: payload.reason },
    },
  } as VProjection;
}

/** One Track V event applied to the projection; `undefined` means "not this family". */
export function applyVisitorProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  switch (event.type) {
    case 'VisitorArrived':
      return applyVisitorArrived(projection, event);
    case 'VisitorSpent':
      return applyVisitorSpent(projection, event);
    case 'VisitorDeparted':
      return applyVisitorDeparted(projection, event);
    case 'TransferSchedulePosted':
      return applyTransferSchedulePosted(projection, event);
    case 'SectorSubsidyPaid':
      return applySectorSubsidyPaid(projection, event);
    case 'SectorSubsidyRefused':
      return applySectorSubsidyRefused(projection, event);
    default:
      return undefined;
  }
}

/** The committed visitor slice, or `undefined` while the feature has produced no fact. */
export function visitorProjectionOf(
  projection: WorldProjection,
): VisitorProjectionState | undefined {
  return asV(projection).w2aVisitors;
}

/** The committed transfer-schedule slice, or `undefined` while no benefit has been paid. */
export function transferScheduleProjectionOf(
  projection: WorldProjection,
): TransferScheduleProjectionState | undefined {
  return asV(projection).w2aTransferSchedule;
}

/** The committed subsidy slice, or `undefined` while the feature has produced no fact. */
export function sectorSubsidyProjectionOf(
  projection: WorldProjection,
): SectorSubsidyProjectionState | undefined {
  return asV(projection).w2aSectorSubsidies;
}

registerWorldEventApplier(applyVisitorProjectionEvent);
