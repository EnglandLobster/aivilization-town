/**
 * `loss-facts-v1` fact builder and conservation check (Track R1, RFC W2b §4 D6).
 *
 * A loss is one conserved fact. Built stock loses area and condition; on-site inventory is
 * destroyed and split into the definition's ash and scrap commodities so the waste ledger receives
 * exactly what left the shelves; a body loses health through `society`'s injury table. The builder
 * refuses a draft that cannot be valued, and the check refuses a fact whose ash and scrap do not
 * equal what was destroyed.
 *
 * The severity-to-damage table is a versioned policy constant (definition-overridable through the
 * optional `severitySharePpm`), so a law never carries a magic percentage. No clock, randomness or
 * I/O: every input is committed state.
 */
import {
  assertLossFact,
  assertLossFactsTerms,
  type LossFact,
  type LossFactsTerms,
} from './lossFacts';

/** The finite bands a loss may carry; mirrors the frozen `LossInjuryEntry` union. */
export const LOSS_SEVERITY_BANDS = ['minor', 'moderate', 'severe', 'catastrophic'] as const;
export type LossSeverityBand = (typeof LOSS_SEVERITY_BANDS)[number];

/** How much of a subject's replacement value each band destroys, in parts per million. */
export const LOSS_SEVERITY_SHARE_PPM: Readonly<Record<LossSeverityBand, number>> = {
  minor: 50_000,
  moderate: 200_000,
  severe: 500_000,
  catastrophic: 1_000_000,
};

/** The default share of destroyed inventory that becomes ash; the rest becomes scrap. */
export const DEFAULT_ASH_SHARE_PPM = 400_000;
const PPM = 1_000_000;

/** One on-site stock the loss destroys; the quantity is what actually sat there. */
export type LossInventorySource = {
  readonly locationId: string;
  readonly commodity: string;
  /** Units destroyed; must be positive and must not exceed the committed stock. */
  readonly quantity: number;
};

export type LossPremisesSource = {
  readonly buildingId: string;
  readonly parcelId: string;
  readonly areaLostM2: number;
  readonly conditionLost: number;
  /** The port replacement value of the lost building area, in currency. */
  readonly replacementValue: number;
};

export type LossInjurySource = {
  readonly residentId: string;
  readonly severity: LossSeverityBand;
  /** `[0, 1]`; computed by `@aivilization/society`'s injury table. */
  readonly healthLost: number;
  /** Optional insured medical/lost-wage valuation of the injury, in currency. */
  readonly replacementValue?: number;
};

export type LossDraft = {
  readonly lossId: string;
  readonly cause: LossFact['cause'];
  readonly subjectId: string;
  readonly at: number;
  readonly premises?: LossPremisesSource;
  readonly inventory?: readonly LossInventorySource[];
  readonly injuries?: readonly LossInjurySource[];
};

export type LossConservation = {
  /** What the committed fact says left the place, by source commodity. */
  readonly destroyedByCommodity: Readonly<Record<string, number>>;
  /** What the waste ledger receives, by ash/scrap commodity. */
  readonly wasteByCommodity: Readonly<Record<string, number>>;
  readonly destroyedTotal: number;
  readonly wasteTotal: number;
  readonly conserved: boolean;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

function assertAmount(value: unknown, detail: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new Error(`invalid-loss-draft:${detail}`);
}

/** The severity's share of replacement value, in ppm, from the terms or the policy constant. */
export function lossSeveritySharePpm(terms: LossFactsTerms, band: LossSeverityBand): number {
  const share = terms.severitySharePpm?.[band] ?? LOSS_SEVERITY_SHARE_PPM[band];
  if (!Number.isSafeInteger(share) || share < 0 || share > PPM)
    throw new Error(`invalid-loss-severity-share:${band}`);
  return share;
}

/** The damage value of one band applied to one replacement value, rounded to whole currency. */
export function lossDamageValue(
  terms: LossFactsTerms,
  band: LossSeverityBand,
  replacementValue: number,
): number {
  assertAmount(replacementValue, 'replacement-value');
  return Math.round((replacementValue * lossSeveritySharePpm(terms, band)) / PPM);
}

/** Splits one destroyed quantity into the ash and scrap entries the frozen fact shape allows. */
function splitInventory(
  terms: LossFactsTerms,
  source: LossInventorySource,
): { readonly ash: number; readonly scrap: number } {
  if (!isName(source.locationId) || !isName(source.commodity))
    throw new Error('invalid-loss-draft:inventory-identity');
  assertAmount(source.quantity, 'inventory-quantity');
  if (source.quantity <= 0) throw new Error('invalid-loss-draft:inventory-positive');
  const ashShare = terms.ashSharePpm ?? DEFAULT_ASH_SHARE_PPM;
  if (!Number.isSafeInteger(ashShare) || ashShare < 0 || ashShare > PPM)
    throw new Error('invalid-loss-draft:ash-share');
  const ash = Math.round((source.quantity * ashShare) / PPM);
  return { ash, scrap: source.quantity - ash };
}

/**
 * Builds one conserved loss fact. The replacement value is the sum of the lost built value and
 * every destroyed commodity at the port replacement price. Throws `invalid-loss-draft:<detail>`.
 */
export function buildLossFact(terms: LossFactsTerms, draft: LossDraft): LossFact {
  assertLossFactsTerms(terms);
  if (!isName(draft.subjectId)) throw new Error('invalid-loss-draft:subject');
  if (!Number.isSafeInteger(draft.at) || draft.at < 0) throw new Error('invalid-loss-draft:at');
  const premises = draft.premises;
  if (premises !== undefined) {
    if (!isName(premises.buildingId) || !isName(premises.parcelId))
      throw new Error('invalid-loss-draft:building');
    assertAmount(premises.areaLostM2, 'area');
    assertAmount(premises.conditionLost, 'condition');
    if (premises.conditionLost > 1) throw new Error('invalid-loss-draft:condition-above-one');
    assertAmount(premises.replacementValue, 'building-value');
  }
  let replacementValue = premises?.replacementValue ?? 0;
  const inventory: LossFact['inventory'][number][] = [];
  for (const source of draft.inventory ?? []) {
    const price = terms.replacementPriceByCommodity[source.commodity];
    if (price === undefined) throw new Error(`invalid-loss-draft:no-price:${source.commodity}`);
    replacementValue += source.quantity * price;
    const split = splitInventory(terms, source);
    if (split.ash > 0)
      inventory.push({
        locationId: source.locationId,
        commodity: source.commodity,
        quantity: split.ash,
        wasteCommodity: terms.ashCommodity,
      });
    if (split.scrap > 0)
      inventory.push({
        locationId: source.locationId,
        commodity: source.commodity,
        quantity: split.scrap,
        wasteCommodity: terms.scrapCommodity,
      });
  }
  const injuries = (draft.injuries ?? []).map((injury) => {
    if (!isName(injury.residentId)) throw new Error('invalid-loss-draft:resident');
    if (!LOSS_SEVERITY_BANDS.includes(injury.severity))
      throw new Error(`invalid-loss-draft:severity:${injury.severity}`);
    assertAmount(injury.healthLost, 'health');
    if (injury.healthLost > 1) throw new Error('invalid-loss-draft:health-above-one');
    if (injury.replacementValue !== undefined) {
      assertAmount(injury.replacementValue, 'injury-value');
      replacementValue += injury.replacementValue;
    }
    return {
      residentId: injury.residentId,
      severity: injury.severity,
      healthLost: injury.healthLost,
    };
  });
  const fact: LossFact = {
    version: 'loss-facts-v1',
    lossId: draft.lossId,
    cause: draft.cause,
    subjectId: draft.subjectId,
    at: draft.at,
    replacementValue,
    premises:
      premises === undefined
        ? []
        : [
            {
              buildingId: premises.buildingId,
              parcelId: premises.parcelId,
              areaLostM2: premises.areaLostM2,
              conditionLost: premises.conditionLost,
            },
          ],
    inventory,
    injuries,
  };
  assertLossFact(fact);
  assertLossConserved(fact);
  return fact;
}

/** Groups the fact's entries by source and waste commodity; the conservation identity is exact. */
export function lossConservation(fact: LossFact): LossConservation {
  const destroyedByCommodity: Record<string, number> = {};
  const wasteByCommodity: Record<string, number> = {};
  for (const entry of fact.inventory) {
    destroyedByCommodity[entry.commodity] =
      (destroyedByCommodity[entry.commodity] ?? 0) + entry.quantity;
    wasteByCommodity[entry.wasteCommodity] =
      (wasteByCommodity[entry.wasteCommodity] ?? 0) + entry.quantity;
  }
  const destroyedTotal = Object.values(destroyedByCommodity).reduce((sum, value) => sum + value, 0);
  const wasteTotal = Object.values(wasteByCommodity).reduce((sum, value) => sum + value, 0);
  return {
    destroyedByCommodity,
    wasteByCommodity,
    destroyedTotal,
    wasteTotal,
    conserved: Math.abs(destroyedTotal - wasteTotal) < 1e-9,
  };
}

/** Throws `invalid-loss-conservation:<detail>`; used by the builder and the world applier. */
export function assertLossConserved(fact: LossFact): void {
  const conservation = lossConservation(fact);
  if (!conservation.conserved)
    throw new Error(
      `invalid-loss-conservation:destroyed=${conservation.destroyedTotal}:waste=${conservation.wasteTotal}`,
    );
}
