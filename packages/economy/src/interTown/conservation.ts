/**
 * The civilization conservation checks CV1–CV3 (W5 block Ⅰ, RFC W5 §4). Pure: numbers in, named
 * failures out (empty when the invariant holds). The coordinator reads the numbers at every epoch
 * checkpoint; a failure stops the run.
 *
 * - CV1 `Σ M0_t + Escrow + Travel = Σ M0_t(0) + Σ World_t` to the cent.
 * - CV2 per commodity `Σ Stock_t + Transit = Σ Stock_t(0) + Σ localNet_t` (no loss on the line).
 * - CV3 per ordered pair (A sells, B buys): A's dispatches to B = B's arrivals from A + goods on the
 *   line A→B; B's escrow paid to A less refunds = A's settlements from B + escrow B→A.
 */
import type { CivConservationFailure, CivTownGoodsReading, CivTownMoneyReading } from './contracts';
import type { InterTownCustodyFold } from './custody';

const fail = (invariant: CivConservationFailure['invariant'], detail: string) => ({
  invariant,
  detail,
});

export function civMoneyConservationFailures(input: {
  readonly towns: readonly CivTownMoneyReading[];
  readonly escrowCents: number;
  readonly travelCents: number;
}): CivConservationFailure[] {
  let left = input.escrowCents + input.travelCents;
  let right = 0;
  for (const town of input.towns) {
    for (const field of ['m0Cents', 'openingM0Cents', 'worldNetCents'] as const)
      if (!Number.isSafeInteger(town[field]))
        return [fail('CV1', `not-cents:${town.townId}:${field}`)];
    left += town.m0Cents;
    right += town.openingM0Cents + town.worldNetCents;
  }
  return left === right ? [] : [fail('CV1', `gap:${left - right}`)];
}

const EPSILON = 1e-9;

export function civGoodsConservationFailures(input: {
  readonly goods: readonly CivTownGoodsReading[];
  readonly transit: Readonly<Record<string, number>>;
}): CivConservationFailure[] {
  const totals = new Map<string, number>();
  const add = (commodity: string, amount: number) =>
    totals.set(commodity, (totals.get(commodity) ?? 0) + amount);
  for (const reading of input.goods)
    add(reading.commodity, reading.stock - reading.openingStock - reading.localNet);
  for (const [commodity, quantity] of Object.entries(input.transit)) add(commodity, quantity);
  return [...totals]
    .filter(([, gap]) => Math.abs(gap) > EPSILON)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([commodity, gap]) => fail('CV2', `gap:${commodity}:${gap}`));
}

/** One town's cumulative trade with one counterparty town, read from its own committed facts. */
export type InterTownBilateralReading = {
  readonly townId: string;
  readonly counterparty: string;
  /** Goods this town dispatched to the counterparty, by commodity. */
  readonly dispatched: Readonly<Record<string, number>>;
  /** Goods that arrived here from the counterparty, by commodity. */
  readonly arrived: Readonly<Record<string, number>>;
  /** Escrow this town's buyers paid for the counterparty's goods. */
  readonly escrowPaidCents: number;
  /** Escrow returned here (refusals and defaults) by the counterparty. */
  readonly refundsCents: number;
  /** Settlements this town's sellers received from the counterparty's buyers. */
  readonly settlementsCents: number;
};

export function civBilateralMirrorFailures(input: {
  readonly readings: readonly InterTownBilateralReading[];
  readonly custody: Pick<InterTownCustodyFold, 'escrowByPair' | 'transitByPair'>;
}): CivConservationFailure[] {
  const byPair = new Map(
    input.readings.map((reading) => [`${reading.townId}>${reading.counterparty}`, reading]),
  );
  const pairs = new Set<string>();
  for (const reading of input.readings) {
    pairs.add(`${reading.townId}>${reading.counterparty}`);
    pairs.add(`${reading.counterparty}>${reading.townId}`);
  }
  for (const key of Object.keys(input.custody.escrowByPair)) pairs.add(key);
  for (const key of Object.keys(input.custody.transitByPair)) pairs.add(key);
  const failures: CivConservationFailure[] = [];
  for (const pair of [...pairs].sort()) {
    const [seller, buyer] = pair.split('>') as [string, string];
    const sellerSide = byPair.get(`${seller}>${buyer}`);
    const buyerSide = byPair.get(`${buyer}>${seller}`);
    // Goods, seller → buyer.
    const transit = input.custody.transitByPair[`${seller}>${buyer}`] ?? {};
    const commodities = new Set([
      ...Object.keys(sellerSide?.dispatched ?? {}),
      ...Object.keys(buyerSide?.arrived ?? {}),
      ...Object.keys(transit),
    ]);
    for (const commodity of [...commodities].sort()) {
      const gap =
        (sellerSide?.dispatched[commodity] ?? 0) -
        (buyerSide?.arrived[commodity] ?? 0) -
        (transit[commodity] ?? 0);
      if (Math.abs(gap) > EPSILON)
        failures.push(fail('CV3', `goods:${seller}>${buyer}:${commodity}:${gap}`));
    }
    // Money, buyer → seller.
    const paid = (buyerSide?.escrowPaidCents ?? 0) - (buyerSide?.refundsCents ?? 0);
    const settled = sellerSide?.settlementsCents ?? 0;
    const escrow = input.custody.escrowByPair[`${buyer}>${seller}`] ?? 0;
    if (paid !== settled + escrow)
      failures.push(fail('CV3', `money:${buyer}>${seller}:${paid - settled - escrow}`));
  }
  return failures;
}
