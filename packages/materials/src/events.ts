import { validController, validResourcePrincipal } from '@aivilization/authority';
import { applyMaterialPrincipalEvent } from './principal';
import { applyMaterialExtractionEvent } from './extractionEvents';
import {
  materialSourceRecipe,
  matchesMaterialSourceRecipe,
  MATERIAL_EXTRACTION_POLICY,
} from './extractionModel';
import {
  applyMaterialExpertise,
  applyMaterialGrowthEvent,
  materialProductionMultiplier,
  recordMaterialExperience,
  validProductionExpertise,
  validProductionSkilledWork,
  validProductionMood,
} from './growth';
import { assertMaterialReservationsPolicy } from './reservationModel';
import { applyResidentProductEvent } from './products';
import { applyProcessV2Event } from './process/processV2Applier';
import { isProcessV2Event } from './process/processV2Model';
import {
  emptyMaterialsState,
  validInventory,
  type MaterialsState,
  type MaterialEvent,
} from './model';
/**
 * Canonical equality of two JSON records: object keys in sorted order, arrays in order. A record a
 * commit built and the same record read back from the journal carry the same values in different
 * insertion orders; replay and live execution must judge them equal (RFC W2a D15(b)).
 */
function sameJson(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown) =>
    JSON.stringify(value, (_key, entry: unknown) =>
      entry !== null && typeof entry === 'object' && !Array.isArray(entry)
        ? Object.fromEntries(
            Object.entries(entry as Record<string, unknown>).sort(([x], [y]) =>
              x < y ? -1 : x > y ? 1 : 0,
            ),
          )
        : entry,
    );
  return canonical(a) === canonical(b);
}
export function applyMaterialEvent(
  s: MaterialsState | undefined,
  e: MaterialEvent,
): MaterialsState {
  if (e.type === 'MaterialsEnabled') {
    if (s) throw new Error('materials-already-enabled');
    return emptyMaterialsState(e.policy);
  }
  if (!s) throw new Error('materials-not-enabled');
  if (isProcessV2Event(e)) {
    if (e.type === 'MaterialProcessV2Enabled') {
      if (s.processV2 !== undefined) throw new Error('process-v2-already-enabled');
      return { ...s, processV2: applyProcessV2Event(undefined, e) };
    }
    if (s.processV2 === undefined) throw new Error('process-v2-not-enabled');
    return { ...s, processV2: applyProcessV2Event(s.processV2, e) };
  }
  if (
    e.type === 'MaterialResourcePrincipalsEnabled' ||
    e.type === 'MaterialPrincipalControlChanged'
  )
    return applyMaterialPrincipalEvent(s, e);
  if (e.type === 'MaterialExtractionEnabled' || e.type === 'MaterialSourceChanged')
    return applyMaterialExtractionEvent(s, e);
  if (
    e.type === 'MaterialExpertiseEnabled' ||
    e.type === 'MaterialSkilledWorkEnabled' ||
    e.type === 'MaterialRegrowthEnabled' ||
    e.type === 'MaterialSourcesRegrown'
  )
    return applyMaterialGrowthEvent(s, e);
  if (e.type === 'MaterialProductsEnabled' || e.type === 'MaterialProductDefined')
    return applyResidentProductEvent(s, e);
  if (e.type === 'MaterialReservationsEnabled') {
    if (s.reservations) throw new Error('material-reservations-already-enabled');
    assertMaterialReservationsPolicy(e.policy);
    return { ...s, reservations: { policy: e.policy, records: {} } };
  }
  if (e.type === 'MaterialReservationChanged') {
    if (!s.reservations) throw new Error('material-reservations-not-enabled');
    const r = e.reservation,
      old = s.reservations.records[r.id];
    if (
      (r.principalVersion !== undefined &&
        (r.principalVersion !== 'resource-principals-v2' ||
          !s.resourcePrincipals ||
          !validResourcePrincipal(r.beneficiary))) ||
      (r.principalVersion === undefined &&
        (!(r.beneficiary.kind === 'resident' || r.beneficiary.kind === 'collective') ||
          !validController({ kind: r.beneficiary.kind, id: r.beneficiary.id }))) ||
      r.revision !== (old?.revision ?? 0) + 1 ||
      old?.status === 'settled' ||
      !validInventory(r.held, s.policy.maxKinds, s.policy.maxQuantity, true) ||
      (old &&
        (r.principalVersion !== old.principalVersion ||
          r.stockId !== old.stockId ||
          !sameJson(r.original, old.original) ||
          !sameJson(r.consumer, old.consumer) ||
          !sameJson(r.beneficiary, old.beneficiary)))
    )
      throw new Error('invalid-material-reservation-event');
    return {
      ...s,
      reservations: { ...s.reservations, records: { ...s.reservations.records, [r.id]: r } },
    };
  }
  if (e.type === 'MaterialStockChanged') {
    const old = s.stocks[e.stock.id];
    if (
      e.stock.revision !== (old?.revision ?? 0) + 1 ||
      old?.status === 'closed' ||
      (old && old.locationId !== e.stock.locationId) ||
      (e.stock.control.policyVersion === 'resource-principals-v2' &&
        (!old || !sameJson(old.control, e.stock.control))) ||
      (old?.control.policyVersion === 'resource-principals-v2' &&
        e.stock.control.policyVersion !== 'resource-principals-v2') ||
      !validInventory(e.stock.inventory, s.policy.maxKinds, s.policy.maxQuantity, true)
    )
      throw new Error('invalid-material-stock-event');
    return { ...s, stocks: { ...s.stocks, [e.stock.id]: e.stock } };
  }
  if (e.type === 'MaterialProductionChanged') {
    const p = e.production,
      old = s.productions[p.id];
    if (
      p.revision !== (old?.revision ?? 0) + 1 ||
      old?.status === 'completed' ||
      old?.status === 'cancelled' ||
      (old &&
        (p.progressMs < old.progressMs ||
          p.stockId !== old.stockId ||
          p.sourceId !== old.sourceId ||
          p.sourceExpiresAt !== old.sourceExpiresAt ||
          p.quantity !== old.quantity ||
          !sameJson(p.recipe, old.recipe))) ||
      !Number.isSafeInteger(p.progressMs) ||
      p.progressMs < 0 ||
      p.progressMs > p.recipe.workMs * p.quantity ||
      p.completed !== Math.floor(p.progressMs / p.recipe.workMs) ||
      !validInventory(p.held, s.policy.maxKinds, s.policy.maxQuantity, true) ||
      (p.expertise !== undefined &&
        (!validProductionExpertise(s, p.expertise) ||
          (old !== undefined && !sameJson(old.expertise, p.expertise)))) ||
      (old !== undefined && old.expertise === undefined && p.expertise !== undefined) ||
      !validProductionSkilledWork(s, p) ||
      (old !== undefined && !sameJson(old.skilledWork, p.skilledWork)) ||
      !validProductionMood(p) ||
      (old !== undefined && !sameJson(old.mood, p.mood))
    )
      throw new Error('invalid-material-production-event');
    if (!old && p.sourceId !== undefined) {
      const source = s.extraction?.sources[p.sourceId];
      if (
        !source ||
        !Number.isSafeInteger(p.sourceExpiresAt) ||
        p.sourceExpiresAt !== p.at + MATERIAL_EXTRACTION_POLICY.reservationDurationMs ||
        source.locationId !== s.stocks[p.stockId]?.locationId ||
        !matchesMaterialSourceRecipe(
          p.recipe,
          source,
          (p.expertise || p.skilledWork || p.mood) &&
            applyMaterialExpertise(materialSourceRecipe(source), materialProductionMultiplier(p)),
        )
      )
        throw Error('invalid-extraction-production-source');
    }
    return { ...s, productions: { ...s.productions, [p.id]: p } };
  }
  if (s.receipts[e.receipt.id]) throw new Error('duplicate-material-receipt');
  return recordMaterialExperience(
    { ...s, receipts: { ...s.receipts, [e.receipt.id]: e.receipt } },
    e.receipt.efforts,
  );
}
