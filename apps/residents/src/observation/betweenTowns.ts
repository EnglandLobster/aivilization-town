/**
 * What passed between a town and the others, told from the town's own committed events: goods bought
 * and sold, letters, money sent, people who came and went. For the story only (`story.ts`).
 */
import type { InterTownOrderPlacedPayload, WorldEvent } from '@aivilization/world';

export type Crossing = {
  readonly at: number;
  readonly kind: 'trade' | 'letter' | 'money' | 'move';
  /** Those it is about, whichever town they live in. */
  readonly people: readonly string[];
  readonly text: string;
  /** Told once of the two towns that saw it, when all of them are told together. */
  readonly told: boolean;
};
type Order = InterTownOrderPlacedPayload['order'];
type Journey = Extract<WorldEvent, { type: 'ResidentDepartedForTown' }>['payload']['journey'];
type Letter = {
  readonly personId: string;
  readonly content: string;
  readonly sender: { readonly id: string };
};
type Money = {
  readonly personId: string;
  readonly amountCents: number;
  /** The debt it is for. */
  readonly affairId?: string;
  readonly paidBy?: readonly {
    readonly id: string;
    readonly displayName: string;
    readonly amountCents: number;
    readonly note: string;
  }[];
};

const yuan = (cents: number) => `${Math.round(cents) / 100} 元`;

export function crossingsIn(
  events: Iterable<{ readonly at: number; readonly event: WorldEvent }>,
  names: { readonly who: (id: string) => string; readonly town: (id: string) => string },
): readonly Crossing[] {
  const { who, town } = names;
  const orders = new Map<string, Order>();
  const goods = ({ commodity, quantity }: Order) => `${commodity} ×${quantity}`;
  const buyer = (one: Order) =>
    one.buyerWorksId === undefined ? who(one.buyerEnterpriseId ?? one.buyerId) : '镇上的工程';
  const moved = ({ actorId, fromTown, toTown, mode, returning, cashCents }: Journey) => ({
    who: who(actorId),
    how: returning ? '回家' : mode === 'settle' ? '搬家' : '出门',
    road: `从${town(fromTown)}到${town(toTown)}`,
    cash: yuan(cashCents),
  });
  const out: Crossing[] = [];
  for (const { at, event } of events) {
    const tell = (kind: Crossing['kind'], people: readonly string[], text: string, told: boolean) =>
      out.push({ at, kind, people, text, told });
    /** Told by the buyer's town, which sees an order from beginning to end. */
    const bought = (orderId: string, text: (one: Order) => string, quantity?: number) => {
      const one = orders.get(orderId);
      if (one !== undefined)
        tell('trade', [one.buyerId], text({ ...one, quantity: quantity ?? one.quantity }), true);
    };
    switch (event.type) {
      case 'InterTownOrderPlaced': {
        const { order } = event.payload;
        orders.set(order.orderId, order);
        bought(
          order.orderId,
          (one) =>
            `${buyer(one)} 向${town(one.sellerTown)}的 ${who(one.sellerEnterpriseId ?? one.sellerId)} 订了 ${goods(one)}，货款 ${yuan(one.goodsCents)}，运费 ${yuan(one.freightCents)}`,
        );
        break;
      }
      case 'InterTownOrderSent': {
        const { order } = event.payload;
        tell(
          'trade',
          [order.sellerId],
          `卖给${town(order.buyerTown)}的 ${goods(order)} 从柜台发走，货款 ${yuan(order.goodsCents)}`,
          false,
        );
        break;
      }
      case 'InterTownOrderArrived':
        bought(
          event.payload.orderId,
          (one) => `${buyer(one)} 从${town(one.sellerTown)}买的 ${goods(one)} 到了`,
          event.payload.quantity,
        );
        break;
      case 'InterTownOrderRefunded':
        bought(
          event.payload.orderId,
          (one) => `${buyer(one)} 向${town(one.sellerTown)}订的 ${goods(one)} 没买成，钱退回来了`,
          event.payload.quantity,
        );
        break;
      case 'TownMailSent': {
        const { kind, payload, toTown } = event.payload.envelope;
        if (kind !== 'people.letter') break;
        const { personId, sender, content } = payload as Letter;
        tell(
          'letter',
          [sender.id, personId],
          `${who(sender.id)} 写信给${town(toTown)}的 ${who(personId)}：“${content.trim()}”`,
          true,
        );
        break;
      }
      case 'TownMailCame': {
        const { kind, fromTown, mail } = event.payload;
        if (kind !== 'people.money') break;
        const { personId, amountCents, affairId, paidBy } = mail as Money;
        const from = (paidBy ?? [])
          .map((one) => `${one.displayName} ${yuan(one.amountCents)}「${one.note}」`)
          .join('、');
        tell(
          'money',
          [personId, ...(paidBy ?? []).map(({ id }) => id)],
          affairId === undefined
            ? `${who(personId)} 收到从${town(fromTown)}汇来的 ${yuan(amountCents)}${from === '' ? '' : `：${from}`}`
            : `${who(personId)} 从${town(fromTown)}汇来 ${yuan(amountCents)}，还 ${affairId}`,
          true,
        );
        break;
      }
      case 'ResidentDepartedForTown': {
        const { journey } = event.payload;
        const { who: name, how, road, cash } = moved(journey);
        tell('move', [journey.actorId], `${name} 动身${how}，${road}，带了 ${cash}`, true);
        break;
      }
      case 'ResidentArrivedFromTown': {
        const { journey } = event.payload;
        const { who: name, how, road } = moved(journey);
        tell('move', [journey.actorId], `${name} ${road}，到了（${how}）`, true);
        break;
      }
    }
  }
  return out;
}
