/**
 * The books of what crosses between two towns. Each town writes its own half as a balanced
 * transaction whose other side is named: the neighbour town, or the carrier outside both. Goods
 * paid for, freight, a fare and what a traveller carries are four different reasons, so a town's
 * own audit can say what every cent that left or came was for.
 */
import { isEnterpriseOperational } from '@aivilization/enterprise';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { InterTownContract } from '@aivilization/commerce';
import type { MigrationJourney } from '@aivilization/society';
import type { WorldProjection } from './projection';

const neighbour = (townId: string) => economicAccount('external', `town:${townId}`);
const CARRIER = economicAccount('external', 'inter-town-carrier');
const REASON = {
  goods: 'inter-town-goods',
  freight: 'inter-town-freight',
  fare: 'inter-town-fare',
  carried: 'inter-town-moved-money',
} as const;

type Transfer = Parameters<typeof createMoneyTransfer>[0];
/** Each transfer that moves something; a free ride or an empty purse writes none. */
const transfers = (list: readonly Transfer[]): AccountingTransaction[] =>
  list.filter(({ amount }) => amount > 0).map(createMoneyTransfer);

/** Who holds what a party of a contract pays or is due. */
export type InterTownParty = { readonly kind: 'agent' | 'enterprise'; readonly id: string };

/**
 * Whose hands take it when money or goods come: the firm that dealt, while it is open; the person
 * who dealt, while they are in town; nobody.
 */
export function interTownReceiver(
  projection: WorldProjection,
  contract: InterTownContract,
  side: 'buyer' | 'seller',
): InterTownParty | undefined {
  const [personId, firmId] =
    side === 'buyer'
      ? [contract.buyerId, contract.buyerEnterpriseId]
      : [contract.sellerId, contract.sellerEnterpriseId];
  const firm = firmId === undefined ? undefined : projection.enterprises[firmId];
  if (firm !== undefined && isEnterpriseOperational(firm))
    return { kind: 'enterprise', id: firmId! };
  return projection.agents[personId] === undefined ? undefined : { kind: 'agent', id: personId };
}

/** Money that finds nobody goes where the money of the dead goes: to the town. */
const purseOf = (receiver: InterTownParty | undefined) =>
  receiver === undefined
    ? economicAccount('treasury', 'town')
    : economicAccount(receiver.kind, receiver.id);

/** The buyer pays: the price to the seller's town, the freight to the carrier. */
export function interTownPurchase(contract: InterTownContract): readonly AccountingTransaction[] {
  const buyer = purseOf(
    contract.buyerEnterpriseId === undefined
      ? { kind: 'agent', id: contract.buyerId }
      : { kind: 'enterprise', id: contract.buyerEnterpriseId },
  );
  return transfers([
    {
      transactionId: `${contract.contractId}:goods`,
      reason: REASON.goods,
      from: buyer,
      to: neighbour(contract.sellerTown),
      amount: contract.escrowCents,
    },
    {
      transactionId: `${contract.contractId}:freight`,
      reason: REASON.freight,
      from: buyer,
      to: CARRIER,
      amount: contract.freightCents ?? 0,
    },
  ]);
}

/** Nothing was sent: both come back. */
export function interTownRefund(
  projection: WorldProjection,
  contract: InterTownContract,
): readonly AccountingTransaction[] {
  const buyer = purseOf(interTownReceiver(projection, contract, 'buyer'));
  return transfers([
    {
      transactionId: `${contract.contractId}:goods-refund`,
      reason: REASON.goods,
      from: neighbour(contract.sellerTown),
      to: buyer,
      amount: contract.escrowCents,
    },
    {
      transactionId: `${contract.contractId}:freight-refund`,
      reason: REASON.freight,
      from: CARRIER,
      to: buyer,
      amount: contract.freightCents ?? 0,
    },
  ]);
}

/** The goods arrived there, and the price comes to the seller. */
export function interTownSettlement(
  projection: WorldProjection,
  contract: InterTownContract,
): readonly AccountingTransaction[] {
  return transfers([
    {
      transactionId: `${contract.contractId}:settled`,
      reason: REASON.goods,
      from: neighbour(contract.buyerTown),
      to: purseOf(interTownReceiver(projection, contract, 'seller')),
      amount: contract.escrowCents,
    },
  ]);
}

/** Somebody sets off: the fare to the carrier, what they carry with them to the other town. */
export function interTownDeparture(journey: MigrationJourney): readonly AccountingTransaction[] {
  const purse = economicAccount('agent', journey.actorId);
  return transfers([
    {
      transactionId: `${journey.journeyId}:fare`,
      reason: REASON.fare,
      from: purse,
      to: CARRIER,
      amount: journey.fareCents,
    },
    {
      transactionId: `${journey.journeyId}:carried-out`,
      reason: REASON.carried,
      from: purse,
      to: neighbour(journey.toTown),
      amount: journey.cashCents,
    },
  ]);
}

/** Somebody arrives with what they carry. */
export function interTownArrival(journey: MigrationJourney): readonly AccountingTransaction[] {
  return transfers([
    {
      transactionId: `${journey.journeyId}:carried-in`,
      reason: REASON.carried,
      from: neighbour(journey.fromTown),
      to: economicAccount('agent', journey.actorId),
      amount: journey.cashCents,
    },
  ]);
}

type Remittance = { readonly personId: string; readonly amountCents: number };

/** Money leaves the purse somebody has here for the one they have in another town. */
export const interTownMoneyOut = (
  mailId: string,
  { personId, amountCents }: Remittance,
  toTown: string,
): readonly AccountingTransaction[] =>
  transfers([
    {
      transactionId: `${mailId}:out`,
      reason: REASON.carried,
      from: economicAccount('agent', personId),
      to: neighbour(toTown),
      amount: amountCents,
    },
  ]);

/** And comes to it there; to the town when they are no longer known. */
export const interTownMoneyIn = (
  projection: WorldProjection,
  mailId: string,
  { personId, amountCents }: Remittance,
  fromTown: string,
): readonly AccountingTransaction[] =>
  transfers([
    {
      transactionId: `${mailId}:in`,
      reason: REASON.carried,
      from: neighbour(fromTown),
      to: purseOf(
        projection.agents[personId] === undefined ? undefined : { kind: 'agent', id: personId },
      ),
      amount: amountCents,
    },
  ]);
