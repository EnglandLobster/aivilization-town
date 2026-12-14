/**
 * `agreements-v1` (gen2): the money one agreement step moves, as one world event.
 *
 * Accepting an agreement, meeting an obligation and carrying out a ruling all move money the same
 * way: a list of transfers between residents, or from a resident to the public treasury (a fine),
 * committed together or not at all. Each transfer is a balanced double-entry transaction, so the
 * money supply never changes; the applier re-checks every balance on the pre-state as its proof.
 * Goods change hands in person through the world's own hand-over command (`AgentGiveResource`);
 * the one exception is the enforcement of a security right, which moves the pledged goods by title
 * (`goods`), up to what the grantor holds, without anyone meeting.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { applyEnterpriseCommerceCash } from '@aivilization/enterprise';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export const AGREEMENT_SETTLEMENT_VERSION = 'agreements-v1';

/** The town as a party (a debt owed to or by it, a ruling for or against it): its treasury. */
export const TOWN_PARTY = 'public';

/** Prefix identifying an enterprise payee in agreement/obligation settlements (e.g. utility arrears). */
export const ENTERPRISE_PARTY_PREFIX = 'enterprise:';

export const enterprisePartyId = (enterpriseId: string): string =>
  `${ENTERPRISE_PARTY_PREFIX}${enterpriseId}`;

export const parseEnterprisePartyId = (partyId: string | undefined): string | undefined =>
  partyId !== undefined && partyId.startsWith(ENTERPRISE_PARTY_PREFIX)
    ? partyId.slice(ENTERPRISE_PARTY_PREFIX.length)
    : undefined;

export type AgreementSettlementTransfer = {
  /** A resident, or `public`: the town pays from its treasury (a ruling against the town). */
  readonly from: string;
  /** A resident; absent: the public treasury. */
  readonly to?: string;
  /** Cents, as every world balance (`money-cents-v1`). */
  readonly amount: number;
  readonly transaction: AccountingTransaction;
};

export type AgreementSettlementPayload = {
  readonly policyVersion: typeof AGREEMENT_SETTLEMENT_VERSION;
  /** What the money settles: an agreement, an obligation or a case, by id. */
  readonly ref: string;
  /** `ward-care`: the town, guardian of a child with no family, pays for the child's food. */
  readonly reason:
    | 'agreement-leg'
    | 'obligation'
    | 'case'
    | 'filing-fee'
    | 'security'
    | 'ward-care';
  readonly transfers: readonly AgreementSettlementTransfer[];
  /** Pledged goods taken by title when a security right is enforced. */
  readonly goods?: readonly AgreementSettlementGoods[];
};

export type AgreementSettlementGoods = {
  readonly from: string;
  readonly to: string;
  readonly commodity: string;
  readonly quantity: number;
};

const no = (reason: string) => ({ accepted: false as const, reason });

/** Balances (and holdings) after the transfers, or why they cannot all be made. */
function settle(
  w: WorldProjection,
  transfers: readonly { readonly from: string; readonly to?: string; readonly amount: number }[],
  goods: readonly AgreementSettlementGoods[] = [],
):
  | {
      readonly agents: WorldProjection['agents'];
      readonly enterprises?: WorldProjection['enterprises'];
      readonly treasury?: number;
    }
  | string {
  const agents = { ...w.agents };
  let enterprises: Record<string, WorldProjection['enterprises'][string]> | undefined;
  let treasury = w.treasury;
  for (const g of goods) {
    const from = agents[g.from];
    const to = agents[g.to];
    if (from === undefined || to === undefined || g.from === g.to)
      return 'settlement-goods-parties';
    if (!(Number.isFinite(g.quantity) && g.quantity > 0)) return 'settlement-goods-quantity';
    const held = from.inventory[g.commodity] ?? 0;
    if (held + 1e-9 < g.quantity) return 'settlement-goods-not-held';
    const left = held - g.quantity;
    const fromInventory = { ...from.inventory };
    if (left <= 1e-9) delete fromInventory[g.commodity];
    else fromInventory[g.commodity] = left;
    agents[g.from] = { ...from, inventory: fromInventory };
    const receiver = agents[g.to]!;
    agents[g.to] = {
      ...receiver,
      inventory: {
        ...receiver.inventory,
        [g.commodity]: (receiver.inventory[g.commodity] ?? 0) + g.quantity,
      },
    };
  }
  for (const t of transfers) {
    if (!(Number.isFinite(t.amount) && t.amount > 0)) return 'settlement-amount';
    if (t.from === TOWN_PARTY) {
      // The town pays from its treasury, never past what the treasury holds.
      if (treasury === undefined) return 'settlement-no-treasury';
      if (treasury < t.amount) return 'insufficient-balance';
      if (t.to === undefined) return 'settlement-unknown-payee';
      treasury -= t.amount;
    } else {
      const from = agents[t.from];
      if (from === undefined) return 'settlement-unknown-payer';
      if (from.balance < t.amount) return 'insufficient-balance';
      agents[t.from] = { ...from, balance: from.balance - t.amount };
    }
    const enterpriseId = parseEnterprisePartyId(t.to);
    if (t.to === undefined) {
      if (treasury === undefined) return 'settlement-no-treasury';
      treasury += t.amount;
    } else if (enterpriseId !== undefined) {
      const current = (enterprises ?? w.enterprises)[enterpriseId];
      if (current === undefined || current.status === 'closed') return 'settlement-unknown-payee';
      enterprises ??= { ...w.enterprises };
      enterprises[enterpriseId] = applyEnterpriseCommerceCash(current, t.amount, 'sale');
    } else {
      const to = agents[t.to];
      if (to === undefined || t.to === t.from) return 'settlement-unknown-payee';
      agents[t.to] = { ...to, balance: to.balance + t.amount };
    }
  }
  return {
    agents,
    ...(enterprises === undefined ? {} : { enterprises }),
    ...(treasury === undefined ? {} : { treasury }),
  };
}

/** One settlement event, decided on the current projection: every transfer is paid, or none. */
export function agreementSettlementEvent(input: {
  readonly projection: WorldProjection;
  readonly ref: string;
  readonly reason: AgreementSettlementPayload['reason'];
  readonly transfers: readonly {
    readonly from: string;
    readonly to?: string;
    readonly amount: number;
  }[];
  readonly goods?: readonly AgreementSettlementGoods[];
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}):
  | { readonly accepted: true; readonly event: WorldEvent }
  | { readonly accepted: false; readonly reason: string } {
  const goods = input.goods ?? [];
  if (input.transfers.length === 0 && goods.length === 0) return no('settlement-empty');
  const outcome = settle(input.projection, input.transfers, goods);
  if (typeof outcome === 'string') return no(outcome);
  const eventId = `${input.requestId}:settlement`;
  const transfers = input.transfers.map((t, index) => ({
    from: t.from,
    ...(t.to === undefined ? {} : { to: t.to }),
    amount: t.amount,
    transaction: createMoneyTransfer({
      transactionId: `${eventId}:${index}`,
      reason: `agreement-${input.reason}`,
      from:
        t.from === TOWN_PARTY
          ? economicAccount('treasury', 'public-treasury')
          : economicAccount('agent', t.from),
      to: (() => {
        if (t.to === undefined) return economicAccount('treasury', 'public-treasury');
        const entId = parseEnterprisePartyId(t.to);
        return entId !== undefined
          ? economicAccount('enterprise', entId)
          : economicAccount('agent', t.to);
      })(),
      amount: t.amount,
    }),
  }));
  return {
    accepted: true,
    // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: the payload satisfies its declared type
    event: createEventEnvelope({
      id: eventId,
      simulationId: input.simulationId,
      type: 'ResidentAgreementSettled' as const,
      sequence: input.nextSequence,
      occurredAt: input.projection.clock.now,
      payload: {
        policyVersion: AGREEMENT_SETTLEMENT_VERSION,
        ref: input.ref,
        reason: input.reason,
        transfers,
        ...(goods.length === 0 ? {} : { goods }),
      } satisfies AgreementSettlementPayload,
    }) as unknown as WorldEvent,
  };
}

/** Re-checks the recorded transfers on the pre-state, then moves exactly them. */
export function applyAgreementSettlementProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentAgreementSettled') return undefined;
  const p = e.payload;
  if (p.policyVersion !== AGREEMENT_SETTLEMENT_VERSION || e.occurredAt !== w.clock.now)
    throw Error('invalid-agreement-settlement');
  for (const t of p.transfers) {
    assertMoneySupplyDelta({ transaction: t.transaction, moneySupplyDelta: 0 });
    const [debit, credit] = t.transaction.entries;
    const expectedCredit = (() => {
      if (t.to === undefined) return 'treasury:public-treasury';
      const entId = parseEnterprisePartyId(t.to);
      return entId !== undefined ? `enterprise:${entId}` : `agent:${t.to}`;
    })();
    if (
      debit?.account.accountId !==
        (t.from === TOWN_PARTY ? 'treasury:public-treasury' : `agent:${t.from}`) ||
      credit?.account.accountId !== expectedCredit ||
      credit.amount !== t.amount
    )
      throw Error('agreement-settlement-proof-mismatch');
  }
  const outcome = settle(w, p.transfers, p.goods ?? []);
  if (typeof outcome === 'string') throw Error(`agreement-settlement-proof-mismatch:${outcome}`);
  return {
    ...w,
    agents: outcome.agents,
    ...(outcome.enterprises === undefined ? {} : { enterprises: outcome.enterprises }),
    ...(outcome.treasury === undefined ? {} : { treasury: outcome.treasury }),
  };
}

registerWorldEventApplier(applyAgreementSettlementProjection);
