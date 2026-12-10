/**
 * Shared helpers of block Ⅱ's `feature.invoke` operations (W3 block Ⅱ).
 *
 * Argument guards, the feature gate, office checks, the committed reference price and the composite
 * context are read here from committed state and the town definition only. No clock beyond the
 * world's own `clock.now`, no randomness, no I/O.
 */
import type { CompositeContext, W3PropertyFact, WorldProjection } from '@aivilization/world';
import {
  envelopes,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import type { OpenSocietyEffects } from '../types';

export const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
export const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
export const commit = (
  capability: string,
  effects: OpenSocietyEffects,
  data: unknown,
): FeatureOperationOutcome => ({ kind: 'commit', capability, effects, data });

export const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
export const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
export const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const nowOf = (context: FeatureOperationContext): number => context.state.world.clock.now;

/** True when the town's manifest enabled the W3 key. */
export function w3KeyEnabled(context: FeatureOperationContext, key: string): boolean {
  return (
    (context.manifest.enabledW3Features as readonly string[] | undefined)?.includes(key) ?? false
  );
}

/** True when the town's manifest enabled the W2b key. */
export function w2bKeyEnabled(
  context: { readonly manifest: FeatureOperationContext['manifest'] },
  key: string,
): boolean {
  return (
    (context.manifest.enabledW2bFeatures as readonly string[] | undefined)?.includes(key) ?? false
  );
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

/** True when the actor holds one of the named public offices right now. */
export function holdsOffice(
  world: WorldProjection,
  actorId: string,
  officeIds: readonly string[] | undefined,
): boolean {
  const offices = world.publicGovernance?.authority.offices;
  if (offices === undefined || officeIds === undefined) return false;
  return officeIds.some((officeId) => offices.seats[officeId]?.holder?.residentId === actorId);
}

/** The holder of the first named office that has one, if any. */
export function officeHolder(
  world: WorldProjection,
  officeIds: readonly string[] | undefined,
): string | undefined {
  const offices = world.publicGovernance?.authority.offices;
  if (offices === undefined || officeIds === undefined) return undefined;
  for (const officeId of officeIds) {
    const holder = offices.seats[officeId]?.holder?.residentId;
    if (holder !== undefined) return holder;
  }
  return undefined;
}

/** A price per unit from the outside market's pool: the committed reference for T11. */
export function referencePrice(world: WorldProjection, commodity: string): number {
  const pool = Object.values(world.marketPools).find(
    (candidate) => candidate.commodity === commodity,
  );
  return pool === undefined || pool.commodityReserve <= 0
    ? 0
    : Math.round((pool.currencyReserve / pool.commodityReserve) * 1e6) / 1e6;
}

/** The W2b registry roots (the definition's own recipes), from the registry clause. */
export function rootArtifactIds(context: FeatureOperationContext): readonly string[] {
  const clauses = context.definition.w2b?.information as
    | Readonly<Record<string, unknown>>
    | undefined;
  const registry = clauses?.['invention-registry-v1'] as
    | { readonly rootArtifactIds?: readonly string[] }
    | undefined;
  return registry?.rootArtifactIds ?? [];
}

/** The composite context of this town, or undefined when it lacks the clause or the W2a space. */
export function compositeContextOf(context: FeatureOperationContext): CompositeContext | undefined {
  const terms = context.definition.w3?.composite;
  const w2 = context.definition.w2;
  if (terms === undefined || w2 === undefined) return undefined;
  const world = context.state.world;
  return {
    terms,
    attributeSpace: w2.attributeSpace,
    hedonicPricing: w2.hedonicPricing,
    combinationLaws: w2.combinationLaws,
    rootArtifactIds: rootArtifactIds(context),
    goods: context.definition.economy.goods.goods.map((good) => good.name),
    priceOf: (commodity) => referencePrice(world, commodity),
  };
}

/** Wraps handler facts into one commit's envelopes, numbered after the committed sequence. */
export function factsCommit(
  context: FeatureOperationContext,
  capability: string,
  facts: readonly W3PropertyFact[],
  data: unknown,
  extra: Omit<OpenSocietyEffects, 'worldEvents'> = {},
): FeatureOperationOutcome {
  return commit(capability, { ...extra, worldEvents: envelopes(context, facts) }, data);
}

/** A string id from the payload, or one derived from the request id. */
export function idFrom(context: FeatureOperationContext, field: string, prefix: string): string {
  const given = context.payload[field];
  return isName(given) ? given : `${prefix}:${context.requestId}`;
}
