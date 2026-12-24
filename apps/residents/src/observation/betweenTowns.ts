/**
 * What passed between a town and the others, told from the town's own committed events: goods bought
 * and sold, letters, money sent, people who came and went. For the story only (`story.ts`).
 */
import type { InterTownContractAcceptedPayload, WorldEvent } from '@aivilization/world';

export type Crossing = {
  readonly at: number;
  readonly kind: 'trade' | 'letter' | 'money' | 'move';
  /** Those it is about, whichever town they live in. */
  readonly people: readonly string[];
  readonly text: string;
  /** Told once of the two towns that saw it, when all of them are told together. */
  readonly told: boolean;
};
type Contract = InterTownContractAcceptedPayload['contract'];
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
  const contracts = new Map<string, Contract & { readonly side: 'buyer' | 'seller' }>();
  const goods = ({ commodity, quantity }: Contract) => `${commodity} ×${quantity}`;
  const buyer = (one: Contract) => who(one.buyerEnterpriseId ?? one.buyerId);
  const moved = ({ actorId, fromTown, toTown, mode, returning, cashCents }: Journey) => ({
    who: who(actorId),
    how: returning ? '回家' : mode === 'settle' ? '搬家' : '去暂住',
    road: `从${town(fromTown)}到${town(toTown)}`,
    cash: yuan(cashCents),
  });
  const out: Crossing[] = [];
  for (const { at, event } of events) {
    const tell = (kind: Crossing['kind'], people: readonly string[], text: string, told: boolean) =>
      out.push({ at, kind, people, text, told });
    const trade = (contractId: string, text: (one: Contract) => string) => {
      const one = contracts.get(contractId);
      if (one !== undefined)
        tell(
          'trade',
          [one.side === 'buyer' ? one.buyerId : one.sellerId],
          text(one),
          one.side === 'buyer',
        );
    };
    switch (event.type) {
      case 'InterTownOfferPosted': {
        const { offer } = event.payload;
        tell(
          'trade',
          [offer.sellerId],
          `${who(offer.sellerEnterpriseId ?? offer.sellerId)} 向别的镇挂出 ${offer.commodity} ×${offer.quantity}，每份 ${yuan(offer.unitPriceCents)}`,
          true,
        );
        break;
      }
      case 'InterTownContractAccepted': {
        const { contract, side } = event.payload;
        contracts.set(contract.contractId, { ...contract, side });
        if (side === 'buyer')
          trade(
            contract.contractId,
            (one) =>
              `${buyer(one)} 向${town(one.sellerTown)}订了 ${goods(one)}，货款 ${yuan(one.escrowCents)}`,
          );
        break;
      }
      case 'InterTownShipmentDispatched':
        trade(event.payload.contractId, (one) => `${goods(one)} 发往${town(one.buyerTown)}`);
        break;
      case 'InterTownShipmentArrived':
        trade(
          event.payload.contractId,
          (one) => `${buyer(one)} 从${town(one.sellerTown)}买的 ${goods(one)} 到了`,
        );
        break;
      case 'InterTownSettlementReceived':
        trade(
          event.payload.contractId,
          (one) => `卖给${town(one.buyerTown)}的 ${goods(one)} 收到货款 ${yuan(one.escrowCents)}`,
        );
        break;
      case 'InterTownEscrowRefunded':
        trade(
          event.payload.contractId,
          (one) => `${buyer(one)} 向${town(one.sellerTown)}订的 ${goods(one)} 没有货，钱退回来了`,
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
