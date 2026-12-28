/**
 * The world applier barrels (W2a.2 seam).
 *
 * `projection.ts` imports only this module. Each event family registers itself by being imported
 * here, so a later track adds one side-effect import and its registration row, never an edit to the
 * projection core. W1 is the first family (RFC §8).
 */
import './w1Applier';
import './superiorAdvance';
import './publicBorrowing';
import './firmCredit';
import './bankruptcy';
import './gApplier';
import './bApplier';
import './handlers/lifeCourse';
import './uApplier';
import './vApplier';
// W2b.2 seam: ten empty family modules. A Wave 2 track fills only its own module; no legacy
// replay changes because every one of these returns `undefined` until then.
import './w2bStatisticsApplier';
import './w2bHazardApplier';
import './w2bLossApplier';
import './w2bInformationApplier';
// Commercial freedom (custom venues, bundles and prepaid cards); returns undefined for any other fact.
import './w2bCommerceApplier';
import './w3PropertyApplier';
import './w3CityApplier';
// W5 Wave 0 seam: two empty block modules (block Ⅰ trade, block Ⅱ migration; block Ⅲ registers
// none). Each returns `undefined` for every type outside its own family (Z2).
import './interTownTradeApplier';
import './interTownMigrationApplier';
import './agreementSettlement';
import './clinicCareApplier';
import './socialInsuranceApplier';
import './gen2DomainApplier';
// Industry S2: transformation trials and product definitions.
import './industryApplier';
// Industry S5: unified service orders, use rights, shipments and class occupancy.
import './serviceApplier';
// Industry S3: factory batches on adopted production lines.
import './industryFactoryApplier';
import './settlement';
import './landPrices';
import './freightApplier';

export {
  applyRegisteredWorldEvent,
  registerWorldEventApplier,
  type WorldEventApplier,
} from './applierRegistry';
