/**
 * The books of what crosses between two towns. Each town writes its own half as a balanced
 * transaction whose other side is named: the neighbour town, or the carrier outside both. Goods
 * paid for, freight, a fare and what a traveller carries are four different reasons, so a town's
 * own audit can say what every cent that left or came was for.
 */
import { enterpriseMayOperate, isEnterpriseOperational } from '@aivilization/enterprise';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { InterTownOrder } from '@aivilization/commerce';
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

/** Whose stock and purse goods from another town are for. */
export type InterTownParty = { readonly kind: 'agent' | 'enterprise'; readonly id: string };

/** The purse an order is paid from, when the resident may use it. */
export function interTownBuyerAccount(
  projection: WorldProjection,
  actorId: string,
  enterpriseId: string | undefined,
): { readonly balance: number } | undefined {
  if (enterpriseId === undefined) return projection.agents[actorId];
  const firm = projection.enterprises[enterpriseId];
  return firm !== undefined &&
    isEnterpriseOperational(firm) &&
    enterpriseMayOperate(firm, actorId, 'trade')
    ? firm
    : undefined;
}

/**
 * Whose hands take it when goods or money back come: the firm that ordered, while it is open; the
 * person who ordered, while they are known here; nobody, as for the town's works.
 */
export function interTownReceiver(
  projection: WorldProjection,
  { buyerId, buyerEnterpriseId, buyerWorksId }: InterTownOrder,
): InterTownParty | undefined {
  if (buyerWorksId !== undefined) return undefined;
  const firm =
    buyerEnterpriseId === undefined ? undefined : projection.enterprises[buyerEnterpriseId];
  if (firm !== undefined && isEnterpriseOperational(firm))
    return { kind: 'enterprise', id: buyerEnterpriseId! };
  return projection.agents[buyerId] === undefined ? undefined : { kind: 'agent', id: buyerId };
}

/** The town pays for its works; and money that finds nobody goes where the money of the dead goes. */
const purseOf = (receiver: InterTownParty | undefined) =>
  receiver === undefined
    ? economicAccount('treasury', 'public-treasury')
    : economicAccount(receiver.kind, receiver.id);

/** The buyer pays: the price goes with the order to the seller's town, the freight to the carrier. */
export function interTownPurchase(order: InterTownOrder): readonly AccountingTransaction[] {
  const buyer = purseOf(
    order.buyerWorksId !== undefined
      ? undefined
      : order.buyerEnterpriseId === undefined
        ? { kind: 'agent', id: order.buyerId }
        : { kind: 'enterprise', id: order.buyerEnterpriseId },
  );
  return transfers([
    {
      transactionId: `${order.orderId}:goods`,
      reason: REASON.goods,
      from: buyer,
      to: neighbour(order.sellerTown),
      amount: order.goodsCents,
    },
    {
      transactionId: `${order.orderId}:freight`,
      reason: REASON.freight,
      from: buyer,
      to: CARRIER,
      amount: order.freightCents,
    },
  ]);
}

/** What was not sent: its price and its freight come back. */
export function interTownRefund(
  projection: WorldProjection,
  order: InterTownOrder,
  back: Pick<InterTownOrder, 'goodsCents' | 'freightCents'>,
): readonly AccountingTransaction[] {
  const buyer = purseOf(interTownReceiver(projection, order));
  return transfers([
    {
      transactionId: `${order.orderId}:goods-refund`,
      reason: REASON.goods,
      from: neighbour(order.sellerTown),
      to: buyer,
      amount: back.goodsCents,
    },
    {
      transactionId: `${order.orderId}:freight-refund`,
      reason: REASON.freight,
      from: CARRIER,
      to: buyer,
      amount: back.freightCents,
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

type Remittance = {
  readonly personId: string;
  readonly amountCents: number;
  /** Out of whose purse, when they have none any more. */
  readonly fromId?: string;
};

/** Money leaves the purse somebody has here for the one they have in another town. */
export const interTownMoneyOut = (
  mailId: string,
  { personId, amountCents, fromId = personId }: Remittance,
  toTown: string,
): readonly AccountingTransaction[] =>
  transfers([
    {
      transactionId: `${mailId}:out`,
      reason: REASON.carried,
      from: purseOf(fromId === 'public' ? undefined : { kind: 'agent', id: fromId }),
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
