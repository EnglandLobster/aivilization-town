import {
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import { publicEqual, type PublicProposal } from '@aivilization/governance';
import {
  asAgentId,
  asLocationId,
  createEventEnvelope,
  reasonOfError,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  applyPublicTransitChange,
  applyPublicTransitRide,
  applyPublicTransitRideCancellation,
  applyPublicTransitSettlement,
  decidePublicTransitRide,
  decidePublicTransitRideCancellation,
  decidePublicTransitSettlement,
  enactPublicTransit,
  nextPublicTransitDue,
  PUBLIC_TRANSIT_POLICY,
  recordPublicSpending,
  type PublicTransitChanged,
  type PublicTransitRide,
  type PublicTransitSettlement,
} from '@aivilization/society';
import {
  EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION,
  type AgentActivityTimeCommittedPayload,
  type WorldEvent,
} from './events';
import type { WorldProjection } from './projection';
import { movePublicServiceBalance, publicServiceBalance } from './publicServices';
import { travelSecondsFrom } from './spatial';

/** town-transit-v1: fares wait here from booking until their departure leaves or is cancelled. */
export const PUBLIC_TRANSIT_FARE_ESCROW = 'public-transit-fares';
/** Operating costs leave the town (the operator's crews and upkeep are not modelled residents). */
const OPERATIONS = 'public-transit-operations';
const escrowAccount = () => economicAccount('public-service', PUBLIC_TRANSIT_FARE_ESCROW);

export type PublicTransitRideBookedPayload = {
  readonly ride: PublicTransitRide;
  /** The fare into escrow; absent for a fare of 0. */
  readonly transaction?: AccountingTransaction;
};
export type PublicTransitSettledPayload = {
  readonly settlement: PublicTransitSettlement;
  readonly transactions: readonly AccountingTransaction[];
};
/** `town-transit-ride-cancel-v1`: a waiting rider cancelled; the fare returns from escrow. */
export type PublicTransitRideCancelledPayload = {
  readonly ride: PublicTransitRide;
  /** The refund out of escrow; absent for a fare of 0. */
  readonly transaction?: AccountingTransaction;
};

export function decideTransitAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
): { accepted: true; change: PublicTransitChanged } | { accepted: false; reason: RefusalReason } {
  const a = p.action;
  if (a.kind !== 'set-transit' || !w.publicTransit)
    return { accepted: false, reason: 'public-transit-not-enabled' };
  try {
    return {
      accepted: true,
      change: enactPublicTransit({
        state: w.publicTransit,
        at: w.clock.now,
        expectedRevision: a.expectedRevision,
        terms: a.terms,
        source: {
          kind: 'public-decision',
          proposalId: p.id,
          actorId,
          procedureRevision: p.procedureRevision,
        },
      }),
    };
  } catch (error) {
    return {
      accepted: false,
      reason: reasonOfError(error),
    };
  }
}
export function applyTransitAction(
  w: WorldProjection,
  p: PublicProposal,
  actorId: string,
  recorded: PublicTransitChanged,
): WorldProjection {
  const expected = decideTransitAction(w, p, actorId);
  if (!expected.accepted || !publicEqual(expected.change, recorded))
    throw Error('public-transit-effect-mismatch');
  return { ...w, publicTransit: applyPublicTransitChange(w.publicTransit!, recorded) };
}

/** Uncongested walking seconds between two stops over the town's links. */
export function publicTransitWalkSeconds(
  w: WorldProjection,
  fromStopId: string,
  toStopId: string,
): number | undefined {
  if (!w.locations[fromStopId] || !w.locations[toStopId]) return undefined;
  return travelSecondsFrom(w.locations, asLocationId(fromStopId)).get(asLocationId(toStopId));
}

function busy(w: WorldProjection, id: string) {
  return (
    !!w.transitByAgent?.[id] ||
    (w.activityTimeByAgent[id]?.availableAt ?? 0) > w.clock.now ||
    !!w.residentRest?.activeByActor[id] ||
    !!w.residentStudy?.process.activeByActor[id] ||
    !!w.residentLabor?.process.activeByActor[id] ||
    !!w.publicLabor?.process.activeByActor[id]
  );
}
function decideRide(w: WorldProjection, actorId: string, toStopId: string, rideId: string) {
  const s = w.publicTransit;
  if (!s) return { accepted: false as const, reason: 'public-transit-not-enabled' };
  const agent = w.agents[actorId];
  if (!agent) return { accepted: false as const, reason: 'unknown-resident' };
  if (busy(w, actorId)) return { accepted: false as const, reason: 'agent-busy' };
  const from = agent.locationId ?? '';
  return decidePublicTransitRide({
    state: s,
    at: w.clock.now,
    rideId,
    riderId: actorId,
    fromStopId: from,
    toStopId,
    walkSeconds:
      s.stops.includes(from) && s.stops.includes(toStopId)
        ? publicTransitWalkSeconds(w, from, toStopId)
        : undefined,
    balance: agent.balance,
  });
}
function fareTransaction(eventId: string, ride: PublicTransitRide) {
  return ride.fare > 0
    ? createMoneyTransfer({
        transactionId: `${eventId}:fare`,
        reason: 'public-transit-fare',
        from: economicAccount('agent', ride.riderId),
        to: escrowAccount(),
        amount: ride.fare,
      })
    : undefined;
}

/**
 * A resident at a stop books a ride to another stop: the fare into escrow, and their time reserved
 * from now until arrival (the wait at the stop, then the ride). They board at the departure.
 */
export function bookPublicTransitRide(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly toStopId: string;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): { accepted: true; events: readonly WorldEvent[] } | { accepted: false; reason: RefusalReason } {
  const w = input.projection,
    at = w.clock.now;
  const id = `${input.requestId}:transit-ride`;
  const d = decideRide(w, input.actorId, input.toStopId, id);
  if (!d.accepted) return d;
  const ride = d.ride;
  const transaction = fareTransaction(id, ride);
  const activity: AgentActivityTimeCommittedPayload = {
    agentId: asAgentId(input.actorId),
    activity: 'travel',
    commandType: 'ResidentTransitRide',
    policyVersion: EXCLUSIVE_AGENT_ACTIVITY_TIME_POLICY_VERSION,
    settlementTiming: 'effects-at-completion',
    startedAt: at,
    durationSeconds: (ride.arrivesAt - at) / 1000,
    availableAt: ride.arrivesAt,
  };
  return {
    accepted: true,
    events: [
      createEventEnvelope({
        id,
        simulationId: input.simulationId,
        type: 'PublicTransitRideBooked' as const,
        sequence: input.nextSequence,
        occurredAt: at,
        payload: {
          ride,
          ...(transaction ? { transaction } : {}),
        } satisfies PublicTransitRideBookedPayload,
      }),
      createEventEnvelope({
        id: `${input.requestId}:transit-time`,
        simulationId: input.simulationId,
        type: 'AgentActivityTimeCommitted' as const,
        sequence: input.nextSequence + 1,
        occurredAt: at,
        payload: activity,
      }),
    ],
  };
}

function refundTransaction(eventId: string, ride: PublicTransitRide) {
  return ride.fare > 0
    ? createMoneyTransfer({
        transactionId: `${eventId}:refund`,
        reason: 'public-transit-cancel-refund',
        from: escrowAccount(),
        to: economicAccount('agent', ride.riderId),
        amount: ride.fare,
      })
    : undefined;
}

/**
 * `town-transit-ride-cancel-v1`: a rider still waiting at the stop cancels the booked ride. The
 * fare comes back out of escrow and the seat is released in the same event; the rider's reserved
 * time ends at this instant. A rider already riding cannot get off in between stops.
 */
export function cancelPublicTransitRide(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): { accepted: true; events: readonly WorldEvent[] } | { accepted: false; reason: RefusalReason } {
  const w = input.projection;
  if (!w.publicTransit) return { accepted: false, reason: 'public-transit-not-enabled' };
  const at = w.clock.now;
  const id = `${input.requestId}:transit-cancel`;
  const d = decidePublicTransitRideCancellation({
    state: w.publicTransit,
    riderId: input.actorId,
    at,
  });
  if (!d.accepted) return d;
  const transaction = refundTransaction(id, d.ride);
  return {
    accepted: true,
    events: [
      createEventEnvelope({
        id,
        simulationId: input.simulationId,
        type: 'PublicTransitRideCancelled' as const,
        sequence: input.nextSequence,
        occurredAt: at,
        payload: {
          ride: d.ride,
          ...(transaction ? { transaction } : {}),
        } satisfies PublicTransitRideCancelledPayload,
      }),
    ],
  };
}

/** The next instant a departure is due while the network exists; advances end there. */
export function nextPublicTransitBoundary(w: WorldProjection): number | undefined {
  return w.publicTransit ? nextPublicTransitDue(w.publicTransit) : undefined;
}
function settlementFacts(w: WorldProjection) {
  return {
    budget: publicServiceBalance(w, PUBLIC_TRANSIT_POLICY.budgetService),
    treasury: w.treasury ?? 0,
    present: (id: string) => !!w.agents[id],
  };
}
function settlementTransactions(eventId: string, x: PublicTransitSettlement) {
  const out: AccountingTransaction[] = [];
  for (const d of x.departures) {
    const tx = `${eventId}:${d.stopId}`;
    if (d.faresToTreasury > 0)
      out.push(
        createMoneyTransfer({
          transactionId: `${tx}:fares`,
          reason: 'public-transit-fares',
          from: escrowAccount(),
          to: economicAccount('treasury', 'public-treasury'),
          amount: d.faresToTreasury,
        }),
      );
    for (const r of d.riders)
      if (r.outcome === 'refunded' && r.fare > 0)
        out.push(
          createMoneyTransfer({
            transactionId: `${tx}:refund:${r.riderId}`,
            reason: 'public-transit-refund',
            from: escrowAccount(),
            to: economicAccount('agent', r.riderId),
            amount: r.fare,
          }),
        );
    if (d.fromBudget > 0)
      out.push(
        createMoneyTransfer({
          transactionId: `${tx}:cost-budget`,
          reason: 'public-transit-operating-cost',
          from: economicAccount('public-service', PUBLIC_TRANSIT_POLICY.budgetService),
          to: economicAccount('external', OPERATIONS),
          amount: d.fromBudget,
        }),
      );
    if (d.fromTreasury > 0)
      out.push(
        createMoneyTransfer({
          transactionId: `${tx}:cost-treasury`,
          reason: 'public-transit-operating-cost',
          from: economicAccount('treasury', 'public-treasury'),
          to: economicAccount('external', OPERATIONS),
          amount: d.fromTreasury,
        }),
      );
  }
  return out;
}

/**
 * The departures due now, as one settlement event followed by each boarding rider's journey
 * (AgentTravelStarted, arriving as any journey does). Undefined between boundaries.
 */
export function publicTransitSettledEvents(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): readonly WorldEvent[] | undefined {
  const w = input.projection;
  if (!w.publicTransit) return undefined;
  const settlement = decidePublicTransitSettlement(
    w.publicTransit,
    w.clock.now,
    settlementFacts(w),
  );
  if (!settlement) return undefined;
  const events: WorldEvent[] = [
    createEventEnvelope({
      id: input.requestId,
      simulationId: input.simulationId,
      sequence: input.nextSequence,
      occurredAt: w.clock.now,
      type: 'PublicTransitDeparturesSettled' as const,
      payload: {
        settlement,
        transactions: settlementTransactions(input.requestId, settlement),
      } satisfies PublicTransitSettledPayload,
    }),
  ];
  for (const d of settlement.departures)
    for (const r of d.riders) {
      if (r.outcome !== 'boarded') continue;
      events.push(
        createEventEnvelope({
          id: `${input.requestId}:board:${r.riderId}`,
          simulationId: input.simulationId,
          sequence: input.nextSequence + events.length,
          occurredAt: w.clock.now,
          type: 'AgentTravelStarted' as const,
          payload: {
            agentId: asAgentId(r.riderId),
            fromLocationId: asLocationId(d.stopId),
            toLocationId: asLocationId(r.toStopId),
            routeLocationIds: [asLocationId(d.stopId), asLocationId(r.toStopId)],
            spatialPolicyVersion: PUBLIC_TRANSIT_POLICY.version,
            baseTravelDurationSeconds: r.rideSeconds,
            congestionMultiplier: 1,
            travelDurationSeconds: r.rideSeconds,
            departedAt: w.clock.now,
            arrivesAt: r.arrivesAt,
            reason: 'public-transit',
          },
        }),
      );
    }
  return events;
}

/** The fares held for booked rides (a public-service escrow, counted in circulation). */
export function publicTransitEscrowBalance(w: WorldProjection): number {
  return w.publicTransit?.escrow ?? 0;
}

function applyTransactions(
  w: WorldProjection,
  transactions: readonly AccountingTransaction[],
): WorldProjection {
  let treasury = w.treasury ?? 0;
  let moneySupply = w.moneySupply;
  const agents = { ...w.agents };
  const serviceDeltas = new Map<string, number>();
  for (const t of transactions) {
    moneySupply += calculateCirculatingMoneyDelta(t);
    for (const e of t.entries) {
      const [sector, ...rest] = e.account.accountId.split(':');
      const owner = rest.join(':');
      if (sector === 'treasury') treasury += e.amount;
      else if (sector === 'agent') {
        const agent = agents[owner];
        if (!agent) throw Error('public-transit-unknown-account');
        agents[owner] = { ...agent, balance: agent.balance + e.amount };
      } else if (sector === 'public-service' && owner !== PUBLIC_TRANSIT_FARE_ESCROW)
        serviceDeltas.set(owner, (serviceDeltas.get(owner) ?? 0) + e.amount);
    }
  }
  if (treasury < -1e-9) throw Error('public-transit-overdrawn');
  let next: WorldProjection = {
    ...w,
    agents,
    moneySupply,
    ...(w.treasury === undefined && treasury === 0 ? {} : { treasury }),
  };
  // Budget accounts move through the one public-services path (never below zero).
  for (const [service, delta] of serviceDeltas)
    next = movePublicServiceBalance(next, service, delta);
  return next;
}

/** public-services-v1 counters: what each payer spent on transit operating costs. */
function recordTransitSpending(w: WorldProjection, x: PublicTransitSettlement): WorldProjection {
  if (!w.publicServices) return w;
  const sum = (pick: (d: PublicTransitSettlement['departures'][number]) => number) =>
    x.departures.reduce((a, d) => a + pick(d), 0);
  return {
    ...w,
    publicServices: recordPublicSpending(w.publicServices, [
      {
        payer: PUBLIC_TRANSIT_POLICY.budgetService,
        use: 'transit',
        amount: sum((d) => d.fromBudget),
      },
      { payer: 'treasury', use: 'transit', amount: sum((d) => d.fromTreasury) },
    ]),
  };
}

/**
 * Applies a booking or a settlement after re-deciding it on the pre-state as proof; a cancelled
 * departure's riders are free at their stop from now (their reserved time ends here).
 */
export function applyPublicTransitProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type === 'PublicTransitRideBooked') {
    const ride = e.payload.ride;
    const expected = w.publicTransit && decideRide(w, ride.riderId, ride.toStopId, e.id);
    if (
      !expected?.accepted ||
      e.occurredAt !== w.clock.now ||
      !publicEqual(expected.ride, ride) ||
      !publicEqual(fareTransaction(e.id, ride), e.payload.transaction)
    )
      throw Error('public-transit-ride-proof-mismatch');
    const paid = applyTransactions(w, e.payload.transaction ? [e.payload.transaction] : []);
    return { ...paid, publicTransit: applyPublicTransitRide(w.publicTransit!, ride) };
  }
  if (e.type === 'PublicTransitRideCancelled') {
    if (!w.publicTransit || e.occurredAt !== w.clock.now)
      throw Error('invalid-public-transit-cancellation');
    const ride = e.payload.ride;
    const expected = decidePublicTransitRideCancellation({
      state: w.publicTransit,
      riderId: ride.riderId,
      at: w.clock.now,
    });
    if (
      !expected.accepted ||
      !publicEqual(expected.ride, ride) ||
      !publicEqual(refundTransaction(e.id, ride), e.payload.transaction)
    )
      throw Error('public-transit-cancel-proof-mismatch');
    const paid = applyTransactions(w, e.payload.transaction ? [e.payload.transaction] : []);
    const reserved = paid.activityTimeByAgent[ride.riderId];
    if (
      !reserved ||
      reserved.commandType !== 'ResidentTransitRide' ||
      reserved.startedAt !== ride.bookedAt ||
      reserved.availableAt !== ride.arrivesAt
    )
      throw Error('transit-cancel-reservation-mismatch');
    return {
      ...paid,
      activityTimeByAgent: {
        ...paid.activityTimeByAgent,
        [ride.riderId]: {
          ...reserved,
          availableAt: w.clock.now,
          durationSeconds: (w.clock.now - reserved.startedAt) / 1000,
        },
      },
      publicTransit: applyPublicTransitRideCancellation(w.publicTransit, ride),
    };
  }
  if (e.type !== 'PublicTransitDeparturesSettled') return undefined;
  if (!w.publicTransit || e.occurredAt !== w.clock.now)
    throw Error('invalid-public-transit-settlement');
  const expected = decidePublicTransitSettlement(w.publicTransit, w.clock.now, settlementFacts(w));
  if (
    !expected ||
    !publicEqual(expected, e.payload.settlement) ||
    !publicEqual(settlementTransactions(e.id, expected), e.payload.transactions)
  )
    throw Error('public-transit-settlement-proof-mismatch');
  const paid = recordTransitSpending(applyTransactions(w, e.payload.transactions), expected);
  const activityTimeByAgent = { ...paid.activityTimeByAgent };
  for (const d of expected.departures)
    for (const r of d.riders) {
      if (r.outcome !== 'refunded') continue;
      const reserved = activityTimeByAgent[r.riderId];
      if (
        !reserved ||
        reserved.commandType !== 'ResidentTransitRide' ||
        reserved.startedAt !== r.bookedAt ||
        reserved.availableAt !== r.arrivesAt
      )
        throw Error('public-transit-ride-reservation-mismatch');
      activityTimeByAgent[r.riderId] = {
        ...reserved,
        availableAt: w.clock.now,
        durationSeconds: (w.clock.now - reserved.startedAt) / 1000,
      };
    }
  return {
    ...paid,
    activityTimeByAgent,
    publicTransit: applyPublicTransitSettlement(w.publicTransit, expected),
  };
}
