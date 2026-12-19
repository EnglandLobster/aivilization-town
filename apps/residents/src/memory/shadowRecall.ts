/**
 * Phase-1 runtime shadow wiring for the memory graph: fetch the viewer-scoped authorised-fact
 * projection from the resident's own town route, freeze one wake snapshot and build the private
 * experience graph for this wake's active recall. Nothing here changes prompts, briefs or tool
 * tables; failures stay non-fatal and graph-off/legacy wakes issue no request at all.
 */
import {
  AUTHORIZED_FACT_PROJECTION_VERSION,
  MEMORY_WAKE_SNAPSHOT_VERSION,
  NECESSARY_DECISION_CATEGORIES,
  NECESSARY_FACTS_VERSION,
  type AuthorizedFact,
  type AuthorizedFactDetail,
  type AuthorizedFactProjection,
  type MemoryGraph,
  type MemoryLookupBasis,
  type MemoryWakeSnapshot,
  type NecessaryDecisionType,
  type NecessaryFactsResult,
} from '@aivilization/memory';
import { townRequest, type TownConnection } from '../townConnection';
import { buildExperienceGraph, type ExperienceGraphLifeNodeInput } from './experienceGraph';
import { readMemoryLog, townRoster } from './memoryLog';
import type { ResidentRecallDetailLookup } from './memorySession';
import { RESIDENT_MEMORY_V2_VERSION, type MemoryEvent, type WorkingMemory } from './workingMemory';

export const MEMORY_SHADOW_VERSION = 'memory-shadow-v1' as const;

export type MemoryShadowProjection = {
  readonly version: typeof MEMORY_SHADOW_VERSION;
  readonly townId: string;
  readonly simTime: number;
  readonly revision: number;
  readonly projection: AuthorizedFactProjection;
  /** Phase 2: the ordinary-wake necessary facts of the same committed state. */
  readonly necessary?: NecessaryFactsResult;
};

export type MemoryShadowDetailResponse = {
  readonly detail: AuthorizedFactDetail | null;
};

export type LoadMemoryShadowProjection = (
  connection: TownConnection,
) => Promise<MemoryShadowProjection>;
export type LoadMemoryShadowDetail = (
  connection: TownConnection,
  originalRef: string,
) => Promise<AuthorizedFactDetail | null>;

export type PreparedResidentMemoryGraph = {
  readonly experienceGraph: true;
  readonly memoryGraph: MemoryGraph;
  readonly wakeSnapshot: MemoryWakeSnapshot;
  readonly recallDetailLookup: ResidentRecallDetailLookup;
  /**
   * Phase 2: the ordinary-wake necessary facts read with the projection (same viewer and
   * revision). Absent when the town did not send them or the shadow read failed.
   */
  readonly necessary?: NecessaryFactsResult;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function parseProjection(value: unknown): MemoryShadowProjection | undefined {
  if (!isObject(value) || value.version !== MEMORY_SHADOW_VERSION) return undefined;
  if (typeof value.townId !== 'string' || value.townId === '') return undefined;
  if (typeof value.simTime !== 'number' || !Number.isFinite(value.simTime)) return undefined;
  if (typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision)) return undefined;
  if (!isObject(value.projection)) return undefined;
  const projection = value.projection;
  if (
    projection.version !== AUTHORIZED_FACT_PROJECTION_VERSION ||
    typeof projection.viewerId !== 'string' ||
    typeof projection.commitSequence !== 'number' ||
    typeof projection.simTime !== 'number' ||
    !Array.isArray(projection.facts)
  )
    return undefined;
  if (projection.commitSequence !== value.revision) return undefined;
  return value as unknown as MemoryShadowProjection;
}

/** A necessary-facts result that belongs to `viewerId` (and to `revision`, when given). */
export function parseNecessaryFacts(
  value: unknown,
  viewerId: string,
  revision?: number,
): NecessaryFactsResult | undefined {
  if (!isObject(value) || value.version !== NECESSARY_FACTS_VERSION) return undefined;
  if (value.viewerId !== viewerId) return undefined;
  if (
    typeof value.decisionType !== 'string' ||
    !Object.hasOwn(NECESSARY_DECISION_CATEGORIES, value.decisionType)
  )
    return undefined;
  if (typeof value.commitSequence !== 'number' || typeof value.simTime !== 'number')
    return undefined;
  if (revision !== undefined && value.commitSequence !== revision) return undefined;
  if (!Array.isArray(value.items)) return undefined;
  for (const item of value.items)
    if (
      !isObject(item) ||
      typeof item.itemId !== 'string' ||
      typeof item.category !== 'string' ||
      typeof item.line !== 'string' ||
      !Array.isArray(item.participantIds) ||
      !isObject(item.details) ||
      typeof item.details.ref !== 'string'
    )
      return undefined;
  return value as unknown as NecessaryFactsResult;
}

export const MEMORY_NECESSARY_VERSION = 'memory-necessary-v1' as const;
export type NecessaryFactsRequestBody = {
  readonly decisionType: NecessaryDecisionType;
  readonly counterpartyId?: string;
};

/**
 * POST /memory/necessary: the necessary-facts query for one decision of the caller (never of
 * another viewer). The same query the brief's facts column is built from.
 */
export async function fetchNecessaryFacts(
  connection: TownConnection,
  viewerId: string,
  request: NecessaryFactsRequestBody,
): Promise<NecessaryFactsResult> {
  const value = await townRequest(connection, '/memory/necessary', {
    decisionType: request.decisionType,
    ...(request.counterpartyId === undefined ? {} : { counterpartyId: request.counterpartyId }),
  });
  if (!isObject(value) || value.version !== MEMORY_NECESSARY_VERSION)
    throw new Error('invalid-memory-necessary');
  const result = parseNecessaryFacts(
    value.result,
    viewerId,
    typeof value.revision === 'number' ? value.revision : undefined,
  );
  if (result === undefined || result.decisionType !== request.decisionType)
    throw new Error('invalid-memory-necessary');
  return result;
}

function parseDetail(value: unknown): AuthorizedFactDetail | null {
  if (!isObject(value) || !('detail' in value)) throw new Error('invalid-memory-shadow-detail');
  const detail = value.detail;
  if (detail === null) return null;
  if (!isObject(detail) || !isObject(detail.fact)) throw new Error('invalid-memory-shadow-detail');
  if (detail.access !== 'full' && detail.access !== 'learned-only')
    throw new Error('invalid-memory-shadow-detail');
  if (
    typeof detail.fact.viewerId !== 'string' ||
    detail.fact.viewerId === '' ||
    typeof detail.fact.originalRef !== 'string' ||
    detail.fact.originalRef === ''
  )
    throw new Error('invalid-memory-shadow-detail');
  return detail as unknown as AuthorizedFactDetail;
}

/** GET /memory/shadow: the caller's own viewer-scoped complete authorised-fact projection. */
export async function fetchMemoryShadowProjection(
  connection: TownConnection,
): Promise<MemoryShadowProjection> {
  const parsed = parseProjection(await townRequest(connection, '/memory/shadow'));
  if (parsed === undefined) throw new Error('invalid-memory-shadow-projection');
  return parsed;
}

/** POST /memory/shadow-detail: current-permission detail lookup for one original reference. */
export async function fetchMemoryShadowDetail(
  connection: TownConnection,
  originalRef: string,
): Promise<AuthorizedFactDetail | null> {
  return parseDetail(await townRequest(connection, '/memory/shadow-detail', { originalRef }));
}

function contextTime(context: Readonly<Record<string, unknown>>): number | undefined {
  if (typeof context.simulationTime === 'number' && Number.isFinite(context.simulationTime))
    return context.simulationTime;
  const clock = isObject(context.clock) ? context.clock : undefined;
  return typeof clock?.nowMs === 'number' && Number.isFinite(clock.nowMs) ? clock.nowMs : undefined;
}

export function contextLifeSpine(
  context: Readonly<Record<string, unknown>>,
): readonly ExperienceGraphLifeNodeInput[] | undefined {
  if (!Array.isArray(context.lifeSpine)) return undefined;
  const out: ExperienceGraphLifeNodeInput[] = [];
  for (const raw of context.lifeSpine) {
    if (!isObject(raw)) continue;
    if (typeof raw.seq !== 'number' || typeof raw.occurredAt !== 'number') continue;
    if (typeof raw.text !== 'string' || raw.text.trim() === '') continue;
    out.push({
      seq: raw.seq,
      occurredAt: raw.occurredAt,
      text: raw.text,
      ...(typeof raw.learnedAt === 'number' ? { learnedAt: raw.learnedAt } : {}),
      ...(typeof raw.invalidatedAt === 'number' ? { invalidatedAt: raw.invalidatedAt } : {}),
      ...(typeof raw.eventId === 'string' ? { eventId: raw.eventId } : {}),
      ...(typeof raw.category === 'string' ? { category: raw.category } : {}),
      ...(Array.isArray(raw.peerIds)
        ? {
            peerIds: raw.peerIds.filter(
              (value): value is string => typeof value === 'string' && value !== '',
            ),
          }
        : {}),
    });
  }
  return out.length === 0 ? [] : out;
}

function contextPolicyVersion(context: Readonly<Record<string, unknown>>): string {
  if (typeof context.memoryPolicyVersion === 'string') return context.memoryPolicyVersion;
  if (typeof context.memoryVersion === 'string') return context.memoryVersion;
  return RESIDENT_MEMORY_V2_VERSION;
}

function fallbackPrivateSequence(
  memory: WorkingMemory,
  events: readonly MemoryEvent[] | undefined,
) {
  if (events !== undefined) return events.length;
  const intentSeq = (memory.intentions ?? []).reduce(
    (max, intention) => Math.max(max, intention.seq),
    0,
  );
  return Math.max(
    0,
    memory.nextSeq - 1,
    memory.nextJotSeq - 1,
    intentSeq,
    memory.temperamentChanges?.length ?? 0,
  );
}

/**
 * Prepare the graph inputs for one split-strategy wake. The town projection fetch and detail
 * resolution are best-effort: a failing route leaves a private-only graph (or the no-op graph)
 * and never throws into the wake. The caller still passes `experienceGraph: true` so an empty or
 * failed shadow path never silently falls back to scanning the raw private diary.
 */
export async function prepareResidentMemoryGraph(input: {
  readonly connection: TownConnection;
  readonly context: Readonly<Record<string, unknown>>;
  readonly memory: WorkingMemory;
  readonly actorId: string;
  readonly turnId: string;
  readonly directory: string;
  readonly wakeId?: string;
  readonly loadShadowProjection?: LoadMemoryShadowProjection;
  readonly loadShadowDetail?: LoadMemoryShadowDetail;
}): Promise<PreparedResidentMemoryGraph | undefined> {
  let events: readonly MemoryEvent[] | undefined;
  try {
    events = readMemoryLog(input.directory).events;
  } catch {
    events = undefined;
  }
  let shadow: MemoryShadowProjection | undefined;
  try {
    shadow = await (input.loadShadowProjection ?? fetchMemoryShadowProjection)(input.connection);
  } catch {
    shadow = undefined;
  }
  // Adopt the shadow snapshot only when the whole response belongs to this viewer and revision;
  // a foreign or malformed projection must not even shift this wake's town/time/revision.
  const acceptedShadow =
    shadow !== undefined &&
    shadow.version === MEMORY_SHADOW_VERSION &&
    typeof shadow.townId === 'string' &&
    shadow.townId !== '' &&
    typeof shadow.simTime === 'number' &&
    Number.isFinite(shadow.simTime) &&
    typeof shadow.revision === 'number' &&
    Number.isSafeInteger(shadow.revision) &&
    isObject(shadow.projection) &&
    shadow.projection.version === AUTHORIZED_FACT_PROJECTION_VERSION &&
    shadow.projection.viewerId === input.actorId &&
    shadow.projection.commitSequence === shadow.revision &&
    Array.isArray(shadow.projection.facts)
      ? shadow
      : undefined;
  const projection = acceptedShadow?.projection;
  const townId =
    acceptedShadow?.townId ??
    (typeof input.context.townId === 'string'
      ? input.context.townId
      : isObject(input.context.town)
        ? typeof input.context.town.id === 'string'
          ? input.context.town.id
          : ''
        : '');
  const simTime = acceptedShadow?.simTime ?? contextTime(input.context) ?? 0;
  const revision =
    acceptedShadow?.revision ??
    (typeof input.context.revision === 'number' && Number.isFinite(input.context.revision)
      ? input.context.revision
      : 0);
  const snapshot: MemoryWakeSnapshot = {
    version: MEMORY_WAKE_SNAPSHOT_VERSION,
    townId,
    residentId: input.actorId,
    simTime,
    worldCommitSequence: revision,
    privateSequence: fallbackPrivateSequence(input.memory, events),
    policyVersion: contextPolicyVersion(input.context),
    wakeId: input.wakeId ?? input.turnId,
  };
  let graph: MemoryGraph;
  try {
    const lifeSpine = contextLifeSpine(input.context);
    graph = buildExperienceGraph({
      snapshot,
      ...(events === undefined ? {} : { events }),
      memory: input.memory,
      ...(projection === undefined ? {} : { authorizedFacts: projection }),
      ...(lifeSpine === undefined ? {} : { lifeSpine }),
      roster: townRoster(input.context),
    });
  } catch {
    return undefined;
  }
  // The projection fetched at wake start already carries the viewer's authorised facts and any
  // original text the viewer received. Facts behind a live permission scope are confirmed through
  // the town's current-permission detail route before their original text is expanded; a failed or
  // revoked confirmation yields only a summary, never hidden text.
  const loadDetail = input.loadShadowDetail ?? fetchMemoryShadowDetail;
  const factsByRef = new Map<string, AuthorizedFact>();
  for (const fact of projection?.facts ?? []) {
    factsByRef.set(fact.originalRef, fact);
    if (!factsByRef.has(fact.source.recordId)) factsByRef.set(fact.source.recordId, fact);
  }
  const scopedRefs = new Set(
    [...new Set((projection?.facts ?? []).map((fact) => fact.originalRef))].filter(
      (ref) => factsByRef.get(ref)?.permissionScope !== undefined,
    ),
  );
  const scopedDetails = new Map<string, AuthorizedFactDetail | null | undefined>();
  if (projection !== undefined && scopedRefs.size > 0) {
    await Promise.all(
      [...scopedRefs].map(async (ref) => {
        try {
          scopedDetails.set(ref, await loadDetail(input.connection, ref));
        } catch {
          scopedDetails.set(ref, undefined);
        }
      }),
    );
  }
  const recallDetailLookup: ResidentRecallDetailLookup = (request) => {
    const basis: MemoryLookupBasis = request.lookupBasis;
    if (basis.kind !== 'authorized-fact-detail') return undefined;
    if (projection === undefined || projection.viewerId !== snapshot.residentId) return undefined;
    const fact = factsByRef.get(basis.originalRef);
    if (fact === undefined) return undefined;
    let detail: AuthorizedFactDetail | null | undefined;
    if (fact.permissionScope !== undefined) {
      detail = scopedDetails.get(fact.originalRef);
      if (detail === null || detail === undefined) return undefined;
    } else {
      detail = { fact, access: 'full' };
    }
    if (detail.fact.viewerId !== snapshot.residentId) return undefined;
    if (detail.access === 'learned-only')
      return {
        access: 'learned-only',
        ...(detail.reason === undefined ? {} : { reason: detail.reason }),
      };
    const text = detail.fact.originalText;
    if (text === undefined || text.trim() === '')
      return { access: 'summary-only', reason: 'no-original-text' };
    return { access: 'full', originalText: text };
  };
  const necessary =
    acceptedShadow === undefined
      ? undefined
      : parseNecessaryFacts(acceptedShadow.necessary, input.actorId, acceptedShadow.revision);
  return {
    experienceGraph: true,
    memoryGraph: graph,
    wakeSnapshot: snapshot,
    recallDetailLookup,
    ...(necessary === undefined ? {} : { necessary }),
  };
}
