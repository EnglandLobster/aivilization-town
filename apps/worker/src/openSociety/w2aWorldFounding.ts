/**
 * The W2a world slices a town opens with (integration wiring, batch 4).
 *
 * A mechanism whose facts are applied to the world projection needs its slice before the first
 * fact: the presence occupancy ledger (`presence-service-v2`) and the waste ledger
 * (`waste-stock-v1`). Opening a slice is composition, exactly as a town's policies are: it is part
 * of the founded `initialWorld`, so live state and replay start from the same bytes. A definition
 * without `w2` opens nothing, so v0 and every historical manifest stay byte-identical.
 *
 * The waste ledger opens with the piles the definition's opening already holds; each is recorded
 * as consumption that accumulated before the opening instant, so the ledger's conservation
 * identity (`remaining = generated − collected − processed`) holds from the first fact.
 *
 * Built stock and the utility network stay closed: their ledgers need a law (building specs with
 * their process ledger; tariffs, depreciation and billing period) the definition does not carry
 * yet, and inventing one here would be content written in code.
 */
import { emptyPresenceLedger } from '@aivilization/commerce';
import { applyWasteFact } from '@aivilization/premises';
import {
  enableEnvironmentFields,
  enableWasteStock,
  wasteStockLedgerOf,
  withWasteStockLedger,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { W2aFeatureKey } from './featureRegistry';

export function foundW2aWorldSlices(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W2aFeatureKey[],
): WorldProjection {
  const w2 = definition.w2;
  if (w2 === undefined) return world;
  let next = world;
  if (enabled.includes('presence-service-v2') && w2.presenceService !== undefined)
    next = { ...next, w2aPresence: emptyPresenceLedger() } as WorldProjection;
  if (enabled.includes('waste-stock-v1') && w2.wasteStock !== undefined && next.premises) {
    next = enableWasteStock(next);
    let ledger = wasteStockLedgerOf(next)!;
    for (const stock of w2.wasteStock.stocks)
      ledger = applyWasteFact(ledger, {
        type: 'WasteGenerated',
        locationId: stock.locationId,
        at: stock.since,
        commodity: stock.commodity,
        quantity: stock.quantity,
        source: 'consumption',
      });
    next = withWasteStockLedger(next, ledger);
  }
  if (
    definition.gen2 !== undefined &&
    enabled.includes('environment-field-v1') &&
    w2.environmentField !== undefined &&
    next.premises !== undefined &&
    next.premises.environmentFields === undefined
  ) {
    // Open place-level environment fields with bounded decay/ceiling laws paired with the
    // definition's dose-responses so committed waste piles and production byproducts affect health.
    next = enableEnvironmentFields(next, {
      ...w2.environmentField,
      readings: w2.environmentField.doseResponses.map((response) => ({
        locationId: 'town',
        kind: response.fieldKind,
        reading: 0,
        ceiling: 100,
        decayPerDay: response.fieldKind === 'pollution' ? 0.25 : 0.3,
        at: next.clock.now,
      })),
    });
  }
  return next;
}
