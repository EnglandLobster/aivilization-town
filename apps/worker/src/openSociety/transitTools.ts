import { refusal } from '@aivilization/sim-core';
import {
  publicTransitCostFloor,
  upcomingPublicTransitDepartures,
  PUBLIC_TRANSIT_POLICY,
  type PublicTransitState,
} from '@aivilization/society';
import {
  bookPublicTransitRide,
  cancelPublicTransitRide,
  publicTransitWalkSeconds,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from './types';
import type { ToolExecution } from './informationTools';
import { pageItems, stringArg, ToolRefusal } from './arguments';
import { worldExperiences } from './worldTools';
import { digest } from './journal';

const DAY_MINUTES = 1_440;

/** Departures a day and what they cost under the terms in force (0 while suspended). */
export function publicTransitDailyCost(s: PublicTransitState) {
  const t = s.current.terms;
  const departuresPerDay = t.headwayMinutes ? (s.stops.length * DAY_MINUTES) / t.headwayMinutes : 0;
  return { departuresPerDay, operatingCostPerDay: departuresPerDay * t.costPerDeparture };
}

/** The resident's own ride: booked and waiting, or riding (a journey the network started). */
export function ownPublicTransitRide(w: WorldProjection, actorId: string) {
  const s = w.publicTransit;
  if (!s) return null;
  const booked = s.rides[actorId];
  if (booked)
    return {
      status: 'waiting' as const,
      fromStopId: booked.fromStopId,
      toStopId: booked.toStopId,
      departureAt: booked.departureAt,
      arrivesAt: booked.arrivesAt,
      fare: booked.fare,
    };
  const journey = w.transitByAgent?.[actorId];
  if (journey?.reason === 'public-transit')
    return {
      status: 'riding' as const,
      fromStopId: journey.fromLocationId,
      toStopId: journey.toLocationId,
      departureAt: journey.departedAt,
      arrivesAt: journey.arrivesAt,
    };
  return null;
}

function departuresView(
  w: WorldProjection,
  s: PublicTransitState,
  actorId: string,
  args: Record<string, unknown>,
) {
  const at = w.clock.now;
  const asked = stringArg(args, 'stopId');
  const here = w.agents[actorId]?.locationId ?? '';
  const stopId = asked || (s.stops.includes(here) ? here : '');
  if (asked && !s.stops.includes(asked)) throw new ToolRefusal(refusal('transit-unknown-stop'));
  const departuresFrom = (id: string) =>
    upcomingPublicTransitDepartures(s, id, at).map((d) => ({ ...d }));
  if (!stopId)
    return {
      departures: pageItems(
        s.stops.map((id) => ({ stopId: id, departures: departuresFrom(id) })),
        args,
      ),
    };
  const speed = s.current.terms.speedFactor;
  return {
    stopId,
    departures: departuresFrom(stopId),
    rides: pageItems(
      s.stops
        .filter((id) => id !== stopId)
        .map((id) => {
          const walkSeconds = publicTransitWalkSeconds(w, stopId, id);
          return {
            toStopId: id,
            walkSeconds: walkSeconds ?? null,
            rideSeconds: walkSeconds === undefined ? null : Math.ceil(walkSeconds / speed),
          };
        }),
      args,
    ),
  };
}

export function executeTransitTool(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): ToolExecution {
  const w = s.world,
    transit = w.publicTransit;
  if (!transit) throw new ToolRefusal('public-transit-not-enabled');
  if (name === 'transit.departures') {
    const t = transit.current.terms;
    return {
      data: {
        policyVersion: transit.policy.version,
        revision: transit.current.revision,
        setBy:
          transit.current.source.kind === 'founding'
            ? 'founding'
            : { decisionOrAct: transit.current.source.proposalId },
        terms: { ...t },
        ...publicTransitDailyCost(transit),
        costFloor: publicTransitCostFloor(t),
        paidFrom: `the ${PUBLIC_TRANSIT_POLICY.budgetService} budget account first, then the treasury; a departure they cannot pay is cancelled and its fares refunded`,
        infrastructureBudget:
          w.publicBudget?.serviceBalances[PUBLIC_TRANSIT_POLICY.budgetService] ?? 0,
        stops: [...transit.stops],
        ...departuresView(w, transit, actorId, args),
        statistics: { ...transit.stats },
        yourRide: ownPublicTransitRide(w, actorId),
      },
      effects: {},
    };
  }
  if (name === 'transit.cancel') {
    // Once the departure has left, the ride is a journey: no between-stop exit.
    if (w.transitByAgent?.[actorId]?.reason === 'public-transit')
      throw new ToolRefusal(refusal('transit-riding'));
    const d = cancelPublicTransitRide({
      projection: w,
      actorId,
      simulationId: m.simulationId,
      requestId: `transit-cancel-${digest([actorId, requestId]).slice(0, 32)}`,
      nextSequence: s.worldSequence + 1,
    });
    if (!d.accepted) throw new ToolRefusal(d.reason);
    const cancelled = d.events[0];
    const ride =
      cancelled?.type === 'PublicTransitRideCancelled' ? cancelled.payload.ride : undefined;
    return {
      data: {
        ride,
        refund: ride?.fare ?? 0,
        note: '座位退了，车钱也退给你了。',
      },
      effects: { worldEvents: d.events, experiences: worldExperiences(s, d.events, actorId) },
    };
  }
  if (name !== 'transit.ride') throw new ToolRefusal('unknown-transit-command');
  const d = bookPublicTransitRide({
    projection: w,
    actorId,
    toStopId: stringArg(args, 'toStopId'),
    simulationId: m.simulationId,
    requestId: `transit-${digest([actorId, requestId]).slice(0, 32)}`,
    nextSequence: s.worldSequence + 1,
  });
  if (!d.accepted) throw new ToolRefusal(d.reason);
  const booked = d.events[0]!;
  const ride = booked.type === 'PublicTransitRideBooked' ? booked.payload.ride : undefined;
  return {
    data: {
      ride,
      note: '到点上车，到站前做不了别的；班次取消会退车钱并告诉你。',
    },
    effects: { worldEvents: d.events, experiences: worldExperiences(s, d.events, actorId) },
  };
}
