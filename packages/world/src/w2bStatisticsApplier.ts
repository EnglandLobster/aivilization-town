/**
 * The W2b statistics family (Track S1, RFC W2b §4 D3).
 *
 * A publication is a read-side fact about a method, not a ledger entry, so this family owns no
 * projection field. It does own the invariant: the applier refuses a publication whose five-sector
 * two-book identity does not hold, so a doctored release can never enter a replay.
 */
import { assertStatisticsIdentity } from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export function applyW2bStatisticsEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'StatisticsPublished') return undefined;
  const payload = event.payload;
  const publication = payload.publication;
  if (publication === null || typeof publication !== 'object')
    throw new Error('invalid-statistics-published:shape');
  assertStatisticsIdentity(publication);
  return projection;
}

registerWorldEventApplier(applyW2bStatisticsEvent);
