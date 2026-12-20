/**
 * Generation-2 world event appliers (`standing-crops-v1`, `outwork`).
 *
 * Registered strictly from `worldAppliers.ts` (after W1..W5) so importing `standingCrops.ts` or
 * `outwork.ts` from domain/terms modules never shifts `applyW1ProjectionEvent` out of slot 0
 * (`waveSeams.test.ts`, `builtStockV1.test.ts`).
 */
import { registerWorldEventApplier } from './applierRegistry';
import { applyHProjectionEvent } from './hApplier';
import { applyStandingCropEvent } from './standingCrops';
import { applyOutworkEvent } from './outwork';
import { applyOnlineTradeEvent } from './onlineTrade';
import { applyStateOwnedProjectionEvent } from './stateOwned';
import { applyPublicInfraUpgradedEvent } from './publicInfra';
import { applyPublicOfficeAppointedProjection } from './publicAppointments';
import { applyMarketDayEvent } from './marketCalendar';
import { applyEnterprisePolicyEvent } from './handlers/enterprise';
import { applyEnterpriseOrgEvent } from './enterpriseOrg';

registerWorldEventApplier(applyHProjectionEvent);
registerWorldEventApplier(applyStandingCropEvent);
registerWorldEventApplier(applyOutworkEvent);
registerWorldEventApplier(applyOnlineTradeEvent);
registerWorldEventApplier(applyStateOwnedProjectionEvent);
registerWorldEventApplier(applyPublicInfraUpgradedEvent);
registerWorldEventApplier(applyPublicOfficeAppointedProjection);
registerWorldEventApplier(applyMarketDayEvent);
registerWorldEventApplier(applyEnterprisePolicyEvent);
registerWorldEventApplier(applyEnterpriseOrgEvent);
