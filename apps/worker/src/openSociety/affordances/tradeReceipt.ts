/**
 * One structured receipt for every trade a resident settles through `affordances.do`: a local
 * counter purchase and an outside import/export share the same fields and the same order, so the
 * model reads the good, quantity, unit price, total, which account paid or received, and the
 * balance left instead of reconstructing them from a previous menu line.
 */
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';

export type TradeAccountKind = 'personal' | 'enterprise';

export type TradeAccount = {
  readonly kind: TradeAccountKind;
  readonly id: string;
  readonly name: string;
  readonly balanceAfterCents: number;
};

export type TradeReceiptInput = {
  readonly market: 'local-counter' | 'outside-port' | 'outside-market';
  readonly direction: 'buy' | 'sell';
  readonly commodity: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly totalCents: number;
  readonly account: TradeAccount;
  readonly reason: string;
  readonly currency?: string;
};

/** The one wording for an account: personal cash or a named enterprise's account. */
export function tradeAccountLabel(account: Pick<TradeAccount, 'kind' | 'id' | 'name'>): string {
  if (account.kind === 'enterprise') return `企业账户「${account.name}」（${account.id}）`;
  return account.name === account.id
    ? `个人账户（${account.id}）`
    : `个人账户（${account.name}，${account.id}）`;
}

/** The personal or enterprise account a trade uses, with its balance after the committed trade. */
export function tradeAccountOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  enterpriseId?: string,
): TradeAccount {
  if (enterpriseId !== undefined) {
    const enterprise = state.world.enterprises[enterpriseId];
    return {
      kind: 'enterprise',
      id: enterpriseId,
      name: enterprise?.name ?? enterpriseId,
      balanceAfterCents: enterprise?.balance ?? 0,
    };
  }
  const name = residentIdentity(state, manifest, actorId)?.displayName ?? actorId;
  return {
    kind: 'personal',
    id: actorId,
    name,
    balanceAfterCents: state.world.agents[actorId]?.balance ?? 0,
  };
}

/**
 * The structured receipt placed at the head of a successful trade `do`. Field order follows the
 * facts a resident needs to avoid mixing up accounts or costs: what, how many, unit price, total,
 * which account moved the money, what balance remains, then direction/market/reason.
 */
export function tradeReceipt(input: TradeReceiptInput): Record<string, unknown> {
  const currency = input.currency ?? '元';
  const account = tradeAccountLabel(input.account);
  const balanceAfter = yuanText(input.account.balanceAfterCents, currency);
  return {
    commodity: input.commodity,
    quantity: input.quantity,
    unitPrice: `每份 ${yuanText(Math.round(input.unitPriceCents), currency)}`,
    total: yuanText(input.totalCents, currency),
    ...(input.direction === 'buy'
      ? { paidFrom: account, cashFlow: 'paid' }
      : { receivedInto: account, cashFlow: 'received' }),
    accountKind: input.account.kind,
    accountId: input.account.id,
    accountName: input.account.name,
    balanceAfter,
    direction: input.direction,
    market: input.market,
    reason: input.reason,
    inventoryAccount: account,
  };
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** A trade receipt from the world events a `world.*` call committed, in the same shape as local. */
export function tradeReceiptFromWorldEvents(input: {
  readonly events: readonly { readonly type: string; readonly payload?: unknown }[];
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly currency?: string;
}): Record<string, unknown> | undefined {
  for (const event of input.events) {
    const payload = record(event.payload);
    if (payload === undefined) continue;
    if (event.type === 'PortTradeSettledV3') {
      const direction = payload.direction === 'export' ? 'sell' : 'buy';
      const commodity = text(payload.commodity);
      const quantity = num(payload.quantity);
      const unitPriceCents = num(payload.unitPrice);
      const totalCents = num(payload.total);
      if (
        commodity === undefined ||
        quantity === undefined ||
        unitPriceCents === undefined ||
        totalCents === undefined
      )
        continue;
      const enterpriseId = text(payload.asEnterpriseId);
      const actorId = text(payload.actorId) ?? input.actorId;
      return tradeReceipt({
        market: 'outside-port',
        direction,
        commodity,
        quantity,
        unitPriceCents,
        totalCents,
        account: tradeAccountOf(input.state, input.manifest, actorId, enterpriseId),
        reason: `external-trade-${String(payload.direction)}`,
        ...(input.currency === undefined ? {} : { currency: input.currency }),
      });
    }
    if (event.type === 'ExternalTradeExecuted') {
      const direction = payload.direction === 'export' ? 'sell' : 'buy';
      const commodity = text(payload.commodityName);
      const quantity = num(payload.quantity);
      const unitPriceCents = num(payload.unitPrice);
      const totalCents = num(payload.totalCurrency);
      const trader = record(payload.trader);
      if (
        commodity === undefined ||
        quantity === undefined ||
        unitPriceCents === undefined ||
        totalCents === undefined ||
        trader === undefined
      )
        continue;
      const enterpriseId = text(trader.enterpriseId);
      const actorId = text(trader.agentId) ?? input.actorId;
      return tradeReceipt({
        market: 'outside-port',
        direction,
        commodity,
        quantity,
        unitPriceCents,
        totalCents,
        account: tradeAccountOf(input.state, input.manifest, actorId, enterpriseId),
        reason: `external-trade-${String(payload.direction)}`,
        ...(input.currency === undefined ? {} : { currency: input.currency }),
      });
    }
    if (event.type === 'TradeExecuted') {
      const side = payload.side === 'sell' ? 'sell' : 'buy';
      const commodity = text(payload.commodityName);
      const quantity = num(payload.commodityQuantity);
      const totalCents = num(payload.currencyQuantity);
      if (
        commodity === undefined ||
        quantity === undefined ||
        totalCents === undefined ||
        !(quantity > 0)
      )
        continue;
      const enterpriseId = text(payload.enterpriseId);
      const actorId = text(payload.agentId) ?? input.actorId;
      return tradeReceipt({
        market: 'outside-market',
        direction: side,
        commodity,
        quantity,
        unitPriceCents: totalCents / quantity,
        totalCents,
        account: tradeAccountOf(input.state, input.manifest, actorId, enterpriseId),
        reason: `trade-${side}`,
        ...(input.currency === undefined ? {} : { currency: input.currency }),
      });
    }
  }
  return undefined;
}
