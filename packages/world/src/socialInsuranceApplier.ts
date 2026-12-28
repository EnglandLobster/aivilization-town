import { registerWorldEventApplier } from './applierRegistry';
import {
  applySocialInsuranceBenefitProjection,
  applySocialInsuranceFirmProjection,
} from './socialInsurance';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';

function applySocialInsuranceEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'SocialInsuranceBenefitPaid')
    return applySocialInsuranceBenefitProjection(projection, event);
  if (event.type === 'SocialInsuranceFirmPaid')
    return applySocialInsuranceFirmProjection(projection, event);
  return undefined;
}

registerWorldEventApplier(applySocialInsuranceEvent);
