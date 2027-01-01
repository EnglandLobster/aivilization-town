/**
 * Shared helpers of block Ⅱ's `feature.invoke` operations (W3 block Ⅱ).
 *
 * Argument guards, the feature gate, office checks, the committed reference price and the composite
 * context are read here from committed state and the town definition only. No clock beyond the
 * world's own `clock.now`, no randomness, no I/O.
 */
import { type RefusalReason } from '@aivilization/sim-core';
import { type W3PropertyFact, type WorldProjection } from '@aivilization/world';
import {
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { leasesWithTitles } from '../housing/leaseWithTitle';
import type { OpenSocietyEffects } from '../types';

export const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({
  kind: 'refused',
  reason,
});
const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

export const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
export const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
export const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export const nowOf = (context: FeatureOperationContext): number => context.state.world.clock.now;

/** True when the town's definition enables the W3 key. */
export function w3KeyEnabled(context: FeatureOperationContext, key: string): boolean {
  const w3 = context.manifest.townDefinition?.w3;
  if (w3 === undefined) return false;
  switch (key) {
    case 'development-permit-v1':
      return w3.permits !== undefined;
    case 'property-transfer-v1':
      return w3.property !== undefined;
    case 'functional-districts-v1':
      return w3.districts !== undefined;
    case 'field-diffusion-v1':
      return w3.diffusion !== undefined;
    case 'outside-candidates-v1':
      return w3.outsideCandidates !== undefined;
    default:
      return false;
  }
}

/** The resident a party acts through: an enterprise's owner, or the resident itself. */
export function actingResident(world: WorldProjection, partyId: string): string {
  return world.enterprises[partyId]?.ownerAgentId ?? partyId;
}

/** True when the actor may act for the party (itself, or as the enterprise's owner). */
export function actsFor(context: FeatureOperationContext, partyId: string): boolean {
  return actingResident(context.state.world, partyId) === context.actorId;
}

export function partyExists(world: WorldProjection, partyId: unknown): partyId is string {
  return (
    isName(partyId) &&
    (world.agents[partyId] !== undefined || world.enterprises[partyId] !== undefined)
  );
}

/** The current holder of one named office. */
const holderOfOffice = (world: WorldProjection, officeId: string): string | undefined =>
  world.publicGovernance?.authority.offices?.seats[officeId]?.holder?.residentId;

/** True when the actor holds one of the named public offices right now. */
export function holdsOffice(
  world: WorldProjection,
  actorId: string,
  officeIds: readonly string[] | undefined,
): boolean {
  if (officeIds === undefined) return false;
  return officeIds.some((officeId) => holderOfOffice(world, officeId) === actorId);
}

/**
 * Who decides on what this person asks of the town: whoever holds the first of these offices, but
 * nobody on a matter of their own, which goes to the next one named.
 */
export function officeDeciding(
  world: WorldProjection,
  officeIds: readonly string[] | undefined,
  applicantId: string,
): string | undefined {
  return officeIds
    ?.map((officeId) => holderOfOffice(world, officeId))
    .find((holder) => holder !== undefined && holder !== applicantId);
}

/** Wraps handler facts into one commit's envelopes, numbered after the committed sequence. */
export function factsCommit(
  context: FeatureOperationContext,
  capability: string,
  facts: readonly W3PropertyFact[],
  data: unknown,
  extra: Omit<OpenSocietyEffects, 'worldEvents'> = {},
): FeatureOperationOutcome {
  const { agreementEvents, freed } = leasesWithTitles(context, facts);
  return commit(
    capability,
    {
      ...extra,
      worldEvents: envelopes(context, [...facts, ...freed]),
      ...(agreementEvents.length === 0
        ? {}
        : { agreementEvents: [...(extra.agreementEvents ?? []), ...agreementEvents] }),
    },
    data ?? null,
  );
}

/** A string id from the payload, or one derived from the request id. */
export function idFrom(context: FeatureOperationContext, field: string, prefix: string): string {
  const given = context.payload[field];
  return isName(given) ? given : `${prefix}:${context.requestId}`;
}
