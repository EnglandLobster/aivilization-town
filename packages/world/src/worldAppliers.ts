/**
 * The world applier barrels (W2a.2 seam).
 *
 * `projection.ts` imports only this module. Each event family registers itself by being imported
 * here, so a later track adds one side-effect import and its registration row, never an edit to the
 * projection core. W1 is the first family (RFC §8).
 */
import './w1Applier';
import './kApplier';
import './gApplier';
import './bApplier';
import './handlers/lifeCourse';
import './hApplier';
import './cApplier';
import './uApplier';
import './vApplier';

export {
  applyRegisteredWorldEvent,
  registerWorldEventApplier,
  registeredWorldEventAppliers,
  type WorldEventApplier,
} from './applierRegistry';
