/**
 * The founding part of a town definition owned by world: what each settlement brings to the
 * town-wide accounts (treasury, bank reserves, the outside market's pools) and who the town starts
 * with (`./townPopulation`). Founding only; nothing here runs after a town exists.
 */
import type { GoodsCatalog } from '@aivilization/economy';
import type { AreaId } from './areas';
import { assertPopulationTerms, type PopulationTerms } from './townPopulation';
import type { TownSettlement } from './townSpatial';

/** What one settlement (a district, or an area holding places) brings to the town's accounts. */
export type TownEndowment = {
  readonly treasury: number;
  readonly bankReserves: number;
  /** Each marketed good's pool: goods and currency reserves, unless the good has its own below. */
  readonly marketCommodityReserve: number;
  readonly marketCurrencyReserve: number;
  readonly marketReservesByGood?: Readonly<
    Record<string, { readonly commodityReserve: number; readonly currencyReserve: number }>
  >;
};

export type FoundingTerms = {
  /** The hour of the first day the town opens at, in ms since its midnight; absent: midnight. */
  readonly opensAt?: number;
  /** Every settlement's endowment; a town of S settlements has S times it. */
  readonly endowment: TownEndowment;
  /** Endowments of named areas' settlements instead (explicit layouts), so places can differ. */
  readonly endowmentByArea?: Readonly<Record<string, TownEndowment>>;
  readonly population: PopulationTerms;
};

/** Throws `invalid-founding-terms:<detail>` (or the population terms' own error). */
export function assertFoundingTerms(terms: FoundingTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-founding-terms:${detail}`);
  };
  if (typeof terms !== 'object' || terms === null) fail('shape');
  const endowment = (e: TownEndowment, where: string) => {
    const amounts = [e.treasury, e.bankReserves];
    if (!amounts.every((n) => Number.isFinite(n) && n >= 0)) fail(`endowment:${where}`);
    const reserves = [
      [e.marketCommodityReserve, e.marketCurrencyReserve],
      ...Object.values(e.marketReservesByGood ?? {}).map((r) => [
        r.commodityReserve,
        r.currencyReserve,
      ]),
    ].flat();
    if (!reserves.every((n) => Number.isFinite(n) && n > 0)) fail(`market-reserves:${where}`);
  };
  endowment(terms.endowment ?? fail('endowment'), 'settlement');
  for (const [area, e] of Object.entries(terms.endowmentByArea ?? {})) endowment(e, area);
  if (
    terms.opensAt !== undefined &&
    !(Number.isSafeInteger(terms.opensAt) && terms.opensAt >= 0 && terms.opensAt < 86_400_000)
  )
    fail('opens-at');
  assertPopulationTerms(terms.population);
}

/** Goods every endowment names, for the definition's cross-checks. */
export function endowmentGoods(terms: FoundingTerms): string[] {
  return [
    ...new Set(
      [terms.endowment, ...Object.values(terms.endowmentByArea ?? {})].flatMap((e) =>
        Object.keys(e.marketReservesByGood ?? {}),
      ),
    ),
  ];
}

/** The endowment of one settlement. */
export function settlementEndowment(
  terms: FoundingTerms,
  settlement: Pick<TownSettlement, 'areaId'>,
): TownEndowment {
  return (
    (settlement.areaId === undefined ? undefined : terms.endowmentByArea?.[settlement.areaId]) ??
    terms.endowment
  );
}

/**
 * Treasury and bank reserves summed over the settlements. `treasuryPerSettlement` replaces each
 * settlement's treasury (a founding input such as an experiment's economy shape).
 */
export function foundingAccounts(
  terms: FoundingTerms,
  settlements: readonly Pick<TownSettlement, 'areaId'>[],
  treasuryPerSettlement?: number,
): { readonly treasury: number; readonly bankReserves: number } {
  let treasury = 0;
  let bankReserves = 0;
  for (const settlement of settlements) {
    const e = settlementEndowment(terms, settlement);
    treasury += treasuryPerSettlement ?? e.treasury;
    bankReserves += e.bankReserves;
  }
  return { treasury, bankReserves };
}

/** One pool per good the outside market trades (`marketed !== false`), in catalog order. */
export function foundingMarketPools(
  terms: FoundingTerms,
  goods: GoodsCatalog,
  settlements: readonly Pick<TownSettlement, 'areaId'>[],
): {
  readonly commodity: string;
  readonly commodityReserve: number;
  readonly currencyReserve: number;
}[] {
  return goods.goods
    .filter((good) => good.marketed !== false)
    .map((good) => {
      let commodityReserve = 0;
      let currencyReserve = 0;
      for (const settlement of settlements) {
        const e = settlementEndowment(terms, settlement);
        const own = e.marketReservesByGood?.[good.name];
        commodityReserve += own?.commodityReserve ?? e.marketCommodityReserve;
        currencyReserve += own?.currencyReserve ?? e.marketCurrencyReserve;
      }
      return { commodity: good.name, commodityReserve, currencyReserve };
    });
}

/** Areas the endowments name, for the definition's cross-checks. */
export function endowmentAreas(terms: FoundingTerms): AreaId[] {
  return Object.keys(terms.endowmentByArea ?? {}) as AreaId[];
}
