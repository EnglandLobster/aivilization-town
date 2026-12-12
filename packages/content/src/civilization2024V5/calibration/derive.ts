/**
 * Derive one civ-v5 member town from `county-town-2024-v3` (W5 block Ⅱ, RFC W5 §9). Pure data.
 *
 * 1. Namespace: every founding resident id (and every place in the definition that names one) gets
 *    the town's prefix, so an actorId is unique across the civilization (D6, CF3).
 * 2. The town's parameters (`parameters.ts`): tax law, public budget, public-bank rates, the
 *    world port, and the opening commercial banks (W4 banking terms with their head offices).
 * 3. Two stations (passenger and freight, CF6) and one bank place per opening bank, in the seat.
 * 4. The `civ` part: federation membership with the civ-v5 lines, inter-town trade, migration and
 *    the daily gazette at midnight.
 *
 * The definition id is `civilization-2024-v5/<town>` (with `:n<N>:<seed>` off the defaults). The
 * county opening transcript (households, firms, leases) is the county opening for the same size and
 * seed under the same resident namespace (`civV5OpeningOfDefinition`), so a member founds with its
 * private firms, employees and households like the county town it derives from (W5.F).
 */
import type { TownDefinition } from '@aivilization/world';
import {
  COUNTY_V2_DEFAULT_SEED,
  countyTownV2Opening,
  type CountyV2Opening,
  type CountyV2Size,
} from '../../countyTown2024V2';
import { countyTownV3DefinitionFor } from '../../countyTown2024V3';
import { METRO_V4_BANKING_CALIBRATION } from '../../metro2024V4/clauses/banking';
import { deepFreeze } from '../../deepFreeze';
import { CIVILIZATION_2024_V5_ID, civV5FederationTerms } from '../civilization';
import { civV5Prefix, namespacedId, type CivV5TownId } from '../namespace';
import { CIV_V5_TOWN_PARAMETERS } from './parameters';

export const CIV_V5_DEFAULT_TOWN_SIZE: CountyV2Size = 150;

/** `civilization-2024-v5/<town>`, with `:n<N>:<seed>` when the size or seed is not the default. */
export function civV5TownDefinitionId(townId: CivV5TownId, n: number, seed: string): string {
  const base = `${CIVILIZATION_2024_V5_ID}/${townId}`;
  return n === CIV_V5_DEFAULT_TOWN_SIZE && seed === COUNTY_V2_DEFAULT_SEED
    ? base
    : `${base}:n${n}:${seed}`;
}

/** Replace every string equal to a key of `ids` (values and record keys), recursively. */
function renamed<T>(value: T, ids: ReadonlyMap<string, string>): T {
  const walk = (input: unknown): unknown => {
    if (typeof input === 'string') return ids.get(input) ?? input;
    if (Array.isArray(input)) return input.map(walk);
    if (input !== null && typeof input === 'object')
      return Object.fromEntries(
        Object.entries(input).map(([key, entry]) => [ids.get(key) ?? key, walk(entry)]),
      );
    return input;
  };
  return walk(value) as T;
}

/** Every county resident id → its namespaced id in `townId`. */
function residentNamespace(
  residents: readonly { readonly id: string }[],
  townId: CivV5TownId,
): ReadonlyMap<string, string> {
  const prefix = civV5Prefix(townId);
  return new Map(residents.map((resident) => [resident.id, namespacedId(prefix, resident.id)]));
}

const MEMBER_ID = /^civilization-2024-v5\/(qingshui|dongdu|beiling)(?::n(\d+):(.+))?$/u;

/**
 * The county opening a civ-v5 member was derived from (W5.F): the county opening for the member's
 * size and seed, with every resident id in the member's namespace, so the county founding reader
 * materialises the same private firms, employees, households and leases. Any other id (including a
 * fixture built on a member, such as the golden federation's `+golden-federation-v1`) has none.
 */
export function civV5OpeningOfDefinition(definition: TownDefinition): CountyV2Opening | undefined {
  const match = MEMBER_ID.exec(definition.id);
  if (match === null) return undefined;
  const townId = match[1] as CivV5TownId;
  const population = definition.founding.population;
  if (population.kind !== 'explicit') return undefined;
  const n = match[2] === undefined ? CIV_V5_DEFAULT_TOWN_SIZE : Number(match[2]);
  const seed = match[3] ?? COUNTY_V2_DEFAULT_SEED;
  if (population.residents.length !== n)
    throw new Error(`civ-v5-opening-mismatch:${definition.id}`);
  const opening = countyTownV2Opening(n as CountyV2Size, seed);
  return renamed(opening, residentNamespace(opening.residents, townId));
}

const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

export function civV5TownDefinitionFor(
  townId: CivV5TownId,
  n: CountyV2Size = CIV_V5_DEFAULT_TOWN_SIZE,
  seed: string = COUNTY_V2_DEFAULT_SEED,
): TownDefinition {
  const base = countyTownV3DefinitionFor(n, seed);
  const prefix = civV5Prefix(townId);
  const parameters = CIV_V5_TOWN_PARAMETERS[townId];
  const population = base.founding.population;
  if (population.kind !== 'explicit') throw new Error('civ-v5-county-population-not-explicit');
  const town = renamed(base, residentNamespace(population.residents, townId));
  const federation = civV5FederationTerms(townId);
  const spatial = town.spatial;
  if (spatial.layout !== 'explicit-areas') throw new Error('civ-v5-county-layout');
  const seat = spatial.places[0]!;
  const gateway =
    spatial.areas.find((area) => area.areaId === seat.areaId)?.gatewayLocationId ?? seat.locationId;
  const bankPlaces = parameters.commercialBanks.map((bank, index) => ({
    locationId: namespacedId(prefix, `bank-${index + 1}`),
    name: bank.name,
    type: '超市',
    capacity: 60,
    areaId: seat.areaId,
  }));
  const stationPlace = (locationId: string, name: string) => ({
    locationId,
    name,
    type: '镇口',
    capacity: 200,
    areaId: seat.areaId,
  });
  // Officers: the last adults of the founding order (no ward, no opening post), one per bank.
  const adults =
    town.founding.population.kind === 'explicit'
      ? town.founding.population.residents
          .filter((resident) => resident.background !== 'dependent')
          .map((resident) => resident.id)
          .reverse()
      : [];
  const openingBanks = parameters.commercialBanks.map((bank, index) => ({
    bankId: namespacedId(prefix, `bank-${index + 1}`),
    name: bank.name,
    headOfficePlaceId: bankPlaces[index]!.locationId,
    paidInCapitalCents: bank.paidInCapitalCents,
    officerIds: [adults[index]!],
  }));
  const tax = town.society.tax;
  const w1 = town.w1;
  return deepFreeze({
    ...town,
    id: civV5TownDefinitionId(townId, n, seed),
    society: {
      ...town.society,
      tax: {
        ...tax,
        incomeTaxBrackets: tax.incomeTaxBrackets.map((bracket) => ({
          ...bracket,
          rate: round6(bracket.rate * parameters.personalTaxScale),
        })),
        tradeTaxRate: round6(tax.tradeTaxRate * parameters.businessTaxScale),
      },
    },
    credit: {
      ...town.credit,
      bank: {
        ...town.credit.bank,
        depositDailyInterestRate: parameters.publicBank.depositAnnualRate / 365,
        loanDailyInterestRate: parameters.publicBank.loanAnnualRate / 365,
      },
    },
    founding: {
      ...town.founding,
      endowment: {
        ...town.founding.endowment,
        treasury: Math.round(town.founding.endowment.treasury * parameters.publicBudgetScale),
      },
    },
    spatial: {
      ...spatial,
      places: [
        ...spatial.places,
        stationPlace(federation.passengerStationId, '客运站'),
        stationPlace(federation.freightStationId, '货运站'),
        ...bankPlaces,
      ],
      // W5.F: the new places are walkable (CF6): each links to the seat's gateway, as every county
      // place reaches the rest of the town. Without links a resident could not walk to a station.
      links: [
        ...spatial.links,
        ...[federation.passengerStationId, federation.freightStationId].map((to) => ({
          from: gateway,
          to,
          travelDurationSeconds: 240,
        })),
        ...bankPlaces.map((place) => ({
          from: gateway,
          to: place.locationId,
          travelDurationSeconds: 180,
        })),
      ],
    },
    ...(w1 === undefined
      ? {}
      : {
          w1: {
            ...w1,
            port: {
              ...w1.port,
              portDistanceKm: parameters.port.distanceKm,
              goods: w1.port.goods.map((good) => ({
                ...good,
                importMarkup: parameters.port.importMarkup,
                exportDiscount: parameters.port.exportDiscount,
                dailyImportDepth: Math.round(good.dailyImportDepth * parameters.port.depthScale),
                dailyExportDepth: Math.round(good.dailyExportDepth * parameters.port.depthScale),
              })),
            },
            sectorTax: {
              ...w1.sectorTax,
              items: w1.sectorTax.items.map((item) => ({
                ...item,
                rateBps: Math.round(item.rateBps * parameters.businessTaxScale),
              })),
            },
          },
        }),
    w4: {
      ...town.w4,
      banking: {
        ...METRO_V4_BANKING_CALIBRATION,
        bank: { ...METRO_V4_BANKING_CALIBRATION.bank, openingBanks },
      },
    },
    civ: {
      trade: { federation, trade: { version: 'inter-town-trade-v1' } },
      migration: {
        migration: { version: 'inter-town-migration-v1' },
        gazette: { version: 'town-gazette-v1', publishMinute: 0 },
      },
    },
  });
}
