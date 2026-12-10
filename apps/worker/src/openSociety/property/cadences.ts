/**
 * Block Ⅱ's live cadences (`live-cadences-v1` entries, RFC W3 §4 D3, invariant 13).
 *
 * Four entries, each only enumerating its boundaries and calling the owning decision:
 *
 * - `hazard-day-end` (W2b base debt): at each midnight, settle the building fire hazard of the day
 *   that ended (`settleBuildingHazardWindow`), with draws that depend only on the town seed, the
 *   building and the day;
 * - `mastery-month-end` (W2b base debt): at each thirty-day month start, settle every committed
 *   mastery reading (`handleSettleMasteryMonth`);
 * - `mortgage-installment`: at each midnight, collect every instalment due in the day that ended;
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
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  franchiseSignWithdrawalFacts,
  handleSettleMasteryMonth,
  mortgageInstallmentFacts,
  patentExpiryFacts,
  settleBuildingHazardWindow,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export const DAY_MS = 86_400_000;
export const MONTH_MS = 30 * DAY_MS;

/** The registry ids block Ⅱ implements. */
export const BLOCK_II_CADENCE_IDS = [
  'hazard-day-end',
  'mastery-month-end',
  'mortgage-installment',
  'patent-expiry',
] as const;
export type BlockIICadenceId = (typeof BLOCK_II_CADENCE_IDS)[number];

const enabled = (manifest: OpenSocietyManifest) => {
  const w2b = (manifest.enabledW2bFeatures ?? []) as readonly string[];
  const w3 = (manifest.enabledW3Features ?? []) as readonly string[];
  return {
    hazard: w2b.includes('hazard-physics-v1'),
    mastery: w2b.includes('craft-mastery-v1'),
    mortgage: w3.includes('mortgage-v1'),
    patents: w3.includes('patents-v1'),
    franchise: w3.includes('franchise-v1'),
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
    const settled = settleBuildingHazardWindow({
      projection: world,
      terms: definition.w2b.hazard,
      from: boundary - DAY_MS,
      to: boundary,
      draws: {
        hitPpm: (entityId, kind, day) => drawPpm(manifest.seed, entityId, kind, day, 'hit'),
        severityPpm: (entityId, kind, day) =>
          drawPpm(manifest.seed, entityId, kind, day, 'severity'),
      },
      settlementIdFor: (day) => `hazard-day:${day}`,
    });
    for (const settlement of settled.settlements)
      facts.push({
        type: 'HazardSettled',
        payload: settlement,
        at: settlement.at,
        key: `hazard-day-end:${dayIndex}`,
      });
  }
  if (on.mastery && definition.w2b?.craftMastery !== undefined && boundary % MONTH_MS === 0) {
    const period = `month-${boundary / MONTH_MS}`;
    const handled = handleSettleMasteryMonth({
      command: {
        id: `cadence:mastery-month-end:${period}`,
        simulationId: manifest.simulationId,
        issuedAt: boundary,
        payload: { terms: definition.w2b.craftMastery, period, daysPerMonth: MONTH_MS / DAY_MS },
      },
      projection: world,
      // The cadence renumbers every fact after the committed sequence; this only satisfies the
      // envelope the handler builds.
      nextSequence: 1,
    });
    if (handled.status === 'accepted')
      for (const event of handled.events)
        facts.push({
          type: event.type,
          payload: event.payload,
          at: boundary,
          key: `mastery-month-end:${period}`,
        });
  }
  if (on.mortgage) {
    for (const [index, fact] of mortgageInstallmentFacts(
      world,
      boundary - DAY_MS,
      boundary,
      (mortgageId, installment) => `cadence:mortgage:${mortgageId}:${installment}`,
    ).entries()) {
      const at =
        (fact.payload as { installment?: { dueAt: number }; at?: number }).installment?.dueAt ??
        (fact.payload as { at: number }).at;
      facts.push({
        type: fact.type,
        payload: fact.payload,
        at,
        key: `mortgage-installment:${dayIndex}:${index}`,
      });
    }
  }
  if (on.patents)
    for (const fact of patentExpiryFacts(world, boundary - DAY_MS, boundary))
      facts.push({ ...fact, at: fact.payload.at, key: `patent-expiry:${fact.payload.patentId}` });
  if (on.franchise)
    for (const fact of franchiseSignWithdrawalFacts(world, boundary - DAY_MS, boundary))
      facts.push({
        ...fact,
        at: fact.payload.at,
        key: `franchise-sign-expiry:${fact.payload.signId}`,
      });
  return facts;
}

export type BlockIICadenceResult = {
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
    !(on.hazard || on.mastery || on.mortgage || on.patents || on.franchise)
  )
    return { events: [], world: input.state.world };
  let world = input.state.world;
  const events: WorldEvent[] = [];
  const first = Math.floor(input.from / DAY_MS) * DAY_MS + DAY_MS;
  for (let boundary = first; boundary <= input.now; boundary += DAY_MS) {
    if (boundary <= input.from) continue;
    for (const fact of boundaryFacts(world, definition, input.manifest, boundary)) {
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
    }
  }
  return { events, world };
}
