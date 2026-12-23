/**
 * Block Ⅱ's live cadences (`live-cadences-v1` entries, RFC W3 §4 D3, invariant 13).
 *
 * Five entries, each only enumerating its boundaries and calling the owning decision:
 *
 * - `construction-done`: a building is finished the instant its work is done, by the town itself;
 * - `hazard-day-end` (W2b base debt): at each midnight, settle the building fire hazard of the day
 *   that ended (`settleBuildingHazardWindow`), with draws that depend only on the town seed, the
 *   building and the day;
 * - `mastery-month-end` (W2b base debt): at each thirty-day month start, settle every committed
 *   mastery reading (`handleSettleMasteryMonth`);
 * - `patent-expiry`: at each midnight, move every patent that expired in the day that ended to the
 *   public domain and take down every franchise sign whose agreement ended (the two licences that
 *   lapse by time).
 *
 * Boundaries are processed in time order and every boundary's facts are applied before the next
 * boundary is computed, so one long advance and any partition of it into segments commit the same
 * facts with the same ids, instants and payloads. A fact's envelope carries its boundary instant
 * and an id derived from the cadence and the boundary, never from the request.
 */
import { createHash } from 'node:crypto';
import { asAgentId, createEventEnvelope, refusalLine } from '@aivilization/sim-core';
import { DEFAULT_INJURY_TERMS, INJURY_HEALTH_MAX, injuryConsequence } from '@aivilization/society';
import {
  applyWorldEvent,
  commerceFreedomStateOf,
  constructionFinishEvents,
  constructionSites,
  fireLossFact,
  handleNaturalStockSettleCommand,
  outworkCadenceFacts,
  prepaidCardExpiryFacts,
  readOutworkByAgent,
  readStandingCrops,
  readW2bProjection,
  settleBuildingHazardWindow,
  settleWorkInjuryWindow,
  standingCropCadenceFacts,
  stopUnavailableResidentLabor,
  workInjuryLossFact,
  type LossRecordedPayload,
  type TownDefinition,
  type WorkSession,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { workLeftMs } from '@aivilization/premises';
import { publishedParcel } from './land';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;

const enabled = (manifest: OpenSocietyManifest) => {
  const w2b = manifest.townDefinition?.w2b;
  return {
    hazard: w2b?.hazard !== undefined,
    mastery: false,
    bundles: w2b?.commerce?.bundles !== undefined,
    regeneratingStock: w2b?.regeneratingStock !== undefined && w2b?.naturalStock !== undefined,
    patents: false,
    franchise: false,
  };
};

/** A draw in `[0, 1_000_000)` that depends only on the seed, the entity, the kind and the day. */
function drawPpm(
  seed: string,
  entityId: string,
  kind: string,
  dayIndex: number,
  salt: string,
): number {
  const digest = createHash('sha256')
    .update(`${seed}|${entityId}|${kind}|${dayIndex}|${salt}`)
    .digest();
  return digest.readUInt32BE(0) % 1_000_000;
}

type Fact = {
  readonly type: string;
  readonly payload: unknown;
  readonly at: number;
  readonly key: string;
};

/** The facts of one boundary, computed on the projection as it stands at that boundary. */
function boundaryFacts(
  world: WorldProjection,
  definition: TownDefinition,
  manifest: OpenSocietyManifest,
  boundary: number,
): Fact[] {
  const on = enabled(manifest);
  const facts: Fact[] = [];
  const dayIndex = boundary / DAY_MS - 1;
  if (on.hazard && definition.w2b?.hazard !== undefined) {
    const draws = {
      hitPpm: (entityId: string, kind: 'fire' | 'work-injury', day: number) =>
        drawPpm(manifest.seed, entityId, kind, day, 'hit'),
      severityPpm: (entityId: string, kind: 'fire' | 'work-injury', day: number) =>
        drawPpm(manifest.seed, entityId, kind, day, 'severity'),
    };
    const settled = settleBuildingHazardWindow({
      projection: world,
      terms: definition.w2b.hazard,
      from: boundary - DAY_MS,
      to: boundary,
      draws,
      settlementIdFor: (day) => `hazard-day:${day}`,
    });
    for (const settlement of settled.settlements)
      facts.push({
        type: 'HazardSettled',
        payload: settlement,
        at: settlement.at,
        key: `hazard-day-end:${dayIndex}`,
      });
    const lossTerms = definition.w2b.loss;
    if (lossTerms !== undefined && definition.gen2 !== undefined) {
      for (const hit of settled.hits) {
        const building = world.premises?.builtStock?.buildings[hit.entityId];
        if (building === undefined) continue;
        const area = building.floors.reduce((sum, floor) => sum + floor.areaM2, 0);
        const loss = fireLossFact({
          lossId: `loss:fire:${dayIndex}:${hit.entityId}`,
          terms: lossTerms,
          building,
          severityBand: hit.severityBand,
          replacementValue: Math.max(100_000, Math.round(area * 2_000)),
          at: hit.at,
        });
        facts.push({
          type: 'LossRecorded',
          payload: { loss },
          at: hit.at,
          key: `hazard-fire-loss:${dayIndex}:${hit.entityId}`,
        });
      }
      // Work-injury hazard settlement for every private and public shift overlapping the ended day.
      const dayFrom = boundary - DAY_MS;
      const sessions: WorkSession[] = [];
      const overtimeBySession: Record<string, number> = {};
      for (const session of Object.values(world.residentLabor?.process.sessions ?? {})) {
        const end = session.settledAt > session.startedAt ? session.settledAt : session.until;
        if (end < dayFrom || session.startedAt >= boundary) continue;
        if (world.agents[session.actorId] === undefined) continue;
        sessions.push({
          sessionId: session.id,
          residentId: session.actorId,
          employerId: session.enterpriseId,
          skillTier: 'general',
        });
        overtimeBySession[session.id] = Math.min(
          1,
          Math.max(0, (session.elapsedMs - 8 * 3_600_000) / (4 * 3_600_000)),
        );
      }
      for (const session of Object.values(world.publicLabor?.process.sessions ?? {})) {
        const end = session.settledAt > session.startedAt ? session.settledAt : session.until;
        if (end < dayFrom || session.startedAt >= boundary) continue;
        if (world.agents[session.actorId] === undefined) continue;
        sessions.push({
          sessionId: session.id,
          residentId: session.actorId,
          employerId: 'public-treasury',
          skillTier: 'general',
        });
        overtimeBySession[session.id] = Math.min(
          1,
          Math.max(0, (session.elapsedMs - 8 * 3_600_000) / (4 * 3_600_000)),
        );
      }
      if (sessions.length > 0) {
        const injured = settleWorkInjuryWindow({
          terms: definition.w2b.hazard,
          sessions,
          from: dayFrom,
          to: boundary,
          draws,
          fields: { overtimeBySession },
        });
        for (const settlement of injured.settlements)
          facts.push({
            type: 'HazardSettled',
            payload: settlement,
            at: settlement.at,
            key: `work-injury-day-end:${dayIndex}`,
          });
        const bySession = new Map(sessions.map((s) => [s.sessionId, s]));
        for (const hit of injured.hits) {
          const session = bySession.get(hit.entityId);
          if (session === undefined) continue;
          const healthLost = injuryConsequence(hit.severityBand, DEFAULT_INJURY_TERMS).healthLost;
          // Insured medical + lost-wage valuation in cents (100–800 yuan by severity).
          const replacementValue = Math.round(healthLost * 100_000);
          const loss = workInjuryLossFact({
            lossId: `loss:work-injury:${dayIndex}:${hit.entityId}`,
            terms: lossTerms,
            residentId: session.residentId,
            employerId: session.employerId,
            subjectId: session.residentId,
            replacementValue,
            severityBand: hit.severityBand,
            at: hit.at,
          });
          facts.push({
            type: 'LossRecorded',
            payload: { loss },
            at: hit.at,
            key: `hazard-injury-loss:${dayIndex}:${hit.entityId}`,
          });
        }
      }
    }
  }
  if (
    on.regeneratingStock &&
    definition.w2b?.regeneratingStock !== undefined &&
    definition.w2b?.naturalStock !== undefined
  ) {
    const commons = readW2bProjection(world)?.commons;
    if (commons !== undefined) {
      for (const binding of definition.w2b.naturalStock.bindings) {
        const law = definition.w2b.regeneratingStock.laws.find(
          (candidate) => candidate.lawId === binding.lawId,
        );
        const key = `${binding.parcelId}/${binding.commodity}`;
        const entry = commons.stock[key];
        if (law === undefined || entry === undefined) continue;
        const lastAt = commons.settledAt?.[key] ?? 0;
        const days = Math.floor(boundary / DAY_MS) - Math.floor(lastAt / DAY_MS);
        if (days <= 0) continue;
        const handled = handleNaturalStockSettleCommand({
          command: {
            id: `cadence:commons-day-end:${dayIndex}:${binding.parcelId}:${binding.commodity}`,
            simulationId: manifest.simulationId,
            issuedAt: boundary,
            actorId: asAgentId('system'),
            nextSequence: 1,
          },
          ledger: commons.stock,
          law,
          parcelId: binding.parcelId,
          commodity: binding.commodity,
          days,
        });
        if (handled.status === 'accepted') {
          for (const event of handled.events) {
            if (event.type === 'NaturalStockSettled' && event.payload.stock === entry.stock)
              continue;
            facts.push({
              type: event.type,
              payload: event.payload,
              at: boundary,
              key: `commons-day-end:${dayIndex}:${binding.parcelId}:${binding.commodity}`,
            });
          }
        }
      }
    }
  }
  if (readStandingCrops(world) !== undefined)
    for (const fact of standingCropCadenceFacts(world, boundary)) facts.push(fact);
  if (on.bundles || commerceFreedomStateOf(world) !== undefined)
    for (const fact of prepaidCardExpiryFacts(world, boundary - DAY_MS, boundary))
      facts.push({
        ...fact,
        at: fact.payload.at,
        key: `prepaid-card-expiry:${fact.payload.cardId}`,
      });
  return facts;
}

/** Every building whose work is all done, finished now; whoever has no material goes home. */
function finishBuildings(
  world: () => WorldProjection,
  definition: TownDefinition,
  at: number,
  next: () => { readonly simulationId: string; readonly nextSequence: number },
  commit: (events: readonly WorldEvent[]) => void,
): void {
  const law = definition.w2?.builtStock;
  const ledger = definition.w3?.constructionLedger;
  if (law === undefined || ledger === undefined) return;
  for (const { processId, parcelId } of constructionSites(world()).filter(
    (site) => workLeftMs(site) <= 0,
  )) {
    const parcel = publishedParcel(definition, parcelId);
    if (parcel === undefined) throw new Error(`construction-on-unknown-parcel:${parcelId}`);
    const finished = constructionFinishEvents({
      projection: world(),
      law,
      wasteBps: ledger.maximumWasteBps,
      floorAreaCeilingSqm: parcel.floorAreaCeilingSqm,
      processId,
      requestId: `cadence:construction-done:${processId}`,
      ...next(),
      at,
    });
    // Whatever could stand in the way was refused before the work began.
    if (!finished.accepted)
      throw new Error(`construction-cannot-finish:${processId}:${refusalLine(finished.reason)}`);
    commit(finished.events);
  }
  if (constructionSites(world()).length > 0)
    commit(
      stopUnavailableResidentLabor({
        projection: world(),
        requestId: `cadence:site-idle:${at}`,
        ...next(),
      }),
    );
}

type BlockIICadenceResult = {
  readonly events: readonly WorldEvent[];
  readonly world: WorldProjection;
};

/**
 * Every block Ⅱ boundary in `(from, now]`, in time order. Each boundary's facts are applied to a
 * working projection before the next boundary is computed; the returned events are numbered after
 * the committed sequence.
 */
export function advanceBlockIICadences(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly from: number;
  readonly now: number;
}): BlockIICadenceResult {
  const definition = input.manifest.townDefinition;
  const on = enabled(input.manifest);
  if (
    definition === undefined ||
    !(
      on.hazard ||
      on.mastery ||
      on.bundles ||
      on.regeneratingStock ||
      on.patents ||
      on.franchise ||
      constructionSites(input.state.world).length > 0 ||
      readStandingCrops(input.state.world) !== undefined ||
      readOutworkByAgent(input.state.world) !== undefined
    )
  )
    return { events: [], world: input.state.world };
  let world = input.state.world;
  const events: WorldEvent[] = [];
  const commitFact = (fact: Fact) => {
    if (fact.type === 'LossRecorded') {
      const lossPayload = fact.payload as LossRecordedPayload;
      if (lossPayload.loss.injuries.length > 0) {
        const pendingPhysiology: {
          readonly agentId: string;
          readonly previous: {
            readonly energy: number;
            readonly satiety: number;
            readonly health: number;
          };
          readonly next: {
            readonly energy: number;
            readonly satiety: number;
            readonly health: number;
          };
        }[] = [];
        const currentBody = new Map<
          string,
          { readonly energy: number; readonly satiety: number; readonly health: number }
        >();
        for (const injury of lossPayload.loss.injuries) {
          const agent = world.agents[injury.residentId];
          if (agent === undefined) continue;
          const previous = currentBody.get(injury.residentId) ?? agent.physiology;
          const nextHealth = Math.max(0, previous.health - injury.healthLost * INJURY_HEALTH_MAX);
          if (nextHealth === previous.health) continue;
          const next = { ...previous, health: nextHealth };
          currentBody.set(injury.residentId, next);
          pendingPhysiology.push({ agentId: agent.agentId, previous, next });
        }
        const emitsPhysiology = pendingPhysiology.length > 0;
        const lossEvent = createEventEnvelope({
          id: `cadence:${fact.key}:${fact.type}`,
          simulationId: input.manifest.simulationId,
          commandId: `cadence:${fact.key}`,
          type: fact.type,
          occurredAt: fact.at,
          sequence: input.state.worldSequence + 1 + events.length,
          payload: emitsPhysiology ? { ...lossPayload, physiologyEventEmitted: true } : lossPayload,
        }) as unknown as WorldEvent;
        world = applyWorldEvent(world, lossEvent);
        events.push(lossEvent);
        for (const [index, change] of pendingPhysiology.entries()) {
          const physiologyEvent = createEventEnvelope({
            id:
              pendingPhysiology.length === 1
                ? `cadence:${fact.key}:PhysiologyChanged`
                : `cadence:${fact.key}:PhysiologyChanged:${index}`,
            simulationId: input.manifest.simulationId,
            commandId: `cadence:${fact.key}`,
            type: 'PhysiologyChanged',
            occurredAt: fact.at,
            sequence: input.state.worldSequence + 1 + events.length,
            payload: {
              agentId: asAgentId(change.agentId),
              previous: change.previous,
              next: change.next,
              reason: 'work-injury',
            },
          }) as unknown as WorldEvent;
          world = applyWorldEvent(world, physiologyEvent);
          events.push(physiologyEvent);
        }
        return;
      }
    }
    const event = createEventEnvelope({
      id: `cadence:${fact.key}:${fact.type}`,
      simulationId: input.manifest.simulationId,
      commandId: `cadence:${fact.key}`,
      type: fact.type,
      occurredAt: fact.at,
      sequence: input.state.worldSequence + 1 + events.length,
      payload: fact.payload,
    }) as unknown as WorldEvent;
    world = applyWorldEvent(world, event);
    events.push(event);
  };
  const finish = (at: number) =>
    finishBuildings(
      () => world,
      definition,
      at,
      () => ({
        simulationId: input.manifest.simulationId,
        nextSequence: input.state.worldSequence + 1 + events.length,
      }),
      (more) => {
        for (const event of more) {
          world = applyWorldEvent(world, event);
          events.push(event);
        }
      },
    );
  let cursor = input.from;
  const first = Math.floor(input.from / DAY_MS) * DAY_MS + DAY_MS;
  for (let boundary = first; boundary <= input.now; boundary += DAY_MS) {
    if (boundary <= input.from) continue;
    for (const fact of outworkCadenceFacts(world, cursor, boundary)) commitFact(fact);
    cursor = boundary;
    for (const fact of boundaryFacts(world, definition, input.manifest, boundary)) commitFact(fact);
  }
  if (cursor < input.now)
    for (const fact of outworkCadenceFacts(world, cursor, input.now)) commitFact(fact);
  finish(input.now);
  return { events, world };
}
