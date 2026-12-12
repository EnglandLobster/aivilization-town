/**
 * `civ-scorecard-v1` (W5 block Ⅱ, RFC W5 §5): the pre-registered cross-town scorecard.
 *
 * The thresholds are frozen in `CIV_SCORECARD_TABLE` and the table is content-addressed; a result
 * on too small a sample is `no-data`, never a pass or a fail. Nothing here enters a prompt or a
 * rule: it is read after the fact, from the towns' own committed facts and gazettes.
 *
 * - L1 one price, L2 price gaps set the direction, L5 deposits follow posted rates: their inputs
 *   (per-contract unit prices against each town's local price, per-bank deposit flows) are not in
 *   the v7 stream block Ⅱ reads, so they report `no-data` with the missing input named.
 * - L3 voting with feet needs real wages (wage − rent) and no town publishes a rent yet: `no-data`.
 * - L4 tax and founding: the lowest-business-tax town's share of new registrations against its
 *   share of the population, once there are enough registrations.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { CivTownDay } from './observe';

export const CIV_SCORECARD_VERSION = 'civ-scorecard-v1' as const;

export const CIV_SCORECARD_TABLE = {
  version: CIV_SCORECARD_VERSION,
  L1: { minContracts: 20, freightSlackShare: 0.05 },
  L2: { minContracts: 20, lowToHighShare: 0.7 },
  L3: { minWeeks: 4, agreeingWeeksShare: 0.6 },
  L4: { minRegistrations: 10 },
  L5: { minFlows: 20 },
} as const;

export type CivScore =
  | { readonly status: 'no-data'; readonly reason: string }
  | {
      readonly status: 'pass' | 'fail';
      readonly value: number;
      readonly threshold: number;
      readonly sample: number;
    };

export type CivScorecard = {
  readonly version: typeof CIV_SCORECARD_VERSION;
  readonly tableDigest: string;
  readonly scores: Readonly<Record<'L1' | 'L2' | 'L3' | 'L4' | 'L5', CivScore>>;
};

export type CivScorecardTown = {
  readonly townId: string;
  readonly present: Readonly<Record<number, number>>;
  readonly wages: Readonly<Record<number, number>>;
  readonly founded: Readonly<Record<number, number>>;
  readonly days: readonly CivTownDay[];
};

const noData = (reason: string): CivScore => ({ status: 'no-data', reason });

function latest(values: Readonly<Record<number, number>>): number | undefined {
  const days = Object.keys(values).map(Number);
  return days.length === 0 ? undefined : values[Math.max(...days)];
}

function l4(towns: readonly CivScorecardTown[]): CivScore {
  const table = CIV_SCORECARD_TABLE.L4;
  const tax = towns.map((town) => {
    const gazette = [...town.days].reverse().find((day) => day.gazette !== 'no-data')?.gazette;
    return gazette === undefined || gazette === 'no-data' ? undefined : gazette.businessTaxScale;
  });
  if (tax.some((value) => value === undefined)) return noData('business-tax-not-published');
  const registrations = towns.map((town) =>
    Object.values(town.founded).reduce((sum, value) => sum + value, 0),
  );
  const total = registrations.reduce((sum, value) => sum + value, 0);
  if (total < table.minRegistrations) return noData(`registrations<${table.minRegistrations}`);
  const populations = towns.map((town) => latest(town.present));
  if (populations.some((value) => value === undefined)) return noData('population-not-published');
  const people = populations.reduce((sum: number, value) => sum + value!, 0);
  const lowest = tax.indexOf(Math.min(...(tax as number[])));
  const registrationShare = registrations[lowest]! / total;
  const populationShare = populations[lowest]! / people;
  return {
    status: registrationShare > populationShare ? 'pass' : 'fail',
    value: registrationShare,
    threshold: populationShare,
    sample: total,
  };
}

export function civScorecard(input: { readonly towns: readonly CivScorecardTown[] }): CivScorecard {
  return {
    version: CIV_SCORECARD_VERSION,
    tableDigest: canonicalJsonDigest(CIV_SCORECARD_TABLE),
    scores: {
      L1: noData('unit-prices-against-local-prices-not-in-v7'),
      L2: noData('unit-prices-against-local-prices-not-in-v7'),
      L3: noData('rent-not-published'),
      L4: l4(input.towns),
      L5: noData('per-bank-deposit-flows-not-in-v7'),
    },
  };
}
