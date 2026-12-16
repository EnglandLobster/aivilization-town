import { registerWorldEventApplier } from './applierRegistry';
import { applyLeisureEvent } from './leisure';

registerWorldEventApplier(applyLeisureEvent);
