/**
 * Homes in the houses of ordinary people that a resident can rent, by the same lease as anybody's:
 * `propose_agreement(template="rent")`, with whoever had the house built. That landlord is outside
 * the town: it lets each home at what homes go for where it stands (`landPrices.ts`), says yes to an
 * early end, and takes a home back whose rent stayed unpaid past its grace. The rent leaves the town.
 */
import { endedEarly } from '@aivilization/agreements';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  BUILDERS_PARTY,
  homeRentCents,
  homesLet,
  landPricesOf,
  serviceStateOf,
  settlementOf,
  spotOfHouse,
  type BuildingPlace,
  type House,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
  EMPTY_ROADS,
  houseDoor,
  trafficOf,
  walkFrom,
} from '@aivilization/world';
import { agreementRulesOf } from '../agreements/agreementPolicy';
import { mergeStepEffects } from '../agreements/settlement';
import type { FeatureOperationContext } from '../featureOperations';
import { spotText } from '../property/landWords';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { givenBack } from './renting';

const MONTH_MS = 30 * 86_400_000;

/** Whom one names to rent one. */
export const BUILDERS_NAME = '开发商';
export const isBuilders = (ref: string): boolean =>
  ref.trim() === BUILDERS_PARTY || /^(?:盖楼的)?开发商$/u.test(ref.trim());

/** How one is rented, as a call a resident can make. */
export const ordinaryHomeCall = (home: OrdinaryHome | undefined): string =>
  `propose_agreement(template="rent", place_id="${home === undefined ? '普通楼' : homeRef(home)}", amount_yuan=${home === undefined ? '<每月房租>' : home.monthlyCents / 100}, every_days=30, times=<租几个月>, text="租一套空房")`;
/** What a house is called in a call. */
export const homeRef = ({ houseId }: Pick<OrdinaryHome, 'houseId'>): string => `普通楼 ${houseId}`;

const freeIn = (world: WorldProjection) => {
  const let_ = homesLet(world);
  return ({ houseId, state, homes, households }: House): number =>
    state === 'open' ? homes - households - (let_[houseId] ?? 0) : 0;
};

/** What a home in an ordinary house costs a month now. */
export function homeAsksCents(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  house: House,
): number | undefined {
  const usual = definition?.gen2?.settlement?.home.monthlyCents;
  const prices = landPricesOf(world);
  const spot = spotOfHouse(world, house);
  return usual === undefined || prices === undefined || spot === undefined
    ? undefined
    : homeRentCents(prices, spot, usual, house.grade);
}

/** A free home to rent, as somebody choosing among them reads of it. */
export type OrdinaryHome = {
  readonly houseId: string;
  readonly name: string;
  readonly monthlyCents: number;
  /** Minutes on foot from where they work, or else are. */
  readonly walkMin: number;
  readonly why: string;
};
/** So many are told of: the nearest, the cheapest, and others of another street in between. */
const TOLD = 5;

/** How many homes are free, and which one might take. */
export function ordinaryHomes(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  actorId?: string,
):
  | { readonly free: number; readonly beds: number; readonly homes: readonly OrdinaryHome[] }
  | undefined {
  const terms = definition?.gen2?.settlement?.home;
  const town = settlementOf(world)?.town;
  if (terms === undefined || town === undefined) return undefined;
  const free = freeIn(world);
  const houses = Object.values(town.houses).filter((house) => free(house) > 0);
  const walk = walkFromTheirs(world, actorId);
  const all = houses
    .flatMap((house): (OrdinaryHome & { readonly house: House })[] => {
      const monthlyCents = homeAsksCents(world, definition, house);
      return monthlyCents === undefined || walk === undefined
        ? []
        : [
            {
              house,
              houseId: house.houseId,
              name: `${house.street}的普通楼（${house.houseId.slice(1)}号）`,
              monthlyCents,
              walkMin: Math.max(1, Math.round(walk(house) / 60)),
              why: '',
            },
          ];
    })
    .sort((a, b) => a.walkMin - b.walkMin || a.monthlyCents - b.monthlyCents);
  const cheapest = [...all].sort((a, b) => a.monthlyCents - b.monthlyCents)[0];
  const told = new Map(
    [all[0], cheapest].flatMap((one) => (one === undefined ? [] : [[one.houseId, one] as const])),
  );
  for (const one of all) {
    if (told.size >= TOLD) break;
    if ([...told.values()].every(({ house }) => house.street !== one.house.street))
      told.set(one.houseId, one);
  }
  return {
    free: houses.reduce((sum, house) => sum + free(house), 0),
    beds: terms.beds,
    homes: [...told.values()]
      .sort((a, b) => a.monthlyCents - b.monthlyCents)
      .map(({ house, ...one }) => ({
        ...one,
        why: spotText(world, spotOfHouse(world, house)!, 'home'),
      })),
  };
}

/** Seconds on foot from where somebody works, or else is, to an ordinary house. */
function walkFromTheirs(
  world: WorldProjection,
  actorId: string | undefined,
): ((house: House) => number) | undefined {
  const traffic = trafficOf(world);
  if (traffic === undefined) return undefined;
  const { doors } = traffic.streets;
  const works = Object.values(world.enterprises).find(
    (firm) => firm.status === 'active' && firm.employeeAgentIds.some((id) => id === actorId),
  )?.placeId;
  const near =
    doors[works ?? ''] ??
    doors[world.agents[actorId ?? '']?.locationId ?? ''] ??
    doors[traffic.terms.market]!;
  const walk = walkFrom({ ...traffic, roads: EMPTY_ROADS }, near);
  return (house) => walk(houseDoor(traffic.streets, house));
}

/** Whether a place somebody names is a home in an ordinary house. */
export const isOrdinaryHome = (world: WorldProjection, ref: string): boolean =>
  settlementOf(world)?.flats[ref] !== undefined || /普通楼|^(?:flat-)?h\d+/u.test(ref);

/** The house somebody named: 普通楼 alone is any, the nearest. */
export const houseNamed = (ref: string): string | undefined =>
  /(?:^|[^a-z])h(\d+)(?:$|[^\d])/u.exec(ref)?.[1] ?? /(\d+) ?号/u.exec(ref)?.[1];

/** A free home, in the house named or else the nearest, as the place on the map it is. */
export function homeToLet(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly requestId: string;
  readonly houseId?: string;
}):
  | { readonly placeId: string; readonly monthlyCents: number; readonly event?: WorldEvent }
  | undefined {
  const { state, manifest, actorId, requestId, houseId } = input;
  const { world } = state;
  const settled = settlementOf(world);
  const definition = manifest.townDefinition;
  const terms = definition?.gen2?.settlement?.home;
  if (settled === undefined || terms === undefined) return undefined;
  const traffic = trafficOf(world);
  const walk = walkFromTheirs(world, actorId);
  if (traffic === undefined || walk === undefined) return undefined;
  const free = freeIn(world);
  const house = Object.values(settled.town.houses)
    .filter((one) => free(one) > 0 && (houseId === undefined || one.houseId === houseId))
    .sort((a, b) => walk(a) - walk(b) || (a.houseId < b.houseId ? -1 : 1))[0];
  if (house === undefined) return undefined;
  const monthlyCents = homeAsksCents(world, definition, house);
  if (monthlyCents === undefined) return undefined;
  const door = houseDoor(traffic.streets, house);
  // One that somebody rented before is let again.
  const inUse = new Set(
    Object.values(serviceStateOf(world).useRights).flatMap(({ status, to, locationId }) =>
      status === 'active' && to > world.clock.now && locationId !== undefined ? [locationId] : [],
    ),
  );
  const ofHouse = Object.entries(settled.flats).filter(([, houseId]) => houseId === house.houseId);
  const empty = ofHouse.find(
    ([placeId]) =>
      !inUse.has(placeId) &&
      Object.values(world.agents).every(
        ({ residenceLocationId }) => residenceLocationId !== placeId,
      ),
  );
  if (empty !== undefined) return { placeId: empty[0], monthlyCents };
  const placeId = `flat-${house.houseId}-${ofHouse.length + 1}`;
  const place: BuildingPlace = {
    locationId: placeId,
    name: `${house.street}的普通楼（${house.houseId.slice(1)}号 ${ofHouse.length + 1}室）`,
    kind: 'residence',
    activityAffinities: ['sleep', 'socialize'],
    capacity: terms.beds,
    door: { node: door.node, metres: door.metres },
  };
  return {
    placeId,
    monthlyCents,
    event: createEventEnvelope({
      id: `${requestId}:home`,
      simulationId: manifest.simulationId,
      type: 'OrdinaryHomeOpened',
      sequence: state.worldSequence + 1,
      occurredAt: world.clock.now,
      payload: {
        at: world.clock.now,
        houseId: house.houseId,
        place,
      },
    }),
  };
}

/** What a home costs for so long, at its rent a month. */
export const askedFor = (monthlyCents: number, forMs: number): number =>
  Math.max(1, Math.round((monthlyCents * forMs) / MONTH_MS));

/** Leases whose rent stayed unpaid past its grace end, and the homes are free again. */
export function homesTakenBack(
  context: Pick<FeatureOperationContext, 'state' | 'manifest' | 'requestId' | 'policies'> & {
    readonly definition: TownDefinition;
  },
): OpenSocietyEffects {
  const { definition, policies } = context;
  const { agreements, world } = context.state;
  if (agreements === undefined) return {};
  const late = Object.values(serviceStateOf(world).useRights)
    .filter(
      ({ status, providerId, agreementId }) =>
        status === 'active' &&
        providerId === BUILDERS_PARTY &&
        Object.values(agreements.obligations).some(
          (one) =>
            one.source.kind === 'agreement' &&
            one.source.id === agreementId &&
            one.creditorId === BUILDERS_PARTY &&
            one.status === 'defaulted',
        ),
    )
    .map(({ agreementId }) => agreementId)
    .sort();
  const [first] = late;
  // One a day is plenty, and each sees the town as the one before left it.
  if (first === undefined) return {};
  return mergeStepEffects(
    { worldEvents: givenBack(context, first) },
    {
      agreementEvents: endedEarly(agreements, {
        agreementId: first,
        at: world.clock.now,
        by: 'unpaid',
        graceMs: agreementRulesOf(definition, policies).graceMs,
      }),
    },
  );
}
