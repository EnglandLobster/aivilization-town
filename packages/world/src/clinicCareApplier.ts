/**
 * Registers the `town-clinic-v1` fee applier (`clinicCare.ts`). Kept apart from the decision so the
 * physiology handler can import the payload builder without registering an applier out of order:
 * registration order is dispatch order, and W1 stays the first family (`worldAppliers.ts`).
 */
import { registerWorldEventApplier } from './applierRegistry';
import { applyClinicFeeProjection } from './clinicCare';

registerWorldEventApplier(applyClinicFeeProjection);
