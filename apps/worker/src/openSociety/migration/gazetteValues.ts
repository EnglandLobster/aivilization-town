/**
 * The numbers a town's gazette may carry (W5 block Ⅱ, `town-gazette-v1`, RFC W5 D11): only what
 * the town has already made public. Each value is read from a public source of this town and
 * nowhere else; a source that has published nothing yields no value (`no-data`), never a zero.
 *
 * - `population`: people present here (the public register; sojourners are present).
 * - `medianWageCents`: the median base wage of the town's published occupation pay table.
 * - `cpiIndex`: the price index of the latest public-statistics release.
 * - `personalTaxScale` / `businessTaxScale`: the published top income-tax rate and the trade-tax
 *   rate, in basis points (the law, not a model of it).
 * - `postedDepositRateBps` / `postedLoanRateBps`: the best rates commercial banks posted (any
 *   product named for deposits or loans); without a posting, the public bank's terms, annualised.
 * - `immigrationVacancies`: beds a newcomer could rent now.
 *
 * Beside them, who takes people: the same posts and firms the town's own job table lists.
 */
import type { GazetteField, GazetteOpening } from '@aivilization/governance';
import { civPopulationOf, type TownDefinition, type WorldProjection } from '@aivilization/world';
import { readCityLedgerFamily } from '../city/cityState';
import { homesWithRoom, openPositions } from '../newcomers/townOpenings';
import type { OpenSocietyState } from '../types';

const median = (values: readonly number[]): number | undefined => {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const bps = (rate: number | undefined): number | undefined =>
  rate === undefined || !Number.isFinite(rate) ? undefined : Math.round(rate * 10_000);

export function publishedGazetteValues(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
}): Partial<Record<GazetteField, number>> {
  const world = input.state.world;
  const definition = input.definition;
  const present = civPopulationOf(world).present.length;
  const wages = (definition?.society.occupations.occupations ?? []).map(
    (occupation) => occupation.baseWage,
  );
  const wage = median(wages);
  const releases = Object.values(
    readCityLedgerFamily(input.state.w3?.families.cityLedger).book.releases,
  );
  const latest = [...releases].sort(
    (a, b) => b.publishedAt - a.publishedAt || b.revision - a.revision,
  )[0];
  const tax = definition?.society.tax;
  const brackets = tax?.incomeTaxBrackets ?? [];
  const topIncome = brackets.length === 0 ? undefined : Math.max(...brackets.map((b) => b.rate));
  const bank = definition?.credit.bank;
  const vacant = homesWithRoom(input.state, definition).reduce((sum, home) => sum + home.beds, 0);
  const values: Partial<Record<GazetteField, number | undefined>> = {
    population: present,
    medianWageCents: wage === undefined ? undefined : Math.round(wage),
    cpiIndex: latest?.priceIndex,
    personalTaxScale: bps(topIncome),
    businessTaxScale: bps(tax?.tradeTaxRate),
    postedDepositRateBps: bps(bank === undefined ? undefined : bank.depositDailyInterestRate * 365),
    postedLoanRateBps: bps(bank === undefined ? undefined : bank.loanDailyInterestRate * 365),
    immigrationVacancies: vacant,
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

/** Who takes people here now, as anybody in town can read it. */
export const publishedOpenings = (world: WorldProjection): readonly GazetteOpening[] =>
  openPositions(world)
    .filter(({ byTheDay }) => byTheDay === undefined)
    .map(({ name, open, wageCents, forHours, asks }) => ({
      name,
      open,
      wageCents,
      ...(forHours === undefined ? {} : { forHours }),
      ...(asks === undefined ? {} : { asks }),
    }));
