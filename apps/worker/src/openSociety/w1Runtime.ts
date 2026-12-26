/**
 * The W1 application state: the port's book, folded from the committed W1 world events, and the
 * checkpoint cursors the simulated clock advances. It is present exactly when the manifest enabled a
 * W1 feature. Nothing here decides a rule.
 */
import { NEW_PORT_BOOK, withPortTrade, type PortGoodDay } from '@aivilization/economy';
import type { WorldEvent } from '@aivilization/world';
import type { OpenSocietyW1State } from './types';

/** The W1 application state a town starts with. */
export const initialW1State = (): OpenSocietyW1State => ({
  port: NEW_PORT_BOOK,
  lastSpoilageCheckpointAt: 0,
  lastTransferAt: 0,
});

/** Fold one committed W1 event into the application ledgers. Unknown facts are ignored. */
export function applyW1StateEvent(
  state: OpenSocietyW1State,
  event: WorldEvent,
): OpenSocietyW1State {
  let next = state;
  if (event.type === 'DefinitionTransferPosted') {
    // An operator's intervention is not a period of the definition's schedule.
    if (event.payload.kind !== 'intervention')
      next = { ...next, lastTransferAt: Math.max(next.lastTransferAt, event.payload.at) };
  } else if (event.type === 'OutsideSupportReviewed') {
    const { at, support, rescue } = event.payload;
    next = { ...next, port: { ...next.port, reviewedAt: at, support, rescue } };
  }
  const trades = portTradesOf(event);
  return trades.length === 0
    ? next
    : { ...next, port: trades.reduce((book, trade) => withPortTrade(book, trade), next.port) };
}

type PortTrade = {
  readonly commodity: string;
  readonly direction: keyof PortGoodDay;
  readonly quantity: number;
  readonly at: number;
};

/** What a committed event traded with the outside, and with the other towns. */
function portTradesOf(event: WorldEvent): readonly PortTrade[] {
  switch (event.type) {
    case 'PortTradeSettled':
      return [event.payload];
    case 'OnlineOrderPlaced': {
      const { commodity, quantity, orderedAt } = event.payload.order;
      return [{ commodity, direction: 'import', quantity, at: orderedAt }];
    }
    case 'OnlineSalesSettled': {
      const { at, sales } = event.payload;
      return sales.map(({ commodity, quantity }) => ({
        commodity,
        direction: 'export',
        quantity,
        at,
      }));
    }
    case 'PublicInfraOrdered': {
      const { at, importPurchases } = event.payload;
      return importPurchases
        .filter(({ mode }) => mode === 'port-v3')
        .map(({ commodity, quantity }) => ({ commodity, direction: 'import', quantity, at }));
    }
    case 'InterTownOrderArrived':
      return [{ ...event.payload, direction: 'fromTowns' }];
    case 'InterTownOrderSent': {
      const { order, at } = event.payload;
      return [{ commodity: order.commodity, quantity: order.quantity, at, direction: 'toTowns' }];
    }
    default:
      return [];
  }
}
