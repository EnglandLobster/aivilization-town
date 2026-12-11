/**
 * The monetary aggregates as a projection (W4 Wave 0, RFC W4 §4 BC4).
 *
 * `C = M0 − ΣReserves` (the public town bank included), `M1 = C + ΣD^D`, `M2 = M1 + ΣD^T`, and the
 * multiplier is `M2 / M0`. These are never business variables: they are derived from committed
 * events, once on the statistics side and once on the observation side, with zero error. The
 * inputs are plain integer cents, so `economy` never imports `credit`.
 *
 * Types, version constant and the identity check only; block Ⅰ adds the fold.
 */

export const MONETARY_AGGREGATES_VERSION = 'monetary-aggregates-v1' as const;
export type MonetaryAggregatesVersion = typeof MONETARY_AGGREGATES_VERSION;

/** What the aggregates are read from, in integer cents. */
export type MonetaryAggregateInputs = {
  /** `moneySupply`: every circulating account, each bank's reserve account included. */
  readonly m0Cents: number;
  /** Σ reserve-account balances of every bank, the public town bank included. */
  readonly reservesCents: number;
  readonly demandDepositsCents: number;
  readonly termDepositsCents: number;
};

/** The aggregates of one instant. */
export type MonetaryAggregates = {
  readonly version: typeof MONETARY_AGGREGATES_VERSION;
  readonly m0Cents: number;
  readonly currencyCents: number;
  readonly m1Cents: number;
  readonly m2Cents: number;
  /** `M2 / M0` in basis points (10 000 = a multiplier of one); absent when M0 is zero. */
  readonly multiplierBps?: number;
};

const isCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws `invalid-monetary-aggregates:<detail>` unless the BC4 identities hold to the cent. */
export function assertMonetaryAggregates(
  inputs: MonetaryAggregateInputs,
  aggregates: MonetaryAggregates,
): void {
  for (const value of [
    inputs.m0Cents,
    inputs.reservesCents,
    inputs.demandDepositsCents,
    inputs.termDepositsCents,
    aggregates.m0Cents,
    aggregates.currencyCents,
    aggregates.m1Cents,
    aggregates.m2Cents,
  ])
    if (!isCents(value)) throw new Error('invalid-monetary-aggregates:cents');
  if (aggregates.version !== MONETARY_AGGREGATES_VERSION)
    throw new Error('invalid-monetary-aggregates:version');
  if (aggregates.m0Cents !== inputs.m0Cents) throw new Error('invalid-monetary-aggregates:m0');
  if (aggregates.currencyCents !== inputs.m0Cents - inputs.reservesCents)
    throw new Error('invalid-monetary-aggregates:currency');
  if (aggregates.m1Cents !== aggregates.currencyCents + inputs.demandDepositsCents)
    throw new Error('invalid-monetary-aggregates:m1');
  if (aggregates.m2Cents !== aggregates.m1Cents + inputs.termDepositsCents)
    throw new Error('invalid-monetary-aggregates:m2');
}

/**
 * The BC4 fold (W4 block Ⅰ): `C = M0 − ΣReserves`, `M1 = C + ΣD^D`, `M2 = M1 + ΣD^T`, the
 * multiplier `M2 / M0` in basis points (rounded down). The result always passes
 * `assertMonetaryAggregates` against its own inputs.
 */
export function computeMonetaryAggregates(inputs: MonetaryAggregateInputs): MonetaryAggregates {
  const currencyCents = inputs.m0Cents - inputs.reservesCents;
  const m1Cents = currencyCents + inputs.demandDepositsCents;
  const m2Cents = m1Cents + inputs.termDepositsCents;
  const aggregates: MonetaryAggregates = {
    version: MONETARY_AGGREGATES_VERSION,
    m0Cents: inputs.m0Cents,
    currencyCents,
    m1Cents,
    m2Cents,
    ...(inputs.m0Cents > 0
      ? { multiplierBps: Number((BigInt(m2Cents) * 10_000n) / BigInt(inputs.m0Cents)) }
      : {}),
  };
  assertMonetaryAggregates(inputs, aggregates);
  return aggregates;
}

/** Yuan (the projection's unit) to integer cents, rounded to the nearest cent. */
export const yuanToCents = (yuan: number): number => Math.round(yuan * 100);
