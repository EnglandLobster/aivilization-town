/**
 * A resident leaves the town for good, by their own decision (`town-departure-v1`). What was open
 * with them closes the way it closes with somebody who died (their job, their open dealings, what
 * they owe, as far as their money goes); the difference is whose the rest is: theirs, so the money
 * and the goods leave the town with them. Whoever still holds something nobody else can hold for
 * them (a firm, a home or land, an office, a child in their care) settles that first.
 */
import { isUnderWay } from '@aivilization/commerce';
import {
  asAgentId,
  createEventEnvelope,
  refusal,
  refusalCodeOf,
  RefusedError,
  type RefusalReason,
} from '@aivilization/sim-core';
import { heldBySeveral } from '@aivilization/enterprise';
import type { WorldEvent } from '../events';
import { closeEnterpriseRefusal } from './enterprise';
import { freightFor } from '../freight';
import type { WorldProjection } from '../projection';
import { applyWorldEvent } from '../projection';
import { prepareResidentEstateSettlement, wagesLeftOwing } from '../residentEstate';
import type { HouseholdEstateSuccession } from '../residentHouseholdSuccession';
import { jobsLeftByGoing } from '../residentEmploymentDeparture';
import { affairsEndedByGoing, prepareResidentGoing } from '../residentVitality';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import { readInterTownTradeState } from './interTownTrade';
import { officesHeldBy } from './migration';

export const TOWN_DEPARTURE_VERSION = 'town-departure-v1' as const;

/** Why this resident cannot leave now; undefined: they can. */
export function leavingTownBlocker(input: {
  readonly projection: WorldProjection;
  readonly residentId: string;
  readonly gatePlaceId: string;
  readonly wardIds: readonly string[];
}): RefusalReason | undefined {
  if (input.wardIds.length > 0) return refusal('leave-town:ward', { wardId: input.wardIds[0]! });
  const held = heldHereBlocker(input);
  if (held !== undefined) return held;
  if (input.projection.agents[input.residentId]?.locationId !== input.gatePlaceId)
    return refusal('leave-town:not-at-gate', { placeId: input.gatePlaceId });
  return undefined;
}

/** What somebody holds or waits for here that nobody else can hold or take in for them. */
function heldHereBlocker(input: {
  readonly projection: WorldProjection;
  readonly residentId: string;
}): RefusalReason | undefined {
  const { projection: w, residentId: id } = input;
  if (officesHeldBy(w, id).length > 0) return refusal('leave-town:office-held');
  // A firm held with others goes on with them (`sharesTakenOut`).
  const firm = Object.values(w.enterprises).find(
    (one) => one.status !== 'closed' && String(one.ownerAgentId) === id && !heldBySeveral(one),
  );
  if (firm !== undefined) {
    const { enterpriseId } = firm;
    // What keeps it from being closed comes first: it is the next thing to do.
    const open = closeEnterpriseRefusal({
      projection: w,
      enterpriseId,
      actorId: id,
      isLeaving: true,
    });
    return open !== undefined && refusalCodeOf(open) === 'enterprise-has-open-commerce'
      ? open
      : refusal('leave-town:owns-firm', { enterpriseId });
  }
  const title = Object.values(w3PropertyStateOf(w).property?.records ?? {}).find(
    (record) =>
      record.holderId === id || record.shares?.some((share) => share.holderId === id) === true,
  );
  if (title !== undefined)
    return refusal('leave-town:owns-property', { propertyId: title.propertyId });
  // A firm's own dealings with other towns go on without them.
  const underWay = Object.values(readInterTownTradeState(w)?.orders ?? {}).find(
    (order) =>
      order.side === 'buyer' &&
      order.buyerId === id &&
      order.buyerEnterpriseId === undefined &&
      order.buyerWorksId === undefined &&
      isUnderWay(order),
  );
  const goods = underWay?.commodity ?? freightFor(w, { kind: 'agent', id })[0]?.goods;
  if (goods !== undefined) return refusal('leave-town:goods-on-the-way', { goods });
  return undefined;
}

/**
 * Why this resident cannot move to a neighbour town for good now: what nobody else can hold for
 * them. Debts, claims, loans and cases hold nobody: they stand here, and their money follows
 * (`townMail.ts`).
 */
export const settlingElsewhereBlocker = heldHereBlocker;

/**
 * What a settler gives up here before they set off, in one batch: the work in their hands, their
 * share of a firm held with others (paid out to them), their open trade, their job; the pay a firm
 * cannot give them now is a debt that follows them.
 */
export function settlingElsewhereEvents(input: {
  readonly firmReserves?: Readonly<Record<string, number>>;
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly residentId: string;
}): readonly WorldEvent[] {
  const { projection, residentId, simulationId, requestId, nextSequence } = input;
  const ended = affairsEndedByGoing({ ...input, agentId: residentId });
  if (!ended.accepted) throw new RefusedError(ended.reason);
  const without = ended.events.reduce(applyWorldEvent, projection);
  const left = jobsLeftByGoing({
    projection: without,
    simulationId,
    requestId,
    nextSequence: nextSequence + ended.events.length,
    residentId,
  });
  return [
    ...ended.events,
    ...left,
    ...wagesLeftOwing({
      projection: left.reduce(applyWorldEvent, without),
      simulationId,
      requestId,
      nextSequence: nextSequence + ended.events.length + left.length,
      residentId,
    }),
  ];
}

/** The whole departure as one atomic batch, ending with the settlement of what they had. */
export function townDepartureEvents(input: {
  readonly firmReserves?: Readonly<Record<string, number>>;
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly residentId: string;
  readonly homeTown?: string;
  /** Who comes into a house of theirs: they can still have one where they are not. */
  readonly householdSuccession?: HouseholdEstateSuccession;
}): readonly WorldEvent[] {
  const { projection, simulationId, requestId, nextSequence, residentId, homeTown } = input;
  const at = projection.clock.now;
  const going = prepareResidentGoing({
    ...(input.firmReserves ? { firmReserves: input.firmReserves } : {}),
    projection,
    simulationId,
    requestId,
    nextSequence,
    agentId: residentId,
    departure: (sequence) =>
      createEventEnvelope({
        id: `${requestId}:left`,
        simulationId,
        sequence,
        occurredAt: at,
        type: 'AgentEmigrated' as const,
        payload: {
          agentId: asAgentId(residentId),
          cause: 'own-decision',
          emigratedAt: at,
          ...(homeTown === undefined ? {} : { homeTown }),
          policyVersion: TOWN_DEPARTURE_VERSION,
          estate: {
            burnedCurrency: 0,
            inventoryByCommodity: {},
            depositForfeited: 0,
            writtenOffLoanIds: [],
          },
        },
      }),
  });
  if (!going.accepted) throw new RefusedError(going.reason);
  return [
    ...going.events,
    ...prepareResidentEstateSettlement({
      ...(input.firmReserves ? { firmReserves: input.firmReserves } : {}),
      projection: going.events.reduce(applyWorldEvent, projection),
      residentId,
      simulationId,
      requestId,
      nextSequence: nextSequence + going.events.length,
      ...(input.householdSuccession === undefined
        ? {}
        : { householdSuccession: input.householdSuccession }),
    }),
  ];
}
