/**
 * Mass conservation for production processes: for every commodity,
 *
 *   opening + produced + imported = closing + consumed + exported + spoiled
 *
 * A byproduct is a produced flow; spoilage leaves usable stock but is recorded in the byproduct
 * ledger, so it is a named out-flow, never a silent disappearance (`AGENTS.md` §5).
 */
import type { Inventory } from '@aivilization/economy';

export type ProcessConservation = {
  readonly opening: Inventory;
  readonly produced: Inventory;
  readonly imported: Inventory;
  readonly closing: Inventory;
  readonly consumed: Inventory;
  readonly exported: Inventory;
  readonly spoiled: Inventory;
};

const total = (items: Inventory, commodity: string): number => {
  const value = items[commodity] ?? 0;
  return Number.isFinite(value) ? value : Number.NaN;
};

/** Throws `process-conservation-violated:<commodity>` on the first imbalance. */
export function assertProcessConservation(flow: ProcessConservation): void {
  const commodities = new Set([
    ...Object.keys(flow.opening),
    ...Object.keys(flow.produced),
    ...Object.keys(flow.imported),
    ...Object.keys(flow.closing),
    ...Object.keys(flow.consumed),
    ...Object.keys(flow.exported),
    ...Object.keys(flow.spoiled),
  ]);
  for (const commodity of commodities) {
    const left =
      total(flow.opening, commodity) +
      total(flow.produced, commodity) +
      total(flow.imported, commodity);
    const right =
      total(flow.closing, commodity) +
      total(flow.consumed, commodity) +
      total(flow.exported, commodity) +
      total(flow.spoiled, commodity);
    if (!Number.isFinite(left) || !Number.isFinite(right) || Math.abs(left - right) > 1e-8)
      throw new Error(`process-conservation-violated:${commodity}`);
  }
}

// -----------------------------------------------------------------------------
// Compile-bridge aliases for Track D2 (remove once world/worker drop V2 names)
// -----------------------------------------------------------------------------
export type ProcessV2Conservation = ProcessConservation;
export const assertProcessV2Conservation = assertProcessConservation;
