/**
 * `functional-districts-v1` world side (W3 block Ⅲ, RFC W3 §4 D11): the optional city sidecar, the
 * founding slice, the real district-map port and the city money movements.
 *
 * `projection.ts` is never edited: the city state is an optional `w3City` key the founding slice or
 * the first city fact adds. A town without the W3 city clauses never carries it, so its bytes and
 * replay digest are unchanged. Every number here is definition data or a committed fact; there is
 * no land-price score and no formula that decides for a resident.
 */
import { movePublicServiceBalance } from '../publicServices';
import {
  calculateCirculatingMoneyDelta,
  type AccountingTransaction,
  type DistrictRentFact,
} from '@aivilization/economy';
import {
  emptyUtilityNetworkLedger,
  utilityNetworkLawFromDistricts,
  type FieldDiffusionState,
  type NetworkCustomerKind,
  type UtilityNetworkTerms,
} from '@aivilization/premises';
import type { CarrierQuote, CarriageAgreement, CarriageVehicle } from '@aivilization/commerce';
import type { CrossDistrictLine, PublishedCrossDistrictLine } from '@aivilization/society';
import type { WorldAgentState, WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';
import type { DistrictDistanceRequest, DistrictMapPort } from '../w3Ports';
import type { FunctionalDistrictsTerms } from '../w3Terms';

/** A vehicle as the city sidecar holds it. */
export type CarriageVehicleState = CarriageVehicle;

/** One booked cross-district seat. */
export type CityRide = {
  readonly rideId: string;
  readonly lineId: string;
  readonly riderId: string;
  readonly fromDistrictId: string;
  readonly toDistrictId: string;
  readonly departureAt: number;
  readonly fare: number;
  readonly bookedAt: number;
  readonly status: 'booked' | 'departed' | 'missed';
};

export type CityQuote = {
  readonly quote: CarrierQuote;
  readonly vehicleId: string;
  readonly departAt: number;
  readonly distanceM: number;
  readonly deliveredAt?: number;
};

export type CityConsignment = {
  readonly agreement: CarriageAgreement;
  readonly cargo: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly consigneeId: string;
  readonly deliveredAt?: number;
};

export type CityMigrant = {
  readonly visitorId: string;
  readonly walletId: string;
  /** The boundary wallet: outside domestic circulation until naturalization. */
  readonly walletBalance: number;
  readonly occupation: string;
  readonly arrivedAt: number;
  readonly placeId: string;
  readonly employments: readonly {
    readonly contractId: string;
    readonly employerId: string;
    readonly wagePerDay: number;
    readonly from: number;
    readonly to?: number;
    /** Whole contract days already settled (paid or recorded as arrears). */
    readonly settledDays?: number;
    /** Whole days whose wage could not be paid when due. */
    readonly unpaidDays?: number;
    /** Unpaid migrant wages accumulated for this contract, in cents. */
    readonly arrearsCents?: number;
  }[];
  readonly housing?: {
    readonly landlordId: string;
    readonly placeId: string;
    readonly districtId: string;
    readonly since: number;
    readonly paidThrough: number;
  };
  readonly factRefs: readonly string[];
  readonly naturalizedAt?: number;
  readonly residentId?: string;
};

export type W3CityProjectionState = {
  readonly districts?: {
    readonly districtIds: readonly string[];
    readonly placeDistricts: Readonly<Record<string, string>>;
    readonly areaDistricts: Readonly<Record<string, string>>;
    readonly gateways: Readonly<Record<string, string>>;
    readonly adoptedAt: number;
  };
  readonly rents?: Readonly<Record<string, DistrictRentFact>>;
  readonly networks?: Readonly<Record<string, { readonly capacityPerDay: number }>>;
  readonly transit?: {
    readonly lines: Readonly<Record<string, PublishedCrossDistrictLine>>;
    readonly rides: Readonly<Record<string, CityRide>>;
  };
  readonly diffusion?: FieldDiffusionState;
  readonly carriage?: {
    readonly vehicles: Readonly<Record<string, CarriageVehicleState>>;
    readonly quotes: Readonly<Record<string, CityQuote>>;
    readonly consignments: Readonly<Record<string, CityConsignment>>;
  };
  readonly migrants?: Readonly<Record<string, CityMigrant>>;
  readonly considerations?: { readonly day: number; readonly visitorIds: readonly string[] };
  readonly naturalizations?: Readonly<
    Record<string, { readonly residentId: string; readonly at: number }>
  >;
  readonly seriesPublished?: Readonly<Record<string, string>>;
};

type WithCity = WorldProjection & { readonly w3City?: W3CityProjectionState };

/** The city sidecar, or undefined on every town that founded no W3 city clause. */
export function readW3CityProjection(
  projection: WorldProjection,
): W3CityProjectionState | undefined {
  return (projection as WithCity).w3City;
}

export function writeW3CityProjection(
  projection: WorldProjection,
  state: W3CityProjectionState,
): WorldProjection {
  return { ...projection, w3City: state } as WithCity;
}

/** The founding inputs; the worker reads them from the definition and the opening. */
export type W3CityFoundingInput = {
  readonly districts?: FunctionalDistrictsTerms;
  readonly utility?: {
    readonly terms: UtilityNetworkTerms;
    readonly customerKinds: Readonly<Record<string, NetworkCustomerKind>>;
    /** Connection ids already active at founding (e.g. existing county-g2 homes and shops). */
    readonly openConnectionIdsAtFounding?: readonly string[];
  };
  readonly transitLines?: readonly CrossDistrictLine[];
  readonly diffusion?: { readonly stepMs: number };
  readonly vehicles?: readonly CarriageVehicleState[];
};

/**
 * The founding slice: the adopted district plan with its opening rent facts and network capacities,
 * the published lines, the diffusion clock and the opening fleet. When the districts clause carries
 * the network law, the W2a utility ledger opens with it, so `utility.connect` is no longer refused
 * for a missing law. Founding only; nothing here runs after a town exists.
 */
export function foundW3CityWorld(
  world: WorldProjection,
  input: W3CityFoundingInput,
): WorldProjection {
  const at = world.clock.now;
  let city: W3CityProjectionState = readW3CityProjection(world) ?? {};
  let next = world;
  const terms = input.districts;
  if (terms !== undefined) {
    const placeDistricts: Record<string, string> = {};
    const areaDistricts: Record<string, string> = {};
    const gateways: Record<string, string> = {};
    for (const district of terms.districts) {
      areaDistricts[district.areaId] = district.districtId;
      for (const placeId of district.placeIds) placeDistricts[placeId] = district.districtId;
      gateways[district.districtId] = district.gatewayPlaceId ?? district.placeIds[0] ?? '';
    }
    city = {
      ...city,
      districts: {
        districtIds: terms.districts.map((district) => district.districtId),
        placeDistricts,
        areaDistricts,
        gateways,
        adoptedAt: at,
      },
      rents: Object.fromEntries((terms.openingRents ?? []).map((fact) => [fact.factId, fact])),
    };
    if (terms.utilityLaw !== undefined) {
      city = {
        ...city,
        networks: Object.fromEntries(
          terms.utilityLaw.networks.map((network) => [
            `${network.districtId}/${network.carrier}`,
            { capacityPerDay: network.capacityPerDay },
          ]),
        ),
      };
      const premises = next.premises;
      if (input.utility !== undefined && premises !== undefined && !premises.utilityNetwork) {
        const baseLedger = emptyUtilityNetworkLedger(
          utilityNetworkLawFromDistricts(input.utility.terms, terms.utilityLaw),
          input.utility.customerKinds,
        );
        const openSet = new Set(input.utility.openConnectionIdsAtFounding ?? []);
        const utilityNetwork =
          openSet.size === 0
            ? baseLedger
            : {
                ...baseLedger,
                connections: Object.fromEntries(
                  Object.entries(baseLedger.connections).map(([id, conn]) => [
                    id,
                    openSet.has(id) ? { ...conn, activeAt: at } : conn,
                  ]),
                ),
              };
        next = {
          ...next,
          premises: {
            ...premises,
            utilityNetwork,
          },
        };
      }
    }
  }
  if (input.transitLines !== undefined)
    city = {
      ...city,
      transit: {
        lines: Object.fromEntries(
          input.transitLines.map((line) => [line.lineId, { ...line, publishedAt: at }]),
        ),
        rides: {},
      },
    };
  if (input.diffusion !== undefined)
    city = {
      ...city,
      diffusion: {
        readings: {},
        daySources: {},
        settledThrough: Math.floor(at / input.diffusion.stepMs) * input.diffusion.stepMs,
      },
    };
  if (input.vehicles !== undefined)
    city = {
      ...city,
      carriage: {
        vehicles: Object.fromEntries(input.vehicles.map((vehicle) => [vehicle.vehicleId, vehicle])),
        quotes: {},
        consignments: {},
      },
    };
  return writeW3CityProjection(next, city);
}

const distanceKey = (from: string, to: string) => `${from}/${to}`;

/**
 * The real district-map port: the district a place belongs to (by the adopted plan) and the
 * committed gateway distance between two places' districts (a place inside one district is at the
 * district's internal distance 0 to its own gateway; no route is invented).
 */
export function createDistrictMapPort(
  projection: WorldProjection,
  terms: FunctionalDistrictsTerms | undefined,
): DistrictMapPort {
  const plan = readW3CityProjection(projection)?.districts;
  const distances = new Map<string, number>();
  for (const entry of terms?.distances ?? []) {
    distances.set(distanceKey(entry.fromDistrictId, entry.toDistrictId), entry.distanceM);
    distances.set(distanceKey(entry.toDistrictId, entry.fromDistrictId), entry.distanceM);
  }
  const districtOf = (id: string): string | undefined =>
    plan?.placeDistricts[id] ??
    plan?.areaDistricts[id] ??
    (plan?.districtIds.includes(id) ? id : undefined);
  return {
    districtOfPlace: (request) => plan?.placeDistricts[request.placeId],
    distanceM: (request: DistrictDistanceRequest) => {
      const from = districtOf(request.fromLocationId);
      const to = districtOf(request.toLocationId);
      if (from === undefined || to === undefined) return undefined;
      if (from === to) return 0;
      return distances.get(distanceKey(from, to));
    },
  };
}

const nonEmpty = (value: string): boolean => value.trim().length > 0;

function creditAccount(
  projection: WorldProjection,
  sector: string,
  accountId: string,
  amount: number,
  eventType: string,
): WorldProjection {
  const ownerId = accountId.slice(sector.length + 1);
  if (!nonEmpty(ownerId)) throw new Error(`w3-city-account-missing:${eventType}`);
  if (sector === 'treasury') {
    const treasury = (projection.treasury ?? 0) + amount;
    if (treasury < -1e-9) throw new Error(`w3-city-treasury-overdrawn:${eventType}`);
    return { ...projection, treasury };
  }
  if (sector === 'agent') {
    const agent = projection.agents[ownerId];
    if (agent === undefined) throw new Error(`w3-city-unknown-agent:${eventType}:${ownerId}`);
    if (agent.balance + amount < -1e-9)
      throw new Error(`w3-city-agent-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, ownerId, {
        ...agent,
        balance: agent.balance + amount,
      }),
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[ownerId];
    if (enterprise === undefined)
      throw new Error(`w3-city-unknown-enterprise:${eventType}:${ownerId}`);
    if (enterprise.balance + amount < -1e-9)
      throw new Error(`w3-city-enterprise-overdrawn:${eventType}:${ownerId}`);
    return {
      ...projection,
      enterprises: cowSet('enterprises', projection.enterprises, ownerId, {
        ...enterprise,
        balance: enterprise.balance + amount,
      }),
    };
  }
  if (sector === 'public-service')
    // W4.F: a cross-district departure's operating cost leaves the line's public budget account.
    return movePublicServiceBalance(projection, ownerId, amount);
  throw new Error(`w3-city-unsupported-sector:${eventType}:${sector}`);
}

/**
 * Applies one city transaction. Domestic entries move balances; an `external` entry is the
 * boundary (a non-resident's wallet or the outside world). The money supply moves by exactly the
 * domestic net, so a balanced domestic transfer leaves it unchanged and a boundary flow changes it
 * by the flow: nothing is minted or burned.
 */
export function applyCityTransaction(
  projection: WorldProjection,
  transaction: AccountingTransaction,
  eventType: string,
): WorldProjection {
  let next = projection;
  for (const entry of transaction.entries) {
    if (entry.amount === 0 || entry.account.sector === 'external') continue;
    next = creditAccount(
      next,
      entry.account.sector,
      entry.account.accountId,
      entry.amount,
      eventType,
    );
  }
  const delta = calculateCirculatingMoneyDelta(transaction);
  return delta === 0 ? next : { ...next, moneySupply: next.moneySupply + delta };
}

/** A new resident's body as the world first records it (naturalization only). */
export function naturalizedAgentState(input: {
  readonly residentId: string;
  readonly locationId: string;
  readonly residenceLocationId: string;
  readonly at: number;
  /** The town's education institution version, when the town records qualifications. */
  readonly institutionPolicyVersion?: string;
}): WorldAgentState {
  return {
    // No formal record came with the person: the registration records level 0, never a guess.
    ...(input.institutionPolicyVersion === undefined
      ? {}
      : {
          educationLevel: 0,
          qualificationOrigin: {
            source: 'registration-initial-qualification',
            level: 0,
            recordedAt: input.at,
            institutionPolicyVersion: input.institutionPolicyVersion,
          },
        }),
    agentId: input.residentId,
    locationId: input.locationId,
    residenceLocationId: input.residenceLocationId,
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance: 0,
    residentialTier: 1,
    job: null,
    inventory: {},
  } as WorldAgentState;
}
