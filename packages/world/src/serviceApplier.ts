/** Records the rights to use a place. A malformed journal throws rather than being repaired. */
import { assertServiceUseRightGrant, conflictingUseRight } from '@aivilization/services';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { serviceStateOf, writeServiceProjection } from './serviceProjection';

export function applyServiceEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  const { useRights } = serviceStateOf(projection);
  switch (event.type) {
    case 'ServiceUseRightGranted': {
      const { grant } = event.payload;
      assertServiceUseRightGrant(grant);
      if (useRights[grant.grantId] !== undefined)
        throw new Error(`service-use-right-duplicate:${grant.grantId}`);
      const conflict = conflictingUseRight(Object.values(useRights), grant);
      if (conflict !== undefined)
        throw new Error(`service-use-right-conflict:${grant.asset.id}:${conflict.grantId}`);
      return writeServiceProjection(projection, {
        useRights: { ...useRights, [grant.grantId]: grant },
      });
    }
    case 'ServiceUseRightPassed': {
      const { grantId, toId } = event.payload;
      const grant = useRights[grantId];
      if (grant?.status !== 'active') throw new Error(`service-use-right-unknown:${grantId}`);
      return writeServiceProjection(projection, {
        useRights: { ...useRights, [grantId]: { ...grant, customerId: toId } },
      });
    }
    case 'ServiceUseRightExpired': {
      const { grantId } = event.payload;
      const grant = useRights[grantId];
      if (grant === undefined) throw new Error(`service-use-right-unknown:${grantId}`);
      if (grant.status !== 'active') return projection;
      return writeServiceProjection(projection, {
        useRights: { ...useRights, [grantId]: { ...grant, status: 'expired' } },
      });
    }
    default:
      return undefined;
  }
}

registerWorldEventApplier(applyServiceEvent);
