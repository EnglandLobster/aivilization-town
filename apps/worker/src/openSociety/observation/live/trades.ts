/**
 * Committed-trade classification shared by the observer's overview counters and fact ACL.
 *
 * The town records three kinds of trade: an AMM crossing (`TradeExecuted`), an outside trade
 * (`ExternalTradeExecuted`), and a completed order in a commerce commit. Only an order whose two
 * parties are both in town is an intra-town trade; a market-maker crossing and an outside trade are
 * boundary flows. Keeping this in one place is what stopped the overview from counting every AMM
 * trade as domestic while the fact stream counted it as outside.
 */
import type { OpenSocietyCommit, OpenSocietyState } from '../../types';

type CommittedTradeRecord = {
  readonly kind: 'amm' | 'external' | 'order';
  readonly insideTown: boolean;
  readonly orderId?: string;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The observer's sector for a party id, matching the fact ACL's own resolution. */
function sectorOfId(state: OpenSocietyState, id: string | undefined): string {
  if (id === undefined) return 'unknown';
  if (state.world.agents[id] !== undefined || id.startsWith('resident-')) return 'household';
  if (state.world.enterprises[id] !== undefined || id.startsWith('enterprise-'))
    return 'enterprise';
  return 'unknown';
}

/** A completed order is inside town only when both recorded parties are in town. */
export function orderTradeInsideTown(
  state: OpenSocietyState,
  order: Record<string, unknown>,
): boolean {
  const buyerId = str(order.buyerId);
  const sellerId = str(order.sellerId);
  return (
    buyerId !== undefined &&
    sellerId !== undefined &&
    sectorOfId(state, buyerId) !== 'outside' &&
    sectorOfId(state, sellerId) !== 'outside'
  );
}

/** Every trade a commit records, with the same inside/outside classification in both readers. */
export function committedTradeRecords(
  commit: Pick<OpenSocietyCommit, 'worldEvents'>,
  state: OpenSocietyState,
): CommittedTradeRecord[] {
  const trades: CommittedTradeRecord[] = [];
  for (const event of commit.worldEvents ?? []) {
    if (event.type === 'TradeExecuted') {
      trades.push({ kind: 'amm', insideTown: false });
      continue;
    }
    if (event.type === 'ExternalTradeExecuted' || event.type === 'PortTradeSettledV3') {
      trades.push({ kind: 'external', insideTown: false });
      continue;
    }
    if (event.type !== 'ResidentCommerceCommitted') continue;
    const payload = record(event.payload);
    if (payload === undefined) continue;
    for (const raw of Array.isArray(payload.events) ? payload.events : []) {
      const inner = record(raw);
      if (inner?.type !== 'OrderChanged') continue;
      const order = record(inner.order);
      if (order === undefined || str(order.status) !== 'completed') continue;
      const orderId = str(order.id);
      if (orderId === undefined) continue;
      trades.push({ kind: 'order', insideTown: orderTradeInsideTown(state, order), orderId });
    }
  }
  return trades;
}
