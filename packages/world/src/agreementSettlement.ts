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
import {
  createEventEnvelope,
  refusal,
  refusalCodeOf,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  normalizeInventoryQuantity,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import { applyEnterpriseCommerceCash, type FirmCashRole } from '@aivilization/enterprise';
import { withReceipt, type Offer } from '@aivilization/commerce';
import type { WorldEvent } from './events';
import { movePublicServiceBalance, publicServiceBalance } from './publicServices';
import { withGoodsBought } from './firmBooks';
import type { WorldProjection } from './projection';
import { heldFor, withEntrusted } from './entrusted';
import { registerWorldEventApplier } from './applierRegistry';
import {
  BUILDERS_OUTSIDE,
  BUILDERS_PARTY,
  TOWN_PARTY,
  parseEnterprisePartyId,
} from './goodsAccounts';

export {
  ENTERPRISE_PARTY_PREFIX,
  BUILDERS_PARTY,
  TOWN_PARTY,
  enterprisePartyId,
  parseEnterprisePartyId,
} from './goodsAccounts';

export const AGREEMENT_SETTLEMENT_VERSION = 'agreements-v1';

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
    | 'ward-care'
    /** Money a firm's holders, or whoever runs it, pay out of it. */
    | 'firm-payment'
    /** Goods into somebody's hands, or out of them, that stay whose they are. */
    | 'entrusted';
  readonly transfers: readonly AgreementSettlementTransfer[];
  /** What whoever paid it wrote about it. */
  readonly note?: string;
  /** `firm-payment`: the offer it was paid for, where they said so. */
  readonly forId?: string;
  /** Pledged goods taken by title when a security right is enforced. */
  readonly goods?: readonly AgreementSettlementGoods[];
};

export type AgreementSettlementGoods = {
  readonly from: string;
  readonly to: string;
  readonly commodity: string;
  readonly quantity: number;
  /**
   * Whose they are, before and after (`entrusted.ts`): `from` gives what stays theirs into the hands
   * of `to`; anybody else gives back, to `to`, what they had in hand of this owner's.
   */
  readonly staysWith?: string;
  /** How much of it a firm's store did not have and its counters gave, by offer. */
  readonly fromCounters?: readonly { readonly offerId: string; readonly quantity: number }[];
};

/** What the money of a transfer is, where the reason of the settlement does not say it. */
export type AgreedMoney =
  /** The price of goods or work the agreement was about. */
  | 'price'
  /** A deposit, given to keep or given back. */
  | 'deposit'
  /** A certificate's borrowing, repayment or claim payout: a balance-sheet flow, not firm trade. */
  | 'claim';

/** What it is to a firm: what an agreement has it paid is for its goods, work or rooms. */
function roleOf(
  reason: AgreementSettlementPayload['reason'],
  what: AgreedMoney | undefined,
  side: 'payer' | 'payee',
): FirmCashRole {
  if (what === 'deposit' || what === 'claim') return 'held';
  if (what === 'price') return side === 'payer' ? 'purchase' : 'sale';
  if (reason === 'firm-payment') return 'handed';
  return side === 'payee' && (reason === 'agreement-leg' || reason === 'obligation')
    ? 'sale'
    : 'running';
}
const reasonOf = (reason: string, what: AgreedMoney | undefined): string =>
  `agreement-${what ?? reason}`;
const whatOf = (reason: string): AgreedMoney | undefined => {
  if (reason === reasonOf('', 'price')) return 'price';
  if (reason === reasonOf('', 'deposit')) return 'deposit';
  if (reason === reasonOf('', 'claim')) return 'claim';
  return undefined;
};

const no = (reason: RefusalReason) => ({ accepted: false as const, reason });
const refused = (reason: RefusalReason) => ({ refused: reason });
const firmClosed = (firm: { readonly name: string }) =>
  refusal('settlement:firm-closed', { firmName: firm.name });

/** Somebody in another town, as a side of what changes hands here. */
export const certificateEscrow = (id: string) => 'certificate:' + id;
const dedicated = (party: string) =>
  party.startsWith('certificate:') || party.startsWith('town-project:');
const OTHER_TOWN = 'town:';
export const otherTownParty = (townId: string): string => `${OTHER_TOWN}${townId}`;
/** Whoever is outside the town: what they pay comes in, what they are given goes out. */
const isOutsideTown = (partyId: string): boolean =>
  partyId === BUILDERS_PARTY || partyId.startsWith(OTHER_TOWN);

const isCounterOf = (offer: Offer, enterpriseId: string | undefined, commodity: string): boolean =>
  enterpriseId !== undefined &&
  offer.active &&
  offer.counter === true &&
  offer.commodity === commodity &&
  offer.sellerAccount?.kind === 'enterprise' &&
  offer.sellerAccount.id === enterpriseId;

/** Of goods handed to somebody, what is theirs already in the giver's hands goes first. */
function theirsFirst(
  w: WorldProjection,
  goods: Omit<AgreementSettlementGoods, 'fromCounters'>,
): readonly Omit<AgreementSettlementGoods, 'fromCounters'>[] {
  if (goods.staysWith !== undefined) return [goods];
  const held = heldFor(w, goods.from, goods.to)[goods.commodity]?.held ?? 0;
  const theirs = Math.min(held, goods.quantity);
  if (!(theirs > 0)) return [goods];
  const left = normalizeInventoryQuantity(goods.quantity - theirs);
  return [
    { ...goods, quantity: theirs, staysWith: goods.to },
    ...(left > 0 ? [{ ...goods, quantity: left }] : []),
  ];
}

/** What a firm's store cannot give of a delivery comes off its counters, whole units, in order. */
function withCounters(
  w: WorldProjection,
  goods: Omit<AgreementSettlementGoods, 'fromCounters'>,
): AgreementSettlementGoods {
  const firmId = parseEnterprisePartyId(goods.from);
  if (goods.staysWith !== undefined && goods.staysWith !== goods.from) return goods;
  let short = goods.quantity - (w.enterprises[firmId ?? '']?.inventory[goods.commodity] ?? 0);
  if (firmId === undefined || short <= 1e-9) return goods;
  const fromCounters: { offerId: string; quantity: number }[] = [];
  for (const offer of Object.values(w.residentCommerce?.offers ?? {}).sort((a, b) =>
    a.id.localeCompare(b.id, 'en'),
  )) {
    if (short <= 1e-9) break;
    if (!isCounterOf(offer, firmId, goods.commodity)) continue;
    const quantity = Math.min(offer.shelf ?? 0, Math.ceil(short - 1e-9));
    if (quantity <= 0) continue;
    fromCounters.push({ offerId: offer.id, quantity });
    short -= quantity;
  }
  return fromCounters.length === 0 ? goods : { ...goods, fromCounters };
}

/** Balances (and holdings) after the transfers, or why they cannot all be made. */
function settle(
  w: WorldProjection,
  reason: AgreementSettlementPayload['reason'],
  transfers: readonly {
    readonly from: string;
    readonly to?: string;
    readonly amount: number;
    readonly what?: AgreedMoney | undefined;
  }[],
  goods: readonly AgreementSettlementGoods[] = [],
):
  | {
      readonly publicBudget?: NonNullable<WorldProjection['publicBudget']>;
      readonly agents: WorldProjection['agents'];
      readonly enterprises?: WorldProjection['enterprises'];
      readonly treasury?: number;
      readonly publicInventory?: Readonly<Record<string, number>>;
      readonly residentCommerce?: NonNullable<WorldProjection['residentCommerce']>;
      readonly entrusted?: WorldProjection;
    }
  | { readonly refused: RefusalReason } {
  const agents = { ...w.agents };
  let enterprises: Record<string, WorldProjection['enterprises'][string]> | undefined;
  let budgets = w;
  let treasury = w.treasury;
  let publicInventory: Record<string, number> | undefined;
  let residentCommerce = w.residentCommerce;
  let entrusted: WorldProjection | undefined;
  const enterpriseIdFor = (partyId: string): string | undefined => {
    const prefixed = parseEnterprisePartyId(partyId);
    if (prefixed !== undefined) return prefixed;
    return agents[partyId] === undefined && w.enterprises[partyId] !== undefined
      ? partyId
      : undefined;
  };
  const adjustGoods = (
    partyId: string,
    commodity: string,
    delta: number,
  ): RefusalReason | undefined => {
    if (isOutsideTown(partyId)) return undefined;
    if (agents[partyId] !== undefined) {
      const from = agents[partyId];
      const rawNext = (from.inventory[commodity] ?? 0) + delta;
      if (rawNext < -1e-9) return 'settlement-goods-not-held';
      const next = normalizeInventoryQuantity(rawNext);
      const inventory = { ...from.inventory };
      if (next === 0) delete inventory[commodity];
      else inventory[commodity] = next;
      agents[partyId] = { ...from, inventory };
      return undefined;
    }
    const enterpriseId = enterpriseIdFor(partyId);
    if (enterpriseId !== undefined) {
      const current = (enterprises ?? w.enterprises)[enterpriseId];
      if (current === undefined) return 'settlement-goods-parties';
      if (current.status === 'closed') return firmClosed(current);
      const rawNext = (current.inventory[commodity] ?? 0) + delta;
      if (rawNext < -1e-9) return 'settlement-goods-not-held';
      const next = normalizeInventoryQuantity(rawNext);
      const inventory = { ...current.inventory };
      if (next === 0) delete inventory[commodity];
      else inventory[commodity] = next;
      enterprises ??= { ...w.enterprises };
      enterprises[enterpriseId] = { ...current, inventory };
      return undefined;
    }
    if (partyId === TOWN_PARTY) {
      publicInventory ??= { ...(w.publicInventory ?? {}) };
      const next = (publicInventory[commodity] ?? 0) + delta;
      if (next < -1e-9) return 'settlement-goods-not-held';
      if (Math.abs(next) <= 1e-9) delete publicInventory[commodity];
      else publicInventory[commodity] = next;
      return undefined;
    }
    return 'settlement-goods-parties';
  };
  for (const g of goods) {
    if (g.from === g.to || !Number.isFinite(g.quantity) || g.quantity <= 0)
      return refused(g.from === g.to ? 'settlement-goods-parties' : 'settlement-goods-quantity');
    let inStore = g.quantity;
    for (const { offerId, quantity } of g.fromCounters ?? []) {
      const offer = residentCommerce?.offers[offerId];
      if (
        offer === undefined ||
        !isCounterOf(offer, enterpriseIdFor(g.from), g.commodity) ||
        !(quantity > 0) ||
        (offer.shelf ?? 0) < quantity
      )
        return refused('settlement-goods-not-held');
      residentCommerce = {
        ...residentCommerce!,
        offers: {
          ...residentCommerce!.offers,
          [offerId]: { ...offer, shelf: offer.shelf! - quantity },
        },
      };
      inStore -= quantity;
    }
    const { staysWith: ownerId } = g;
    const givesBack = ownerId !== undefined && ownerId !== g.from;
    if (ownerId !== undefined) {
      entrusted = withEntrusted(
        entrusted ?? w,
        { holderId: givesBack ? g.from : g.to, ownerId },
        g.commodity,
        givesBack ? 'back' : 'given',
        g.quantity,
      );
      if (entrusted === undefined) return refused('settlement-goods-not-held');
    }
    const outgoing =
      inStore > 1e-9 && !givesBack ? adjustGoods(g.from, g.commodity, -inStore) : undefined;
    if (outgoing !== undefined) return refused(outgoing);
    const incoming =
      ownerId === undefined || givesBack ? adjustGoods(g.to, g.commodity, g.quantity) : undefined;
    if (incoming !== undefined) return refused(incoming);
  }
  for (const t of transfers) {
    if (!(Number.isFinite(t.amount) && t.amount > 0)) return refused('settlement-amount');
    if (dedicated(t.from)) {
      if (
        t.what !== 'claim' ||
        !t.from.startsWith('certificate:') ||
        publicServiceBalance(budgets, t.from) < t.amount
      )
        return refused('settlement-unknown-payer');
      budgets = movePublicServiceBalance(budgets, t.from, -t.amount);
    } else if (t.from === TOWN_PARTY) {
      // The town pays from its treasury, never past what the treasury holds.
      if (treasury === undefined) return refused('settlement-no-treasury');
      if (treasury < t.amount)
        return refused(refusal('settlement:payer-short', { payerId: t.from }));
      if (t.to === undefined) return refused('settlement-unknown-payee');
      treasury -= t.amount;
    } else if (!isOutsideTown(t.from)) {
      const fromEnterprise = enterpriseIdFor(t.from);
      if (fromEnterprise !== undefined) {
        const current = (enterprises ?? w.enterprises)[fromEnterprise];
        if (current === undefined) return refused('settlement-unknown-payer');
        if (current.status === 'closed') return refused(firmClosed(current));
        if (current.balance < t.amount)
          return refused(refusal('settlement:payer-short', { payerId: t.from }));
        enterprises ??= { ...w.enterprises };
        enterprises[fromEnterprise] = applyEnterpriseCommerceCash(
          current,
          -t.amount,
          roleOf(reason, t.what, 'payer'),
        );
      } else {
        const from = agents[t.from];
        if (from === undefined) return refused('settlement-unknown-payer');
        if (from.balance < t.amount)
          return refused(refusal('settlement:payer-short', { payerId: t.from }));
        agents[t.from] = { ...from, balance: from.balance - t.amount };
      }
    }
    // Whoever is outside the town has no balance in it.
    if (t.to !== undefined && isOutsideTown(t.to)) continue;
    const enterpriseId = enterpriseIdFor(t.to ?? '');
    if (t.to !== undefined && dedicated(t.to)) {
      if (t.what !== 'claim') return refused('settlement-unknown-payee');
      budgets = movePublicServiceBalance(budgets, t.to, t.amount);
    } else if (t.to === undefined || t.to === TOWN_PARTY) {
      if (treasury === undefined) return refused('settlement-no-treasury');
      treasury += t.amount;
    } else if (enterpriseId !== undefined) {
      const current = (enterprises ?? w.enterprises)[enterpriseId];
      if (current === undefined) return refused('settlement-unknown-payee');
      if (current.status === 'closed') return refused(firmClosed(current));
      enterprises ??= { ...w.enterprises };
      enterprises[enterpriseId] = applyEnterpriseCommerceCash(
        current,
        t.amount,
        roleOf(reason, t.what, 'payee'),
      );
    } else {
      const to = agents[t.to];
      if (to === undefined || t.to === t.from) return refused('settlement-unknown-payee');
      agents[t.to] = { ...to, balance: to.balance + t.amount };
    }
  }
  return {
    agents,
    ...(enterprises === undefined ? {} : { enterprises }),
    ...(budgets.publicBudget === undefined ? {} : { publicBudget: budgets.publicBudget }),
    ...(treasury === undefined ? {} : { treasury }),
    ...(publicInventory === undefined ? {} : { publicInventory }),
    ...(residentCommerce === undefined ? {} : { residentCommerce }),
    ...(entrusted === undefined ? {} : { entrusted }),
  };
}

/** The account a party pays from and is paid into. */
function accountOf(partyId: string): EconomicAccount {
  if (dedicated(partyId)) return economicAccount('public-service', partyId);
  if (partyId === TOWN_PARTY) return economicAccount('treasury', 'public-treasury');
  if (partyId === BUILDERS_PARTY) return { accountId: BUILDERS_OUTSIDE, sector: 'external' };
  if (partyId.startsWith(OTHER_TOWN)) return economicAccount('external', partyId);
  const entId = parseEnterprisePartyId(partyId);
  return entId === undefined
    ? economicAccount('agent', partyId)
    : economicAccount('enterprise', entId);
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
    readonly what?: AgreedMoney;
  }[];
  /** Goods of a firm are what it has in store and on its counters, the store first. */
  readonly goods?: readonly Omit<AgreementSettlementGoods, 'fromCounters'>[];
  readonly note?: string;
  readonly forId?: string;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}):
  | { readonly accepted: true; readonly event: WorldEvent }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const decided = agreementSettlement({ ...input, eventId: `${input.requestId}:settlement` });
  if (!decided.accepted) return decided;
  return {
    accepted: true,
    // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: the payload satisfies its declared type
    event: createEventEnvelope({
      id: `${input.requestId}:settlement`,
      simulationId: input.simulationId,
      type: 'ResidentAgreementSettled' as const,
      sequence: input.nextSequence,
      occurredAt: input.projection.clock.now,
      payload: decided.payload,
    }) as unknown as WorldEvent,
  };
}

/** What a settlement moves, for its own event or for another fact to carry. */
export function agreementSettlement(
  input: Omit<
    Parameters<typeof agreementSettlementEvent>[0],
    'requestId' | 'simulationId' | 'nextSequence'
  > & { readonly eventId: string },
):
  | { readonly accepted: true; readonly payload: AgreementSettlementPayload }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const goods = (input.goods ?? [])
    .flatMap((one) => theirsFirst(input.projection, one))
    .map((one) => withCounters(input.projection, one));
  if (input.transfers.length === 0 && goods.length === 0) return no('settlement-empty');
  const outcome = settle(input.projection, input.reason, input.transfers, goods);
  if ('refused' in outcome) return no(outcome.refused);
  const { eventId } = input;
  const transfers = input.transfers.map((t, index) => ({
    from: t.from,
    ...(t.to === undefined ? {} : { to: t.to }),
    amount: t.amount,
    transaction: createMoneyTransfer({
      transactionId: `${eventId}:${index}`,
      reason: reasonOf(input.reason, t.what),
      from: accountOf(t.from),
      to: accountOf(t.to ?? TOWN_PARTY),
      amount: t.amount,
    }),
  }));
  return {
    accepted: true,
    payload: {
      policyVersion: AGREEMENT_SETTLEMENT_VERSION,
      ref: input.ref,
      reason: input.reason,
      transfers,
      ...(input.note === undefined ? {} : { note: input.note }),
      ...(input.forId === undefined ? {} : { forId: input.forId }),
      ...(goods.length === 0 ? {} : { goods }),
    },
  };
}

/** Re-checks the recorded transfers on the pre-state, then moves exactly them. */
export function applyAgreementSettlementProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentAgreementSettled') return undefined;
  if (e.occurredAt !== w.clock.now) throw Error('invalid-agreement-settlement');
  return agreementSettled(w, e.payload);
}

/** The town after a settlement: its own event, or what another fact carries of one. */
export function agreementSettled(
  w: WorldProjection,
  p: AgreementSettlementPayload,
): WorldProjection {
  if (p.policyVersion !== AGREEMENT_SETTLEMENT_VERSION) throw Error('invalid-agreement-settlement');
  // Money crosses the town's boundary only where one of the two is outside it.
  let moneySupply = w.moneySupply;
  for (const t of p.transfers) {
    const crossed =
      (isOutsideTown(t.from) ? t.amount : 0) -
      (t.to !== undefined && isOutsideTown(t.to) ? t.amount : 0);
    assertMoneySupplyDelta({ transaction: t.transaction, moneySupplyDelta: crossed });
    moneySupply += crossed;
    const [debit, credit] = t.transaction.entries;
    if (
      debit?.account.accountId !== accountOf(t.from).accountId ||
      credit?.account.accountId !== accountOf(t.to ?? TOWN_PARTY).accountId ||
      credit.amount !== t.amount
    )
      throw Error('agreement-settlement-proof-mismatch');
  }
  const outcome = settle(
    w,
    p.reason,
    p.transfers.map((t) => ({ ...t, what: whatOf(t.transaction.reason) })),
    p.goods ?? [],
  );
  if ('refused' in outcome)
    throw Error(`agreement-settlement-proof-mismatch:${refusalCodeOf(outcome.refused)}`);
  const residentCommerce = withFirmReceipts(outcome.residentCommerce, p, w.clock.now);
  const settled: WorldProjection = {
    ...(outcome.entrusted ?? w),
    moneySupply,
    agents: outcome.agents,
    ...(outcome.publicBudget === undefined ? {} : { publicBudget: outcome.publicBudget }),
    ...(outcome.enterprises === undefined ? {} : { enterprises: outcome.enterprises }),
    ...(outcome.treasury === undefined ? {} : { treasury: outcome.treasury }),
    ...(outcome.publicInventory === undefined ? {} : { publicInventory: outcome.publicInventory }),
    ...(residentCommerce === undefined ? {} : { residentCommerce }),
  };
  // Goods a firm paid for as they came: what a piece cost it.
  const [only, ...others] = p.goods ?? [];
  const firmId = parseEnterprisePartyId(only?.to ?? '');
  const price = p.transfers
    .filter((t) => t.from === only?.to && whatOf(t.transaction.reason) === 'price')
    .reduce((sum, t) => sum + t.amount, 0);
  return only === undefined || others.length > 0 || firmId === undefined || price === 0
    ? settled
    : withGoodsBought(settled, firmId, only.commodity, only.quantity, price);
}

/** What a firm pays by itself stands on a receipt like anybody's payment. */
function withFirmReceipts(
  commerce: WorldProjection['residentCommerce'],
  { reason, transfers, note = '', forId }: AgreementSettlementPayload,
  at: number,
): WorldProjection['residentCommerce'] {
  if (commerce === undefined || reason !== 'firm-payment') return commerce;
  return transfers.reduce(
    (book, { from, to = TOWN_PARTY, amount, transaction }) =>
      whatOf(transaction.reason) !== undefined
        ? book
        : {
            ...book,
            receipts: withReceipt(book.receipts, {
              id: `${transaction.transactionId}:receipt`,
              fromId: from,
              toId: to,
              amount,
              note,
              at,
              ...(forId === undefined ? {} : { ref: forId }),
            }),
          },
    commerce,
  );
}

registerWorldEventApplier(applyAgreementSettlementProjection);
