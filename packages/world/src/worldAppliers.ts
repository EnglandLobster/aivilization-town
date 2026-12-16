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
import './cApplier';
import './uApplier';
import './vApplier';
// W2b.2 seam: ten empty family modules. A Wave 2 track fills only its own module; no legacy
// replay changes because every one of these returns `undefined` until then.
import './w2bStatisticsApplier';
import './w2bHazardApplier';
import './w2bLossApplier';
import './w2bInsuranceApplier';
import './w2bInformationApplier';
import './w2bResearchApplier';
import './w2bRegistryApplier';
import './w2bMasteryApplier';
import './w2bTransferApplier';
import './w2bCommonsApplier';
// Commercial freedom (custom venues, bundles and prepaid cards); returns undefined for any other fact.
import './w2bCommerceApplier';
// W3.2 seam: three empty block modules. A W3 block fills only its own module; no legacy replay
// changes because every one of these returns `undefined` until then, and `projection.ts` never moves.
import './w3InstitutionApplier';
import './w3PropertyApplier';
import './w3CityApplier';
// W4 Wave 0 seam: two empty block modules (block Ⅰ banking, block Ⅱ metro; block Ⅲ registers none).
// Each block fills only its own module and returns `undefined` for every type outside its family.
import './w4BankingApplier';
import './w4MetroApplier';
// W4.F: the per-transaction tax observer folds other families' tax facts into the fiscal ledger.
import './w4TaxObservation';
// W5 Wave 0 seam: two empty block modules (block Ⅰ trade, block Ⅱ migration; block Ⅲ registers
// none). Each returns `undefined` for every type outside its own family (Z2).
import './interTownTradeApplier';
import './interTownMigrationApplier';
// gen2 (agreements-v1, clinic-care, standing-crops-v1, outwork-v1, gatherings):
import './leisureApplier';
import './agreementSettlement';
import './clinicCareApplier';
import './gen2DomainApplier';
// Industry S2: transformation trials and product definitions.
import './industryApplier';
// Industry S5: unified service orders, use rights, shipments and class occupancy.
import './serviceApplier';
// Industry S4: demand calls and offers.
import './demandCallApplier';
// Industry S3: factory batches on adopted production lines.
import './industryFactoryApplier';

export {
  applyRegisteredWorldEvent,
  registerWorldEventApplier,
  registeredWorldEventAppliers,
  type WorldEventApplier,
} from './applierRegistry';
