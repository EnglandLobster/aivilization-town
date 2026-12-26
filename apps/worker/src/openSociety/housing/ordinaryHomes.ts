/**
 * Homes in the houses of ordinary people that a resident can rent, by the same lease as anybody's:
 * `propose_agreement(template="rent")`, with whoever had the house built. That landlord is outside
 * the town: it lets a home to whoever pays what homes go for here, says yes to an early end, and
 * takes a home back whose rent stayed unpaid past its grace. The rent leaves the town.
 */
import { endedEarly } from '@aivilization/agreements';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  BUILDERS_PARTY,
  homesLet,
  serviceStateOf,
  settlementOf,
  type BuildingPlace,
  type House,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { agreementRulesOf } from '../agreements/agreementPolicy';
import { mergeStepEffects } from '../agreements/settlement';
import type { FeatureOperationContext } from '../featureOperations';
import { goingRents } from '../newcomers/townOpenings';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { givenBack } from './renting';

const MONTH_MS = 30 * 86_400_000;

/** Whom one names to rent one. */
export const BUILDERS_NAME = '开发商';
export const isBuilders = (ref: string): boolean =>
  ref.trim() === BUILDERS_PARTY || /^(?:盖楼的)?开发商$/u.test(ref.trim());

/** How one is rented, as a call a resident can make. */
export const ORDINARY_HOME_CALL =
  'propose_agreement(template="rent", my_side="pay", to_person="开发商", place_id="普通楼", amount_yuan=<每期房租>, every_days=30, due_time="1 小时后", until_time="<租到什么时候>", text="租一套空房")';

const freeIn = (world: WorldProjection) => {
  const let_ = homesLet(world);
  return ({ houseId, state, homes, households }: House): number =>
    state === 'open' ? homes - households - (let_[houseId] ?? 0) : 0;
};

/** How many there are, and what one costs a month: what homes were last let for here. */
export function ordinaryHomes(
  world: WorldProjection,
  definition: TownDefinition | undefined,
): { readonly free: number; readonly monthlyCents: number; readonly beds: number } | undefined {
  const terms = definition?.gen2?.settlement?.home;
  const town = settlementOf(world)?.town;
  if (terms === undefined || town === undefined) return undefined;
  const free = freeIn(world);
  return {
    free: Object.values(town.houses).reduce((sum, house) => sum + free(house), 0),
    monthlyCents: goingRents(world).homeCents ?? terms.monthlyCents,
    beds: terms.beds,
  };
}

/** The free one nearest to where somebody works, or else is, as the place on the map it is. */
export function homeToLet(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly requestId: string;
}): { readonly placeId: string; readonly event?: WorldEvent } | undefined {
  const { state, manifest, actorId, requestId } = input;
  const { world } = state;
  const settled = settlementOf(world);
  const definition = manifest.townDefinition;
  const spatial = definition?.spatial;
  const terms = definition?.gen2?.settlement?.home;
  if (settled === undefined || terms === undefined || spatial === undefined) return undefined;
  if (!('roadNodes' in spatial)) return undefined;
  const me = world.agents[actorId];
  const works = Object.values(world.enterprises).find(
    (firm) => firm.status === 'active' && firm.employeeAgentIds.some((id) => id === actorId),
  )?.placeId;
  const placed = spatial.places.flatMap(({ locationId, x, y }) =>
    x === undefined || y === undefined || world.locations[locationId]?.connections === undefined
      ? []
      : [{ locationId, x, y }],
  );
  const near =
    placed.find(({ locationId }) => locationId === works) ??
    placed.find(({ locationId }) => locationId === me?.locationId) ??
    placed[0]!;
  const far = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const free = freeIn(world);
  const house = Object.values(settled.town.houses)
    .filter((one) => free(one) > 0)
    .sort(
      (a, b) => far(a.ground, near) - far(b.ground, near) || (a.houseId < b.houseId ? -1 : 1),
    )[0];
  if (house === undefined) return undefined;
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
  if (empty !== undefined) return { placeId: empty[0] };
  const street = [...placed].sort((a, b) => far(a, house.ground) - far(b, house.ground))[0]!;
  const placeId = `flat-${house.houseId}-${ofHouse.length + 1}`;
  const place: BuildingPlace = {
    locationId: placeId,
    name: `${house.street}的普通楼（${house.houseId.slice(1)}号 ${ofHouse.length + 1}室）`,
    kind: 'residence',
    activityAffinities: ['sleep', 'socialize'],
    capacity: terms.beds,
    parentLocationId: street.locationId,
    travelDurationSeconds: Math.max(
      60,
      Math.round(far(street, house.ground) / spatial.walkSpeedMPerSecond),
    ),
  };
  return {
    placeId,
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

/** What a home costs for so long, at the going rent. */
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
        by: 'judge',
        graceMs: agreementRulesOf(definition, policies).graceMs,
      }),
    },
  );
}
