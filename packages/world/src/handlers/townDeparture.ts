/**
 * A resident leaves the town for good, by their own decision (`town-departure-v1`). What was open
 * with them closes the way it closes with somebody who died (their job, their open dealings, what
 * they owe, as far as their money goes); the difference is whose the rest is: theirs, so the money
 * and the goods leave the town with them. Whoever still holds something nobody else can hold for
 * them (a firm, a home or land, an office, a child in their care) settles that first.
 */
import {
  asAgentId,
  createEventEnvelope,
  refusal,
  RefusedError,
  type RefusalReason,
} from '@aivilization/sim-core';
import { isUnresolvedDefault } from '@aivilization/credit';
import { heldBySeveral } from '@aivilization/enterprise';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { applyWorldEvent } from '../projection';
import { prepareResidentEstateSettlement } from '../residentEstate';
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
  readonly wardIds: readonly string[];
}): RefusalReason | undefined {
  const { projection: w, residentId: id } = input;
  if (input.wardIds.length > 0) return refusal('leave-town:ward', { wardId: input.wardIds[0]! });
  if (officesHeldBy(w, id).length > 0) return refusal('leave-town:office-held');
  // A firm held with others goes on with them (`sharesTakenOut`).
  const firm = Object.values(w.enterprises).find(
    (one) => one.status !== 'closed' && String(one.ownerAgentId) === id && !heldBySeveral(one),
  );
  if (firm !== undefined)
    return refusal('leave-town:owns-firm', { enterpriseId: firm.enterpriseId });
  const title = Object.values(w3PropertyStateOf(w).property?.records ?? {}).find(
    (record) =>
      record.holderId === id || record.shares?.some((share) => share.holderId === id) === true,
  );
  if (title !== undefined)
    return refusal('leave-town:owns-property', { propertyId: title.propertyId });
  // A firm's own dealings with other towns go on without them.
  const underWay = Object.values(readInterTownTradeState(w)?.contracts ?? {}).find((contract) =>
    contract.side === 'buyer'
      ? contract.buyerId === id &&
        contract.buyerEnterpriseId === undefined &&
        contract.status === 'accepted'
      : contract.sellerId === id &&
        contract.sellerEnterpriseId === undefined &&
        contract.status === 'dispatched',
  );
  if (underWay !== undefined)
    return refusal('leave-town:goods-on-the-way', { contractId: underWay.contractId });
  return undefined;
}

/**
 * Why this resident cannot move to a neighbour town for good now. What holds somebody who leaves
 * the county holds them too; and as this town keeps their name, not an estate to settle, they
 * close their account with its bank themselves.
 */
export function settlingElsewhereBlocker(input: {
  readonly projection: WorldProjection;
  readonly residentId: string;
  readonly wardIds: readonly string[];
}): RefusalReason | undefined {
  const { projection: w, residentId: id } = input;
  const held = heldHereBlocker(input);
  if (held !== undefined) return held;
  const owes = Object.values(w.bank?.loans ?? {}).some(
    (loan) =>
      loan.borrowerAgentId === id && (loan.status === 'active' || isUnresolvedDefault(loan)),
  );
  return owes || (w.bank?.deposits[id] ?? 0) > 0 ? refusal('leave-town:bank-open') : undefined;
}

/**
 * What a settler gives up here before they set off, in one batch: the work in their hands, their
 * share of a firm held with others (paid out to them), their open trade, their job.
 */
export function settlingElsewhereEvents(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly residentId: string;
}): readonly WorldEvent[] {
  const { projection, residentId, simulationId, requestId, nextSequence } = input;
  const ended = affairsEndedByGoing({ ...input, agentId: residentId });
  if (!ended.accepted) throw new RefusedError(ended.reason);
  return [
    ...ended.events,
    ...jobsLeftByGoing({
      projection: ended.events.reduce(applyWorldEvent, projection),
      simulationId,
      requestId,
      nextSequence: nextSequence + ended.events.length,
      residentId,
    }),
  ];
}

/** The whole departure as one atomic batch, ending with the settlement of what they had. */
export function townDepartureEvents(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly residentId: string;
}): readonly WorldEvent[] {
  const { projection, simulationId, requestId, nextSequence, residentId } = input;
  const at = projection.clock.now;
  const going = prepareResidentGoing({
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
      projection: going.events.reduce(applyWorldEvent, projection),
      residentId,
      simulationId,
      requestId,
      nextSequence: nextSequence + going.events.length,
    }),
  ];
}
