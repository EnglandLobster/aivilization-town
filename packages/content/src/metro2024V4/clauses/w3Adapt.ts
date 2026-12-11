/**
 * Block Ⅱ's `metro-town-2024-v4` clause: the W3 clauses adapted to the five districts (functional
 * districts with their utility networks, cross-district transit, carriage, migrants and
 * naturalization, and the constitution with the four W3 offices, the `property-holding` tax base
 * and the two scoped district institutions; RFC W4 §9).
 *
 * Owned by block Ⅱ. `METRO_V4_W3` stays `undefined` while the Wave 0 skeleton seam pins the metro
 * profile with every W3 key off (`w4Seams.test.ts`); the filled clause is `metroV4W3Clause`.
 *
 * Adaptation notes (each a W4.F item, never a silent change of a W3 file):
 * - W3's district `function` is a closed set of the county's three; the CBD maps to
 *   `old-town-center` (commercial and civic core) and the south new town to `west-residential`
 *   (residential with schools). The metro's own district functions stay in `spatial.ts`.
 * - Clauses that need the W1/W2 parts the skeleton does not mount (composites, patents, franchise,
 *   permits, land grants, property transfer, mortgages, construction, field diffusion) are left out.
 */
import type { W3Terms } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import {
  COUNTY_V3_CLAIMS,
  COUNTY_V3_COVENANTS,
  COUNTY_V3_CUSTODY,
  COUNTY_V3_ENTERPRISE_LEDGER,
  COUNTY_V3_HIGHER_LAW,
  COUNTY_V3_INSOLVENCY,
} from '../../countyTown2024V3/clauses/institutions';
import {
  COUNTY_V3_CARRIAGE,
  COUNTY_V3_NATURALIZATION,
  COUNTY_V3_SUBSCRIPTIONS,
} from '../../countyTown2024V3/clauses/mobility';
import type { MetroV4OpeningSector } from '../calibration/openingSector';
import {
  METRO_V4_DISTRICT_OFFICE_BUDGET_PER_RESIDENT,
  METRO_V4_PROPERTY_HOLDING,
  METRO_V4_PUBLIC_DEBT_LAW,
} from '../calibration/parameters';
import type { MetroV4Size } from '../scale';
import {
  METRO_V4_DISTRICTS,
  METRO_V4_GATEWAY_ID,
  metroV4Places,
  type MetroV4DistrictId,
} from '../spatial';
import { METRO_V4_DISTRICT_OFFICES } from './districtAdmin';

const DAY = 86_400_000;

export const METRO_V4_W3: W3Terms | undefined = undefined;

/** W3's closed district functions (see the adaptation notes above). */
const W3_FUNCTION: Readonly<
  Record<MetroV4DistrictId, 'old-town-center' | 'west-residential' | 'east-industrial-logistics'>
> = {
  'district-old-core': 'old-town-center',
  'district-cbd': 'old-town-center',
  'district-west-residential': 'west-residential',
  'district-east-industrial-logistics': 'east-industrial-logistics',
  'district-south-science-education': 'west-residential',
};

/** Hub-to-hub walking seconds (the skeleton's matrix) as metres at a 1.25 m/s walking pace. */
const HUB_SECONDS: Readonly<Record<string, number>> = {
  'old/cbd': 480,
  'old/west': 600,
  'old/east': 900,
  'old/south': 900,
  'cbd/west': 600,
  'cbd/east': 900,
  'cbd/south': 720,
  'west/east': 1_200,
  'west/south': 1_200,
  'east/south': 1_500,
};

/** Utility demand per connection-day (the county v3 law) and the opening's connections. */
const DEMAND_PER_CONNECTION_PER_DAY = 12;

/** Network capacity: 1.5× the opening load of the district's connections, in steps of 500. */
export function metroV4NetworkCapacity(connections: number): number {
  return Math.max(500, Math.ceil((connections * DEMAND_PER_CONNECTION_PER_DAY * 1.5) / 500) * 500);
}

/** Connections per district at the opening: one per resident household (resident) and per firm. */
export function metroV4OpeningConnections(
  sector: MetroV4OpeningSector,
): Readonly<Record<MetroV4DistrictId, number>> {
  const places = new Map(metroV4Places(sector.n).map((place) => [place.locationId, place]));
  const counts = Object.fromEntries(METRO_V4_DISTRICTS.map((d) => [d.districtId, 0])) as Record<
    MetroV4DistrictId,
    number
  >;
  for (const districtId of Object.values(sector.residentDistricts)) counts[districtId] += 1;
  for (const enterprise of sector.enterprises) {
    const districtId = places.get(enterprise.placeId)?.districtId;
    if (districtId !== undefined) counts[districtId] += 1;
  }
  return counts;
}

/** The filled W3 part for one size and opening sector. */
export function metroV4W3Clause(
  n: MetroV4Size,
  sector: MetroV4OpeningSector,
  openingAnnualRevenue: number,
): W3Terms {
  const places = metroV4Places(n);
  const residentsIn = (districtId: MetroV4DistrictId) =>
    Object.values(sector.residentDistricts).filter((id) => id === districtId).length;
  const connections = metroV4OpeningConnections(sector);
  const prefixes = METRO_V4_DISTRICTS.map((district) => district.placePrefix);
  const distances: { fromDistrictId: string; toDistrictId: string; distanceM: number }[] = [];
  for (let a = 0; a < prefixes.length; a += 1)
    for (let b = a + 1; b < prefixes.length; b += 1)
      distances.push({
        fromDistrictId: METRO_V4_DISTRICTS[a]!.districtId,
        toDistrictId: METRO_V4_DISTRICTS[b]!.districtId,
        distanceM: Math.round(HUB_SECONDS[`${prefixes[a]!}/${prefixes[b]!}`]! * 1.25),
      });
  const line = (
    lineId: string,
    from: MetroV4DistrictId,
    to: MetroV4DistrictId,
    headwayMinutes: number,
    rideMinutes: number,
    fare: number,
  ) => ({
    version: 'cross-district-transit-v1' as const,
    lineId,
    fromAreaId: `area-${from}`,
    toAreaId: `area-${to}`,
    headwayMs: headwayMinutes * 60_000,
    seatCapacity: 40,
    farePerSegment: fare,
    rideSeconds: rideMinutes * 60,
  });
  return deepFreeze({
    custody: COUNTY_V3_CUSTODY,
    insolvency: COUNTY_V3_INSOLVENCY,
    claims: COUNTY_V3_CLAIMS,
    covenants: COUNTY_V3_COVENANTS,
    constitution: {
      version: 'constitution-grammar-v1',
      minimumNoticeDays: 7,
      amendmentSupermajorityBps: 6_667,
      openingComponentIds: [
        'office-mayor',
        'office-judge',
        'office-clerk',
        'office-constable',
        'tax-property-holding',
        ...METRO_V4_DISTRICT_OFFICES.map((office) => office.componentId),
      ],
      openingComponents: [
        {
          componentId: 'office-mayor',
          kind: 'office',
          publicActs: ['set-tax', 'set-budget', 'pay', 'issue-debt', 'spend-budget'],
          selection: 'election',
          termMs: 2 * 365 * DAY,
        },
        {
          componentId: 'office-judge',
          kind: 'office',
          publicActs: ['rule-case', 'set-courts'],
          selection: 'appointment',
          termMs: 4 * 365 * DAY,
        },
        {
          componentId: 'office-clerk',
          kind: 'office',
          publicActs: ['set-services'],
          selection: 'appointment',
          termMs: 2 * 365 * DAY,
        },
        {
          componentId: 'office-constable',
          kind: 'office',
          publicActs: ['control-resource'],
          selection: 'appointment',
          termMs: 2 * 365 * DAY,
        },
        {
          componentId: 'procedure-amendment',
          kind: 'procedure',
          publicNoticeDays: 7,
          amendmentSupermajorityBps: 6_667,
          proposalThreshold: 5,
        },
        // The property-holding base the fiscal ledger assesses; residents amend its rate table.
        {
          componentId: 'tax-property-holding',
          kind: 'tax-base',
          taxBase: 'property-holding',
          rateTable: [{ from: 0, rateBps: METRO_V4_PROPERTY_HOLDING.annualRateBps }],
        },
        ...METRO_V4_DISTRICT_OFFICES.map((office) => ({
          componentId: office.componentId,
          kind: 'institution' as const,
          budget: residentsIn(office.districtId) * METRO_V4_DISTRICT_OFFICE_BUDGET_PER_RESIDENT,
          establishment: 3,
          scope: { districtId: office.districtId },
        })),
      ],
    },
    publicDebt: {
      version: 'public-debt-v1',
      ...METRO_V4_PUBLIC_DEBT_LAW,
      absoluteCap: Math.round(openingAnnualRevenue * 3),
      essentialServices: ['debt-service', 'courts', 'public-safety', 'health', 'water', 'waste'],
      receivershipRule: {
        revenueToDebtFirst: true,
        taxRatesFrozen: true,
        discretionaryPlansPaused: true,
      },
      // The fiscal ledger's opening calibration: the debt ceiling reads it until the first roll.
      openingTrailingRevenue: openingAnnualRevenue,
      externalRateLaw: {
        version: 'public-debt-v1',
        baseRateBps: 350,
        spreadPerDebtRatioBps: 300,
        defaultSpreadBps: 600,
        maximumRateBps: 2_000,
      },
    },
    higherLaw: COUNTY_V3_HIGHER_LAW,
    enterpriseLedger: COUNTY_V3_ENTERPRISE_LEDGER,
    districts: {
      version: 'functional-districts-v1',
      districts: METRO_V4_DISTRICTS.map((district) => ({
        districtId: district.districtId,
        name: district.name,
        function: W3_FUNCTION[district.districtId],
        areaId: `area-${district.districtId}`,
        gatewayPlaceId: `${district.placePrefix}-hub`,
        placeIds: places
          .filter((place) => place.districtId === district.districtId)
          .map((place) => place.locationId),
      })),
      utilityNetworkLawVersion: 'utility-network-v1',
      townCentreDistrictId: 'district-old-core',
      distances,
      utilityLaw: {
        version: 'utility-network-v1',
        tariffs: [
          { carrier: '电', meteredUnitPrice: 0.62, flatMonthlyPrice: 160, outsideUnitPrice: 1.5 },
          { carrier: '水', meteredUnitPrice: 3.4, flatMonthlyPrice: 38, outsideUnitPrice: 7.5 },
        ],
        depreciationPerDay: 0.0002,
        maintenanceRestore: 50,
        periodDays: 30,
        rationing: 'proportional',
        demandPerConnectionPerDay: DEMAND_PER_CONNECTION_PER_DAY,
        networks: METRO_V4_DISTRICTS.flatMap((district) => [
          {
            districtId: district.districtId,
            carrier: '电',
            capacityPerDay: metroV4NetworkCapacity(connections[district.districtId]),
            lossBps: 350,
            expansion: {
              capacityAdded: 2_000,
              materials: [{ commodity: '钢材', quantity: 2 }],
              laborHours: 160,
              contractPrice: 60_000,
            },
          },
          {
            districtId: district.districtId,
            carrier: '水',
            capacityPerDay: metroV4NetworkCapacity(connections[district.districtId]),
            lossBps: 600,
            expansion: {
              capacityAdded: 500,
              materials: [{ commodity: '水泥', quantity: 20 }],
              laborHours: 120,
              contractPrice: 40_000,
            },
          },
        ]),
      },
      seriesSuppressionK: 3,
    },
    transit: {
      version: 'cross-district-transit-v1',
      operatingBudget: 40_000,
      governingEmployerId: 'public-office',
      lines: [
        line('line-old-cbd', 'district-old-core', 'district-cbd', 15, 6, 2),
        line('line-old-west', 'district-old-core', 'district-west-residential', 15, 8, 2),
        line('line-old-east', 'district-old-core', 'district-east-industrial-logistics', 20, 12, 3),
        line('line-cbd-south', 'district-cbd', 'district-south-science-education', 20, 10, 2),
      ],
    },
    carriage: COUNTY_V3_CARRIAGE,
    migrantLabor: {
      version: 'migrant-labor-v1',
      cohortId: 'metro-v4-migrants',
      seed: `${sector.seed}:migrants`,
      occupations: ['面馆厨师', '砖瓦工', '超市店员'],
      savingsRange: { minimum: 100, maximum: 2_000 },
      ageRange: { minimumDays: 18 * 365, maximumDays: 45 * 365 },
      dailyConsiderationCap: 3,
      arrivalPlaceId: METRO_V4_GATEWAY_ID,
    },
    naturalization: COUNTY_V3_NATURALIZATION,
    subscriptions: COUNTY_V3_SUBSCRIPTIONS,
  } satisfies W3Terms);
}
