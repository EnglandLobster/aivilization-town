import {
  FACT_REF_KINDS,
  resolveFactRef,
  type FactRef,
  type FactRefKind,
  type FactRefRegistry,
  type FactRefResolution,
} from './factRef';
import type { ReviewFactRecord } from './factIndex';
import type { OpenSocietyState } from '../types';

/**
 * The one place a `FactRef` becomes a resolution. It reads only the derived reviewable-fact index
 * and living/office facts; it never opens a source record, so a private field can never be expanded
 * and then deleted. Every result is already a whitelist.
 */

export function isLivingResident(state: OpenSocietyState, residentId: string): boolean {
  return (
    state.residents[residentId] !== undefined &&
    state.world.agents[residentId] !== undefined &&
    state.residents[residentId]?.deceased === undefined
  );
}

function subjectOf(record: ReviewFactRecord, viewerId: string): string | undefined {
  if (record.subjectRole !== undefined)
    return record.parties.find((party) => party.role === record.subjectRole)?.residentId;
  if (record.parties.length === 2) {
    const own = record.parties.find((party) => party.residentId === viewerId);
    if (own) return record.parties.find((party) => party !== own)?.residentId;
  }
  return undefined;
}

function resolutionOf(
  state: OpenSocietyState,
  fact: FactRef,
  viewerId: string,
): FactRefResolution | undefined {
  const record = state.reviewFacts?.records[`${fact.kind}|${fact.sourceId}`];
  if (!record) return undefined;
  const living = isLivingResident(state, viewerId);
  const own = record.parties.find((party) => party.residentId === viewerId);
  const roleMayAttach =
    record.attachRoles === 'public'
      ? true
      : own !== undefined && record.attachRoles.includes(own.role);
  const subjectId = subjectOf(record, viewerId);
  const viewerCanAttach =
    living && roleMayAttach && subjectId !== undefined && subjectId !== viewerId;
  return {
    kind: record.kind,
    sourceId: record.sourceId,
    parties: record.parties,
    occurredAt: record.occurredAt,
    ...(viewerCanAttach ? { reviewSubjectId: subjectId } : {}),
    viewerCanAttach,
    public: record.publicFields,
    ...(record.publicKind ? { publicKind: true } : {}),
  };
}

const resolver =
  (state: OpenSocietyState) =>
  (fact: FactRef, viewerId: string): FactRefResolution | undefined =>
    resolutionOf(state, fact, viewerId);

/** A registry over the town's current derived fact index. */
export function createFactRefRegistry(state: OpenSocietyState): FactRefRegistry {
  const resolve = resolver(state);
  return {
    resolvers: Object.fromEntries(FACT_REF_KINDS.map((kind) => [kind, resolve])) as Record<
      FactRefKind,
      typeof resolve
    >,
  };
}

/**
 * The worker-side convenience over the single entry point: build the town's registry and call
 * `resolveFactRef`. No other module resolves a fact by another route.
 */
export function resolveReviewFact(
  state: OpenSocietyState,
  fact: FactRef,
  viewerId: string,
): FactRefResolution | undefined {
  return resolveFactRef(createFactRefRegistry(state), fact, viewerId);
}

/** The office's current holder, for an office act's additional reply right. */
export function currentOfficeHolder(state: OpenSocietyState, officeId: string): string | undefined {
  return state.world.publicGovernance?.authority.offices?.seats[officeId]?.holder?.residentId;
}
