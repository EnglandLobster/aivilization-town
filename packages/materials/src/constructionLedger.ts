/**
 * The construction ledger (W2a base debt `built-stock-process-not-committed`, RFC W3 §4 D10).
 *
 * Construction is a process: its materials, budgeted labour, equipment and duration are booked line
 * by line, and on completion every unit of material that went in is accounted for as built stock or
 * waste. This module only books and checks; the building law (materials per square metre, floor and
 * area limits) is the `built-stock-v1` spec the caller passes in, and the waste share is the
 * definition's clause. Pure: no clock, randomness or I/O.
 */
import {
  CONSTRUCTION_LEDGER_VERSION,
  assertConstructionLedger,
  type ConstructionLedger,
  type ConstructionLedgerLine,
} from './composite';

export type ConstructionPlanInput = {
  readonly processId: string;
  readonly parcelId: string;
  readonly buildingId: string;
  /** Goods consumed per square metre (the structural spec's `materialCosts`). */
  readonly materialCostsPerSqm: Readonly<Record<string, number>>;
  /** Actual total materials committed at start (after requirement matching), when different. */
  readonly materialIn?: Readonly<Record<string, number>>;
  readonly floorAreaSqm: number;
  /** The share of the booked material that ends as waste, in basis points. */
  readonly wasteBps: number;
  readonly laborTier: string;
  readonly laborMs: number;
  readonly durationMs: number;
  readonly equipmentIds?: readonly string[];
};

const stable = (value: number): number => Math.round(value * 1e9) / 1e9;

const sortedEntries = (table: Readonly<Record<string, number>>): [string, number][] =>
  Object.entries(table).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

/** The material a plan needs, by commodity (sorted, rounded to the stable grid). */
export function constructionMaterialNeed(
  materialCostsPerSqm: Readonly<Record<string, number>>,
  floorAreaSqm: number,
): Readonly<Record<string, number>> {
  if (!Number.isFinite(floorAreaSqm) || floorAreaSqm <= 0)
    throw new Error('invalid-construction-plan:floor-area');
  const need: Record<string, number> = {};
  for (const [commodity, perSqm] of sortedEntries(materialCostsPerSqm)) {
    if (!Number.isFinite(perSqm) || perSqm < 0)
      throw new Error(`invalid-construction-plan:material:${commodity}`);
    if (perSqm > 0) need[commodity] = stable(perSqm * floorAreaSqm);
  }
  return need;
}

/**
 * Books one construction process. The booked material splits into built stock and waste by the
 * waste share; the split is exact (`waste = in - built`), so the conservation check is an identity
 * that a malformed ledger can still fail.
 */
export function bookConstructionLedger(input: ConstructionPlanInput): ConstructionLedger {
  if (!Number.isSafeInteger(input.wasteBps) || input.wasteBps < 0 || input.wasteBps > 10_000)
    throw new Error('invalid-construction-plan:waste');
  if (!Number.isSafeInteger(input.laborMs) || input.laborMs <= 0)
    throw new Error('invalid-construction-plan:labor');
  if (!Number.isSafeInteger(input.durationMs) || input.durationMs <= 0)
    throw new Error('invalid-construction-plan:duration');
  const need =
    input.materialIn === undefined
      ? constructionMaterialNeed(input.materialCostsPerSqm, input.floorAreaSqm)
      : Object.fromEntries(
          sortedEntries(input.materialIn)
            .filter(([, quantity]) => quantity > 0)
            .map(([commodity, quantity]) => [commodity, stable(quantity)]),
        );
  for (const [commodity, quantity] of Object.entries(input.materialIn ?? {}))
    if (!Number.isFinite(quantity) || quantity < 0)
      throw new Error(`invalid-construction-plan:material:${commodity}`);
  const lines: ConstructionLedgerLine[] = [];
  const toBuilt: Record<string, number> = {};
  const waste: Record<string, number> = {};
  for (const [commodity, quantity] of sortedEntries(need)) {
    lines.push({ kind: 'material', commodity, quantity });
    const wasted = stable((quantity * input.wasteBps) / 10_000);
    const built = stable(quantity - wasted);
    toBuilt[commodity] = built;
    waste[commodity] = stable(quantity - built);
  }
  lines.push({ kind: 'labor', laborTier: input.laborTier, laborMs: input.laborMs });
  for (const equipmentId of [...(input.equipmentIds ?? [])].sort())
    lines.push({ kind: 'equipment', equipmentId });
  lines.push({ kind: 'duration', durationMs: input.durationMs });
  const ledger: ConstructionLedger = {
    version: CONSTRUCTION_LEDGER_VERSION,
    processId: input.processId,
    parcelId: input.parcelId,
    buildingId: input.buildingId,
    lines,
    materialInByCommodity: need,
    materialToBuiltByCommodity: toBuilt,
    wasteByCommodity: waste,
  };
  assertConstructionLedger(ledger);
  return ledger;
}

/**
 * Per-commodity conservation of a committed ledger: for every commodity `in = built + waste`, and
 * nothing appears on the output side that did not go in. The contract's validator checks the sum;
 * this checks each good, which is what "建材严格守恒" means.
 */
export function constructionLedgerConserves(ledger: ConstructionLedger): boolean {
  const commodities = new Set([
    ...Object.keys(ledger.materialInByCommodity),
    ...Object.keys(ledger.materialToBuiltByCommodity),
    ...Object.keys(ledger.wasteByCommodity),
  ]);
  for (const commodity of commodities) {
    const input = ledger.materialInByCommodity[commodity];
    if (input === undefined) return false;
    const built = ledger.materialToBuiltByCommodity[commodity] ?? 0;
    const waste = ledger.wasteByCommodity[commodity] ?? 0;
    if (built < 0 || waste < 0 || Math.abs(input - (built + waste)) > 1e-9) return false;
  }
  return true;
}
