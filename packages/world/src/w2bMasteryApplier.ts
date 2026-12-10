/**
 * The W2b mastery family (Track T2): monthly readings and tier advances as committed facts.
 *
 * The applier only stores what the handler's pure monthly law settled. A tier advance clamps the
 * reading to the new floor; the tier itself is never lowered here because no command produces a
 * lower one (RFC W2b §4 D12).
 */
import { assertMasteryReading, masteryKey, type MasteryReading } from '@aivilization/society';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { masteryStateOf, type MasteryProjectionState, type W2bProjection } from './w2bProjection';

function withReadings(
  projection: WorldProjection,
  readings: Readonly<Record<string, MasteryReading>>,
): W2bProjection {
  return { ...projection, w2bMastery: { readings, practiceHours: {} } };
}

export function applyW2bMasteryEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'MasterySettled') {
    const readings: Record<string, MasteryReading> = {};
    for (const reading of event.payload.readings) {
      assertMasteryReading(reading);
      readings[masteryKey(reading.residentId, reading.occupation)] = structuredClone(reading);
    }
    return withReadings(projection, readings);
  }
  if (event.type === 'MasteryTierAdvanced') {
    const payload = event.payload;
    const current = masteryStateOf(projection) ?? { readings: {}, practiceHours: {} };
    const key = masteryKey(payload.residentId, payload.occupation);
    const existing = current.readings[key];
    const reading: MasteryReading = {
      version: 'craft-mastery-v1',
      residentId: payload.residentId,
      occupation: payload.occupation,
      tier: payload.toTier,
      mastery: Math.min(1, Math.max(payload.mastery, payload.floor ?? existing?.floor ?? 0)),
      floor: payload.floor ?? existing?.floor ?? 0,
      ...(existing?.projectedNextDeclineAt === undefined
        ? {}
        : { projectedNextDeclineAt: existing.projectedNextDeclineAt }),
    };
    assertMasteryReading(reading);
    return withReadings(projection, { ...current.readings, [key]: reading });
  }
  return undefined;
}

/** The ledger a caller reads before settling a month. */
export function masteryLedgerOf(projection: WorldProjection): MasteryProjectionState {
  return masteryStateOf(projection) ?? { readings: {}, practiceHours: {} };
}

registerWorldEventApplier(applyW2bMasteryEvent);
