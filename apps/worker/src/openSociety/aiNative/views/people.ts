/**
 * The `people` and `places` tables.
 */
import { isInTown } from '@aivilization/world';
import { endTimeText } from '../../units/humanUnits';
import { seenAs } from '../../household/family';
import { buildPublicDishonestRegistry, computeActorCreditFacts } from '../../justiceCredit';
import { onTheWay, presentAtPlace } from '../../nearby/nearbyIndex';
import { tradesText } from '../../workPractice';
import { centsToYuan, formatTownTime, placeNameOf, residentNameOf } from '../selfHeal';
import { travelMinutesFrom } from '../travelFacts';
import { otherTownsView } from './otherTowns';
import {
  type AiQueryArgs,
  type AiQueryInput,
  dayMsOf,
  matchesPlace,
  matchesText,
  walkMinOf,
} from './shared';

export function queryPeople(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const c = input;
  const w = state.world;
  const me = w.agents[actorId];
  const seen = seenAs(state, actorId);
  const hereWithMe = (id: string) =>
    typeof me?.locationId === 'string' && presentAtPlace(state, id, me.locationId);
  // Somebody on the way is listed where they are going, with the time they get there.
  const placeOf = (id: string) => onTheWay(state, id)?.to ?? w.agents[id]?.locationId ?? undefined;
  const people = Object.values(w.agents)
    .filter((a) => {
      if (args.scope === 'mine' && !hereWithMe(a.agentId)) return false;
      if (
        args.filter !== undefined &&
        a.agentId !== args.filter &&
        !matchesText(residentNameOf(state, a.agentId, input.manifest), args.filter) &&
        !matchesText(a.job ?? undefined, args.filter)
      )
        return false;
      if (!matchesPlace(state, placeOf(a.agentId), args.place_id)) return false;
      return true;
    })
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))
    .map((a) => {
      const credit = computeActorCreditFacts(state, a.agentId);
      const trip = onTheWay(state, a.agentId);
      return {
        id: a.agentId,
        name: residentNameOf(state, a.agentId, input.manifest),
        ...(a.agentId === actorId || seen(a.agentId) === undefined
          ? {}
          : { seenAs: seen(a.agentId) }),
        placeId: placeOf(a.agentId) ?? null,
        placeName: placeNameOf(state, placeOf(a.agentId)),
        here: hereWithMe(a.agentId),
        ...(isInTown(w, a.agentId) === undefined ? {} : { inTown: isInTown(w, a.agentId) }),
        ...(trip === undefined
          ? {}
          : { onTheWayUntil: endTimeText(trip.arrivesAt, dayMsOf(input.policies)) }),
        walkMin: walkMinOf(c, placeOf(a.agentId)) ?? null,
        job: a.job ?? null,
        practised: tradesText(w, input.manifest.townDefinition, a.agentId),
        creditRecord: {
          onTimeFulfilledCount: credit.onTimeFulfilledCount,
          defaultedCount: credit.defaultedCount,
          courtLostCount: credit.courtLostCount,
          unpaidJudgmentDebtYuan: credit.unpaidJudgmentDebtYuan,
          totalOutstandingDebtYuan: credit.totalOutstandingDebtYuan,
          hasDishonestRecord: credit.hasDishonestRecord,
        },
      };
    });
  const dishonestRegistry = buildPublicDishonestRegistry(state, input.manifest);
  return {
    topic: 'people',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    total: people.length,
    people,
    ...(dishonestRegistry.length === 0 ? {} : { dishonestRegistry }),
  };
}

export function queryPlaces(input: AiQueryInput, args: AiQueryArgs) {
  const { state } = input;
  const c = input;
  const w = state.world;
  const places = Object.values(w.locations)
    .filter(
      (l) =>
        (args.filter === undefined ||
          matchesText(l.name, args.filter) ||
          matchesText(l.locationId, args.filter)) &&
        matchesPlace(state, l.locationId, args.place_id),
    )
    .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'))
    .map((l) => {
      const travel = travelMinutesFrom(c, l.locationId);
      const occupantCount = Object.values(w.agents).filter(
        (a) =>
          a.locationId === l.locationId &&
          w.transitByAgent?.[a.agentId] === undefined &&
          state.residents[a.agentId]?.gone === undefined,
      ).length;
      return {
        placeId: l.locationId,
        name: l.name,
        kind: l.kind,
        walkMin: travel.walkMinutes ?? null,
        ebikeMin: travel.ebikeMinutes ?? null,
        transitMin: travel.transitMinutes ?? null,
        ...(travel.transitFareCents === undefined
          ? {}
          : { transitFareYuan: centsToYuan(travel.transitFareCents) }),
        ...(travel.usualWalkMinutes === undefined ? {} : { usualWalkMin: travel.usualWalkMinutes }),
        occupantCount,
      };
    });
  return {
    topic: 'places',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    total: places.length,
    places,
    ...otherTownsView(w, dayMsOf(input.policies)),
  };
}
