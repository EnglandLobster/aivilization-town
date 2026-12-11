/**
 * W4 block Ⅱ's barrel in `world` (W4 Wave 0, RFC W4 §6 S17).
 *
 * `index.ts` exports this file once; block Ⅱ adds its world exports (handlers, sidecar, port
 * bindings) here and nowhere else, so the shared index never changes during W4.
 */
export {
  applyW4MetroEvent,
  applyMetroTransaction,
  branchNetworkOf,
  districtOfficeServiceKey,
  EMPTY_W4_SERVICES,
  fiscalLedgerOf,
  moveHolderStock,
  readW4MetroState,
  servicesStateOf,
  w4MetroHeldMoney,
  writeW4MetroState,
  type W4DistrictActRecord,
  type W4EnrollmentState,
  type W4FiscalState,
  type W4MetroState,
  type W4OfficeState,
  type W4ServiceEpisodeState,
  type W4ServicesState,
} from './w4MetroApplier';
export { createW4MetroPortBindings } from './w4MetroPortBindings';
export * from './handlers/fiscal';
export * from './handlers/publicServiceTiers';
export * from './handlers/branches';
export * from './handlers/districtAdministration';
