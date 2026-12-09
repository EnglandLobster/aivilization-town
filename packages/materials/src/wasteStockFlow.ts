/**
 * `waste-stock-v1` pure stock arithmetic (Track U, RFC §4 D12).
 *
 * Waste is a bad-thing stock, not a deleted quantity: within one period
 * `opening + generated === closing + collected + processed` exactly. A place's closing stock is
 * also the raw magnitude of its waste-pile field source, so nobody can make the pile disappear by
 * not collecting it.
 *
 * Pure arithmetic only: no clock, no I/O, no ledger. The world applier keeps the ledger and calls
 * these functions so the same identity is checked on every path.
 */
export const WASTE_FLOW_VERSION = 'waste-stock-flow-v1' as const;

export type WastePeriodFlowInput = {
  readonly locationId: string;
  readonly commodity: string;
  readonly opening: number;
  readonly generated: number;
  readonly collected: number;
  readonly processed: number;
};

export type WastePeriodFlow = WastePeriodFlowInput & {
  readonly version: typeof WASTE_FLOW_VERSION;
  readonly closing: number;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isQuantity = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-waste-flow:<detail>`. */
export function settleWastePeriod(input: WastePeriodFlowInput): WastePeriodFlow {
  if (!isName(input.locationId) || !isName(input.commodity))
    throw new Error('invalid-waste-flow:id');
  for (const key of ['opening', 'generated', 'collected', 'processed'] as const)
    if (!isQuantity(input[key])) throw new Error(`invalid-waste-flow:${key}`);
  const closing = input.opening + input.generated - input.collected - input.processed;
  if (closing < -1e-9) throw new Error('invalid-waste-flow:collected-above-stock');
  return {
    version: WASTE_FLOW_VERSION,
    locationId: input.locationId,
    commodity: input.commodity,
    opening: input.opening,
    generated: input.generated,
    collected: input.collected,
    processed: input.processed,
    closing: Math.max(0, closing),
  };
}

/** The exact conservation identity a committed period must satisfy. */
export function assertWasteConservation(flow: WastePeriodFlow): void {
  const left = flow.opening + flow.generated;
  const right = flow.closing + flow.collected + flow.processed;
  if (Math.abs(left - right) > 1e-9)
    throw new Error(`invalid-waste-flow:not-conserved:${left}:${right}`);
  if (flow.closing < 0) throw new Error('invalid-waste-flow:negative-closing');
}

/** A place's uncollected waste quantity: the magnitude of its waste-pile field source. */
export function wastePileMagnitude(
  stocks: readonly { readonly locationId: string; readonly quantity: number }[],
  locationId: string,
): number {
  if (!isName(locationId)) throw new Error('invalid-waste-flow:location');
  return stocks
    .filter((stock) => stock.locationId === locationId && isQuantity(stock.quantity))
    .reduce((sum, stock) => sum + stock.quantity, 0);
}
