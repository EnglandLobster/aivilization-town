/**
 * What a fishbowl firm takes in a month of ordinary trade, against the rent of its land
 * (opening-tenure-v1 calibration, owner request 2026-12-13): rent is paid out of trading income,
 * the opening cash only carries the first months.
 *
 * An ordinary month is the firm's share of the town's own month of demand, from the county
 * calibration's plan (`buildCountyV2Plan`: the daily basket by age band, expanded backwards
 * through the recipe graph, no exports): a producer makes its trade's recipes for that demand at
 * producer prices, a shop sells the counter goods households buy at the retail margin, firms of
 * one trade split it evenly; the road's passers-by (`passers-by-v1`) split evenly among the firms that
 * make their dishes. A producer whose goods the outside port takes (the definition's port list:
 * goods that can be carried away) also sells what its staff's remaining hours make to the outside
 * at the port's export price, inputs bought at its import price, up to the port's daily depth
 * (follow-up 2026-12-13: a carpenter lives on furniture sold out of town). Gross margin = sales −
 * purchases − the hands' wages (26 working days, 8 hours; the owner draws no wage). Content data
 * only, no behaviour.
 */
import {
  buildCountyV2Plan,
  COUNTY_V2_RETAIL_GOODS,
  type CountyV2Opening,
} from '../countyTown2024V2';
import { portUnitPrice } from '@aivilization/economy';
import type { PassersByTerms, TownDefinition } from '@aivilization/world';
import { g2ValueLevelPrice } from './valueLevel';

export type FirmMonth = {
  readonly firmId: string;
  readonly sales: number;
  readonly purchases: number;
  /** Of the gross margin, what sales to the outside port add (included in sales and purchases). */
  readonly exportMargin: number;
  readonly wages: number;
  readonly grossMargin: number;
  readonly rent: number;
  readonly afterRent: number;
  readonly cash: number;
};

const WORKING_DAYS = 26;
const HOURS_A_DAY = 8;

/** The most of an ordinary month's gross margin the land rent may take. */
export const FISHBOWL_RENT_SHARE = 0.25;
/** The least a lease of town land pays a month (a firm the town's own demand cannot carry). */
export const FISHBOWL_RENT_FLOOR = 10_000;

/**
 * The calibrated monthly rent: the opening's rent, but never more than a quarter of the firm's
 * ordinary gross margin (rounded down to whole 10 元); a firm whose ordinary month leaves no margin
 * pays the floor out of its opening cash. Only ever lowers the opening's rent.
 */
export function calibratedLandRent(month: Pick<FirmMonth, 'grossMargin' | 'rent'>): number {
  const ceiling =
    Math.floor((Math.max(0, month.grossMargin) * FISHBOWL_RENT_SHARE) / 1_000) * 1_000;
  return Math.min(month.rent, Math.max(FISHBOWL_RENT_FLOOR, ceiling));
}
const price = (good: string) => g2ValueLevelPrice(good);
const retailOf = (good: string) =>
  COUNTY_V2_RETAIL_GOODS.has(good) ? Math.round(price(good) * 1.2) : price(good);

export function fishbowlFirmMonths(
  definition: TownDefinition,
  opening: CountyV2Opening,
  /** passers-by-v1: diners from the road, shared evenly by the firms that make their dishes. */
  passersBy?: PassersByTerms,
): readonly FirmMonth[] {
  const plan = buildCountyV2Plan(opening, 0, 30);
  const recipes = definition.w1?.production.recipes ?? [];
  const sameTrade = (tag: string | undefined) =>
    opening.enterprises.filter((other) => other.industryTag === tag).length;
  const rentOf = new Map(
    (definition.w1?.land.leases ?? []).map((lease) => [lease.lesseeId, lease.rentPerPeriod]),
  );
  return opening.enterprises.map((firm) => {
    const share = 1 / Math.max(1, sameTrade(firm.industryTag));
    let sales = 0;
    let purchases = 0;
    const own = recipes.filter((recipe) => recipe.industryTag === firm.industryTag);
    if (own.length > 0)
      for (const recipe of own) {
        const sessions = (plan.sessions[recipe.id] ?? 0) * share;
        for (const [good, quantity] of Object.entries(recipe.outputs))
          sales += sessions * quantity * price(good);
        for (const [good, quantity] of Object.entries(recipe.byproducts ?? {}))
          sales += sessions * quantity * price(good);
        for (const [good, quantity] of Object.entries(recipe.inputs))
          purchases += sessions * quantity * price(good);
      }
    else
      for (const [good, quantity] of Object.entries(plan.householdDemand)) {
        if (!COUNTY_V2_RETAIL_GOODS.has(good)) continue;
        sales += quantity * share * retailOf(good);
        purchases += quantity * share * price(good);
      }
    // Passers-by: a month of the road's diners, split among the firms whose trade makes a dish on
    // their menu, each selling its own line (else the first dish its trade makes) at retail.
    const dishes = new Set((passersBy?.meals ?? []).flatMap((m) => m.menu.map((d) => d.commodity)));
    const serving = (other: (typeof opening.enterprises)[number]) => {
      const trade = recipes.filter((recipe) => recipe.industryTag === other.industryTag);
      return (
        trade.find(
          (recipe) =>
            recipe.id === other.productionRecipeId &&
            Object.keys(recipe.outputs).some((good) => dishes.has(good)),
        ) ?? trade.find((recipe) => Object.keys(recipe.outputs).some((good) => dishes.has(good)))
      );
    };
    const dish = serving(firm);
    if (dish !== undefined) {
      const servers = opening.enterprises.filter((other) => serving(other) !== undefined).length;
      const diners =
        ((passersBy?.meals ?? []).reduce((sum, meal) => sum + meal.diners, 0) * 30) /
        Math.max(1, servers);
      const [good, perSession] = Object.entries(dish.outputs).find(([g]) => dishes.has(g))!;
      const sessions = diners / perSession;
      sales += diners * retailOf(good);
      for (const [input, quantity] of Object.entries(dish.inputs))
        purchases += sessions * quantity * price(input);
    }
    // Exports: the staff's hours the town's demand leaves, on the trade's best recipe for the port.
    let exportMargin = 0;
    const port = definition.w1?.port;
    if (port !== undefined && own.length > 0) {
      const goods = new Map(port.goods.map((good) => [good.commodity, good]));
      const at = (good: string, direction: 'import' | 'export') => {
        const terms = goods.get(good);
        if (terms === undefined) return direction === 'import' ? price(good) : undefined;
        return portUnitPrice(port, terms, direction, terms.path.referencePrice);
      };
      const staff = 1 + firm.employeeIds.length;
      let hoursLeft = staff * HOURS_A_DAY * WORKING_DAYS;
      for (const recipe of own) {
        const workMs = recipe.skillRequirements[0]?.workMs ?? 0;
        hoursLeft -= ((plan.sessions[recipe.id] ?? 0) * share * workMs) / 3_600_000;
      }
      const best = own
        .flatMap((recipe) => {
          const outputs = Object.entries(recipe.outputs);
          const workMs = recipe.skillRequirements[0]?.workMs ?? 0;
          if (outputs.length === 0 || !(workMs > 0)) return [];
          let unitSales = 0;
          let depth = Infinity;
          for (const [good, quantity] of outputs) {
            const unit = at(good, 'export');
            if (unit === undefined) return [];
            unitSales += unit * quantity;
            depth = Math.min(depth, (goods.get(good)!.dailyExportDepth * 30) / quantity);
          }
          const unitCost = Object.entries(recipe.inputs).reduce(
            (sum, [good, quantity]) => sum + (at(good, 'import') ?? 0) * quantity,
            0,
          );
          const unitMargin = unitSales - unitCost;
          return unitMargin > 0 ? [{ unitSales, unitCost, unitMargin, workMs, depth }] : [];
        })
        .sort((a, b) => b.unitMargin / b.workMs - a.unitMargin / a.workMs)[0];
      if (best !== undefined && hoursLeft > 0) {
        const units = Math.min((hoursLeft * 3_600_000) / best.workMs, best.depth * share);
        sales += units * best.unitSales;
        purchases += units * best.unitCost;
        exportMargin = units * best.unitMargin;
      }
    }
    const wages = opening.employmentContracts
      .filter((contract) => contract.employerId === firm.id && contract.employeeId !== firm.ownerId)
      .reduce((sum, contract) => sum + contract.dailyWage * WORKING_DAYS, 0);
    const grossMargin = sales - purchases - wages;
    const rent = rentOf.get(firm.id) ?? 0;
    return {
      firmId: firm.id,
      sales: Math.round(sales),
      purchases: Math.round(purchases),
      exportMargin: Math.round(exportMargin),
      wages,
      grossMargin: Math.round(grossMargin),
      rent,
      afterRent: Math.round(grossMargin - rent),
      cash: firm.cash,
    };
  });
}
