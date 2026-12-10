/**
 * The W2b hazard family (Track R1).
 *
 * `HazardSettled` is a fact about a physical reading; it owns no persistent projection field, so
 * the applier validates the committed rates and returns the projection unchanged. A malformed
 * settlement (a rate outside its bound or an impossible draw) throws instead of entering a replay.
 * Every other event is left to its own family.
 */
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

const PPM = 1_000_000;

export function applyW2bHazardEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'HazardSettled') return undefined;
  const payload = event.payload;
  const observations = payload.observations;
  if (!Array.isArray(observations)) throw new Error('invalid-hazard-settlement:observations');
  const seen = new Set<string>();
  for (const raw of observations) {
    const observation = raw as Record<string, unknown>;
    const entityId = observation.entityId;
    const kind = observation.kind;
    const ratePpm = observation.ratePpm;
    const drawPpm = observation.drawPpm;
    if (typeof entityId !== 'string' || entityId.length === 0)
      throw new Error('invalid-hazard-settlement:entity');
    if (kind !== 'fire' && kind !== 'work-injury')
      throw new Error(`invalid-hazard-settlement:kind:${String(kind)}`);
    const identity = `${entityId}/${kind}`;
    if (seen.has(identity)) throw new Error(`invalid-hazard-settlement:duplicate:${identity}`);
    seen.add(identity);
    if (
      typeof ratePpm !== 'number' ||
      !Number.isSafeInteger(ratePpm) ||
      ratePpm < 0 ||
      ratePpm > PPM
    )
      throw new Error(`invalid-hazard-settlement:rate:${identity}`);
    if (
      typeof drawPpm !== 'number' ||
      !Number.isSafeInteger(drawPpm) ||
      drawPpm < 0 ||
      drawPpm >= PPM
    )
      throw new Error(`invalid-hazard-settlement:draw:${identity}`);
  }
  return projection;
}

registerWorldEventApplier(applyW2bHazardEvent);
