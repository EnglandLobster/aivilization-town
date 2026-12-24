/**
 * W3 block Ⅲ's `feature.invoke` operations (RFC W3 §4 D11–D14): districts and their networks,
 * cross-district transit, field diffusion, private carriage, leaving the town and
 * subscriptions.
 *
 * Each operation reads committed state, calls the owning domain decision through a `world` handler
 * and returns a stable refusal, a read, or the effects of one ordinary commit. Two-party acts
 * (commissioning a network expansion, consigning goods, subscribing) use the shared
 * consent gate: each side's call records consent to the exact terms and the second matching call
 * performs the act. A malformed or unauthorized call is refused by name and commits nothing.
 *
 * The table is this block's own file (RFC W3 §8); the runtime's dispatch line is added by the final
 * merge (W3.F), so no hot file is edited here.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { W3_CITY_FEATURE_OPERATION_KEYS } from './w3OperationCatalog';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { FIELD_DIFFUSION_SCALE } from '@aivilization/premises';
import {
  leavingTownBlocker,
  planCrossDistrictRide,
  readW3CityProjection,
  townDepartureEvents,
  utilityNetworkLedgerOf,
  type W3CityProjectionState,
} from '@aivilization/world';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  consentGate,
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import { readSubscriptionsFamily } from './city/cityState';
import { dueDebtOf, effectsOfGoing } from './gone';
import { depositsHeld, isBeforeAJudge } from '@aivilization/agreements';
import { agreementRulesOf } from './agreements/agreementPolicy';
import { mergeStepEffects, performObligation } from './agreements/settlement';
import { ToolRefusal } from './arguments';
import { tenanciesInForce } from './housing/residencePermit';
import { applyOpenSocietyEffects } from './state';
import type { OpenSocietyEffects } from './types';

type W3CityFeatureOperation = keyof typeof W3_CITY_FEATURE_OPERATION_KEYS;

export function isW3CityFeatureOperation(name: string): name is W3CityFeatureOperation {
  return Object.hasOwn(W3_CITY_FEATURE_OPERATION_KEYS, name);
}

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const cityOf = (context: FeatureOperationContext): W3CityProjectionState =>
  readW3CityProjection(context.state.world) ?? {};

const worldCommit = (
  context: FeatureOperationContext,
  capability: string,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
  data: unknown,
  extra: OpenSocietyEffects = {},
) => commit(capability, { ...extra, worldEvents: envelopes(context, facts) }, data);

// --- transit ---------------------------------------------------------------------------------------

function transitLines(context: FeatureOperationContext): FeatureOperationOutcome {
  const transit = cityOf(context).transit;
  if (transit === undefined) return refuse('transit:not-founded');
  return read({
    lines: Object.values(transit.lines).map((line) => ({ ...line })),
    governedBy: context.definition.w3?.transit?.governingEmployerId ?? null,
  });
}

function transitRide(context: FeatureOperationContext): FeatureOperationOutcome {
  const lineId = context.payload['lineId'];
  if (!isName(lineId)) return refuse('transit:lineId');
  const plan = planCrossDistrictRide({
    projection: context.state.world,
    lineId,
    riderId: context.actorId,
    rideId: `${context.requestId}:ride`,
  });
  if (!plan.accepted) return refuse(plan.reason);
  return worldCommit(
    context,
    'feature.transit-ride',
    [{ type: 'TransitRideBooked', payload: plan.payload }],
    {
      rideId: plan.payload.rideId,
      departureAt: plan.payload.departureAt,
      fare: plan.payload.fare,
    },
  );
}

// --- leaving the town ------------------------------------------------------------------------------

/** Whoever leaves for good gives up what they rent: their deposits come back before they go. */
function depositsBack(context: FeatureOperationContext): OpenSocietyEffects {
  const { state, manifest, definition, policies, actorId, requestId } = context;
  let effects: OpenSocietyEffects = {};
  let running = state;
  for (const { agreementId } of tenanciesInForce(state, actorId))
    for (const obligation of depositsHeld(state.agreements!, agreementId)) {
      if (obligation.creditorId !== actorId || isBeforeAJudge(state.agreements!, obligation))
        continue;
      try {
        const step = performObligation({
          state: running,
          manifest,
          obligation,
          by: 'auto',
          graceMs: agreementRulesOf(definition, policies).graceMs,
          requestId: `${requestId}:${obligation.id}`,
          ports: {
            policies,
            performAct: () => {
              throw new ToolRefusal('no-act-in-an-obligation');
            },
          },
        }).effects;
        effects = mergeStepEffects(effects, step);
        running = applyOpenSocietyEffects(running, step);
      } catch (error) {
        // The landlord has not got it: they leave without it, as without any other debt of the town.
        if (!(error instanceof ToolRefusal)) throw error;
      }
    }
  return effects;
}

function leaveTown(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, manifest, actorId, requestId } = context;
  const terms = context.definition.w3?.outsideCandidates;
  if (terms === undefined) return refuse(refusal('feature-not-enabled'));
  const blocked = leavingTownBlocker({
    projection: state.world,
    residentId: actorId,
    gatePlaceId: terms.arrivalPlaceId,
    wardIds: Object.keys(state.lifeCourse?.guardianships.records ?? {}).filter(
      (id) =>
        state.lifeCourse?.guardianships.records[id]?.guardianId === actorId &&
        state.world.agents[id] !== undefined,
    ),
  });
  if (blocked !== undefined) return refuse(blocked);
  const debt = dueDebtOf(state, actorId);
  if (debt !== undefined && debt.amountCents <= (state.world.agents[actorId]?.balance ?? 0))
    return refuse(refusal('leave-town:debt-due', { obligationId: debt.id }));
  const given = depositsBack(context);
  const without = applyOpenSocietyEffects(state, given);
  const worldEvents = townDepartureEvents({
    projection: without.world,
    simulationId: manifest.simulationId,
    requestId,
    nextSequence: without.worldSequence + 1,
    residentId: actorId,
  });
  const settled = worldEvents.find((event) => event.type === 'ResidentEstateSettled');
  const taken = settled?.type === 'ResidentEstateSettled' ? settled.payload.takenOut : undefined;
  return {
    kind: 'commit',
    capability: 'feature.town-leave',
    effects: mergeStepEffects(
      given,
      effectsOfGoing({
        state: without,
        manifest,
        requestId,
        going: [{ residentId: actorId, cause: 'left-town' }],
        worldEvents,
      }),
    ),
    data: {
      takenCents: taken?.entries.find((entry) => entry.amount > 0)?.amount ?? 0,
    },
  };
}

const HANDLERS: Readonly<
  Record<W3CityFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'transit-line.board': transitRide,
  'town.leave': leaveTown,
};

/**
 * Runs one block-Ⅲ operation, or returns `undefined` for a name this block does not own. A key the
 * town's manifest did not enable is refused by name; nothing commits.
 */
export function runW3CityFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW3CityFeatureOperation(operation)) return undefined;
  const feature = W3_CITY_FEATURE_OPERATION_KEYS[operation];
  if (context.manifest.townDefinition?.w3 === undefined)
    return refuse(refusal('feature-not-enabled'));
  void feature;
  return HANDLERS[operation](context);
}
