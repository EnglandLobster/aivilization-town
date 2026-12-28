/**
 * Classified sector subsidies, domestic transfers that must never overdraw their named budget
 * account and never move the supply.
 *
 * Registration is a side effect of importing this module; `worldAppliers.ts` imports it, so
 * `projection.ts` is never edited for a new family (RFC §8). Every slice is optional and is created
 * only by this family's events, so a legacy town's snapshot and bytes are untouched.
 */
import { applyEnterpriseCommerceCash } from '@aivilization/enterprise';
import { calculateCirculatingMoneyDelta } from '@aivilization/economy';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { registerWorldEventApplier } from './applierRegistry';

/** Committed subsidy facts: what was paid and what was refused, keyed by tag|period|recipient. */
export type SectorSubsidyProjectionState = {
  readonly paid: Readonly<Record<string, number>>;
  readonly refused: Readonly<Record<string, string>>;
};

/** The optional Track V slices; absence is the feature-off state. */
export type VProjectionSlice = {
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
        [id]: applyEnterpriseCommerceCash(enterprise, amount, 'running'),
      },
    };
  }
  throw new Error(`v-unsupported-account-sector:${sector}`);
}

function applySectorSubsidyPaid(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'SectorSubsidyPaid' }>,
): WorldProjection {
  const payload = event.payload;
  if (payload.at !== event.occurredAt) throw new Error('v-subsidy-instant');
  const recipientId = requireName(payload.recipientId, 'recipient');
  if (!isName(payload.industryTag) || !isName(payload.period))
    throw new Error('v-subsidy-identity');
  if (!isPositive(payload.amount)) throw new Error('v-subsidy-amount');
  const treasury = projection.treasury ?? 0;
  if (payload.amount > treasury) throw new Error('v-subsidy-treasury-short');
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
    treasury: treasury - payload.amount,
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
    case 'SectorSubsidyPaid':
      return applySectorSubsidyPaid(projection, event);
    case 'SectorSubsidyRefused':
      return applySectorSubsidyRefused(projection, event);
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyVisitorProjectionEvent);
