import type { Offer } from '@aivilization/commerce';
import { goodsLeftOnSale, type WorldProjection } from '@aivilization/world';

/** Something a shopper has set out for: money for it, and which goods are that. */
export type Errand = {
  readonly cents: number;
  /** So many pieces at most; absent: as many as the money buys. */
  readonly units?: number;
  readonly wants: (commodity: string) => boolean;
};

/**
 * People from outside the residents go round the town's counters and stalls: each buys what they
 * set out for where they come by it, while the money for it lasts. They pay `most` for a good at
 * most and leave each seller's share of what is on sale behind. Returns the units by offer.
 */
export function shopRound(input: {
  readonly world: WorldProjection;
  readonly errands: Iterable<Errand>;
  readonly most: (commodity: string) => number;
  /** Of what an offer has, how much they may take away between them. */
  readonly share?: (commodity: string) => number;
  readonly random: { nextFloat(): number };
}): ReadonlyMap<string, number> {
  const { world, random, most, share = () => 1 } = input;
  const { left, takeOne } = goodsLeftOnSale(world);
  const counters = Object.values(world.residentCommerce?.offers ?? {})
    .filter((offer) => offer.unitPrice > 0 && offer.unitPrice <= most(offer.commodity))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap((offer): { offer: Offer; quota: number }[] => {
      const onSale = left(offer);
      const quota = onSale * share(offer.commodity) * (onSale >= 2 ? 0.5 : 1);
      return quota < 1 ? [] : [{ offer, quota }];
    });
  const bought = new Map<string, number>();
  for (const { cents, wants, units = Infinity } of input.errands) {
    let purse = cents;
    const theirs = counters.filter(({ offer }) => wants(offer.commodity));
    for (let n = 0; n < units; n += 1) {
      const open = theirs.filter(
        ({ offer, quota }) =>
          offer.unitPrice <= purse && left(offer) >= 1 && (bought.get(offer.id) ?? 0) + 1 <= quota,
      );
      if (open.length === 0) break;
      const { offer } = open[Math.floor(random.nextFloat() * open.length)]!;
      takeOne(offer);
      purse -= offer.unitPrice;
      bought.set(offer.id, (bought.get(offer.id) ?? 0) + 1);
    }
  }
  return bought;
}
