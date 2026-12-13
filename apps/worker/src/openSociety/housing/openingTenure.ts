/**
 * `opening-tenure-v1` in a founded town: the opening's home titles registered in the world's
 * property registry (`property-transfer-v1`) as the town opens, so a home can be sold and mortgaged
 * from the first instant. A registration is a world fact applied at founding, like every other
 * founding slice; a town whose definition has no tenure keeps its world byte for byte.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  PROPERTY_TRANSFER_VERSION,
  propertyIdFor,
  type PropertyRecord,
} from '@aivilization/premises';
import { applyWorldEvent, type TownDefinition, type WorldProjection } from '@aivilization/world';

export function foundOpeningTitles(
  world: WorldProjection,
  definition: TownDefinition,
): WorldProjection {
  const titles = definition.gen2?.tenure?.titles ?? [];
  let next = world;
  titles.forEach((title, index) => {
    const record: PropertyRecord = {
      version: PROPERTY_TRANSFER_VERSION,
      propertyId: propertyIdFor(title.parcelId, 'building-title'),
      parcelId: title.parcelId,
      rightKind: 'building-title',
      holderId: title.holderId,
      liens: [],
      registeredAt: world.clock.now,
    };
    next = applyWorldEvent(
      next,
      createEventEnvelope({
        id: `seed-opening-title:${title.parcelId}`,
        simulationId: 'manifest-seed',
        type: 'PropertyRegistered',
        sequence: index + 1,
        occurredAt: world.clock.now,
        payload: { record },
      }),
    );
  });
  return next;
}
