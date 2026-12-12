/**
 * External trade pricing (town ↔ external sector), benchmarked against the CS2
 * TradeSystem: a rolling per-commodity net-export balance (positive = net
 * exports) decays every cadence, and imbalanced trade moves the external price
 * against the trader — a town that keeps exporting a commodity gets a worse
 * export price, a town that keeps importing pays more for the next import.
 *
 * The price impact factor is `priceImpactRatio × min(1, √|imbalance| /
 * balanceScale)`, so the impact saturates at `priceImpactRatio` for large
 * imbalances. Only the imbalance in the traded direction bites: exporting into
 * a net-import balance (or importing into a net-export balance) settles at the
 * domestic spot price.
 *
 * Monetary semantics: an export is an injection from the external sector (the
 * trader's circulating account is credited, moneySupply rises); an import is a
 * burn to the external sector. The accounting counterpart is the `external`
 * sector in `accounting.ts`; the functions here stay pure pricing/balance math.
 */
import { roundCents } from '@aivilization/sim-core';
export type ExternalTradePolicy = {
  readonly policyVersion: string;
  /** Fraction of the rolling balance forgotten per cadence (CS2 uses 1%). */
  readonly balanceDecayRatioPerCadence: number;
  /** Simulation ms per balance-decay cadence boundary. */
  readonly cadenceMs: number;
  /** Maximum relative price impact once the √balance term saturates. */
  readonly priceImpactRatio: number;
  /** Normalization scale of the √|balance| impact term. */
  readonly balanceScale: number;
  readonly source: string;
};

export type ExternalTradePriceQuote = {
  readonly unitPrice: number;
  readonly total: number;
  readonly impactRatio: number;
};

/**
 * Unit price the external sector pays the town for `quantity` units exported at
 * `spotPrice` while the rolling net-export balance is `netExportBalance`. The
 * more the town has already net-exported, the lower the price:
 * `spot × (1 − impact)`, floored at zero.
 */
export function evaluateExternalExportPrice(input: {
  readonly spotPrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicy;
}): ExternalTradePriceQuote {
  validateExternalTradePolicy(input.policy);
  assertPositiveFinite(input.spotPrice, 'spotPrice');
  assertPositiveFinite(input.quantity, 'quantity');
  assertFinite(input.netExportBalance, 'netExportBalance');
  const impactRatio = externalTradeImpactRatio({
    imbalance: Math.max(0, input.netExportBalance),
    policy: input.policy,
  });
  const unitPrice = Math.max(0, input.spotPrice * (1 - impactRatio));
  return { unitPrice, total: unitPrice * input.quantity, impactRatio };
}

/**
 * Unit price the town pays the external sector for `quantity` units imported at
 * `spotPrice` while the rolling net-export balance is `netExportBalance`. The
 * more the town has already net-imported (negative balance), the higher the
 * price: `spot × (1 + impact)`.
 */
export function evaluateExternalImportPrice(input: {
  readonly spotPrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicy;
}): ExternalTradePriceQuote {
  validateExternalTradePolicy(input.policy);
  assertPositiveFinite(input.spotPrice, 'spotPrice');
  assertPositiveFinite(input.quantity, 'quantity');
  assertFinite(input.netExportBalance, 'netExportBalance');
  const impactRatio = externalTradeImpactRatio({
    imbalance: Math.max(0, -input.netExportBalance),
    policy: input.policy,
  });
  const unitPrice = input.spotPrice * (1 + impactRatio);
  return { unitPrice, total: unitPrice * input.quantity, impactRatio };
}

/** One decay cadence of the rolling balance: `balance × (1 − decayRatio)`. */
export function decayExternalTradeBalance(input: {
  readonly balance: number;
  readonly policy: ExternalTradePolicy;
}): number {
  validateExternalTradePolicy(input.policy);
  assertFinite(input.balance, 'balance');
  return input.balance * (1 - input.policy.balanceDecayRatioPerCadence);
}

export function validateExternalTradePolicy(policy: ExternalTradePolicy): void {
  if (policy.policyVersion.trim().length === 0) {
    throw new Error('external trade policyVersion must not be empty');
  }
  if (
    !Number.isFinite(policy.balanceDecayRatioPerCadence) ||
    policy.balanceDecayRatioPerCadence < 0 ||
    policy.balanceDecayRatioPerCadence >= 1
  ) {
    throw new Error('balanceDecayRatioPerCadence must be in [0, 1)');
  }
  if (!Number.isInteger(policy.cadenceMs) || policy.cadenceMs < 1) {
    throw new Error('external trade cadenceMs must be a positive integer');
  }
  if (
    !Number.isFinite(policy.priceImpactRatio) ||
    policy.priceImpactRatio < 0 ||
    policy.priceImpactRatio > 1
  ) {
    throw new Error('priceImpactRatio must be in [0, 1]');
  }
  assertPositiveFinite(policy.balanceScale, 'balanceScale');
  if (policy.source.trim().length === 0) {
    throw new Error('external trade source must not be empty');
  }
}

function externalTradeImpactRatio(input: {
  readonly imbalance: number;
  readonly policy: ExternalTradePolicy;
}): number {
  return (
    input.policy.priceImpactRatio *
    Math.min(1, Math.sqrt(input.imbalance) / input.policy.balanceScale)
  );
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be positive finite`);
  }
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be finite`);
  }
}

/**
 * external-trade-v2: path-integral pricing against an exogenous anchor.
 *
 * v1 prices a whole batch at the impact of the balance *before* it, so one large export at a zero
 * balance carries no impact at all while the same goods split into many exports do, and the base
 * price is the local AMM spot, which a single buy can lift by orders of magnitude. v2 changes both:
 *
 * - Every unit is priced at the impact of the balance it crosses. With `r = priceImpactRatio`,
 *   `S = balanceScale` and saturation at `B_sat = S²`, the impact at imbalance `x` is
 *   `r × min(1, √x / S)`, and a batch moving the traded-direction imbalance over `[a, b]` pays
 *   `avgImpact = (r / Q) × ∫_a^b min(1, √x / S) dx`, in closed form:
 *   unsaturated `[u0, u1]` → `(2 / (3S)) × (u1^{3/2} − u0^{3/2})`, saturated `[s0, s1]` → `s1 − s0`.
 *   The integral is additive, so one batch of `Q` and `Q1 + Q2` in a row (no decay between) settle
 *   the same total: splitting no longer changes the price.
 * - The base price is chosen by `referenceAnchor` (`resolveExternalTradeReferencePrice`): the
 *   outside world's reference price or a TWAP of the local pool, optionally letting the local spot
 *   move the quote only within a band around that anchor. `'spot'` keeps v1's base price (the
 *   path integral still applies) and exists for comparison only.
 *
 * v1 functions are untouched; v2 is selected by `policyVersion`.
 */
export const EXTERNAL_TRADE_V1_VERSION = 'external-trade-v1';
export const EXTERNAL_TRADE_V2_VERSION = 'external-trade-v2';

export const EXTERNAL_TRADE_REFERENCE_ANCHORS = ['outside-reference', 'twap', 'spot'] as const;
export type ExternalTradeReferenceAnchor = (typeof EXTERNAL_TRADE_REFERENCE_ANCHORS)[number];

export type ExternalTradePolicyV2 = ExternalTradePolicy & {
  readonly policyVersion: typeof EXTERNAL_TRADE_V2_VERSION;
  /** Which price the external sector quotes from (the local spot never sets it alone). */
  readonly referenceAnchor: ExternalTradeReferenceAnchor;
  /**
   * When set, the local spot may move the base price, clamped to
   * `[anchor / (1 + band), anchor × (1 + band)]`. Omitted: the base price is the anchor itself.
   * Ignored when the anchor is `'spot'`.
   */
  readonly anchorBandRatio?: number;
};

export type ExternalTradeDirection = 'export' | 'import';

export type ExternalTradeV2PriceQuote = ExternalTradePriceQuote & {
  /** The price before the balance impact (anchor, band and any spread applied). */
  readonly referencePrice: number;
  /** `∫ min(1, √x / S) dx` over the imbalance the batch crosses (`impactRatio × Q / r`). */
  readonly impactIntegral: number;
  readonly balanceBefore: number;
  readonly balanceAfter: number;
};

export function isExternalTradePolicyV2(
  policy: ExternalTradePolicy | ExternalTradePolicyV2,
): policy is ExternalTradePolicyV2 {
  return policy.policyVersion === EXTERNAL_TRADE_V2_VERSION;
}

export function validateExternalTradePolicyV2(policy: ExternalTradePolicyV2): void {
  validateExternalTradePolicy(policy);
  if (policy.policyVersion !== EXTERNAL_TRADE_V2_VERSION) {
    throw new Error('external trade v2 policyVersion must be external-trade-v2');
  }
  if (!(EXTERNAL_TRADE_REFERENCE_ANCHORS as readonly string[]).includes(policy.referenceAnchor)) {
    throw new Error('external trade referenceAnchor is unknown');
  }
  if (
    policy.anchorBandRatio !== undefined &&
    (!Number.isFinite(policy.anchorBandRatio) || policy.anchorBandRatio < 0)
  ) {
    throw new Error('external trade anchorBandRatio must be a non-negative finite number');
  }
}

/**
 * The cumulative impact mass `M(x) = ∫_0^x min(1, √t / S) dt` for an imbalance `x ≥ 0`:
 * `2x^{3/2} / (3S)` up to `S²`, then `x − S²/3` (continuous at `S²`, where both equal `2S²/3`).
 */
export function externalTradeImpactMass(imbalance: number, balanceScale: number): number {
  assertPositiveFinite(balanceScale, 'balanceScale');
  if (!Number.isFinite(imbalance) || imbalance < 0) {
    throw new Error('imbalance must be a non-negative finite number');
  }
  const saturation = balanceScale * balanceScale;
  if (imbalance <= saturation) {
    return (2 / (3 * balanceScale)) * imbalance ** 1.5;
  }
  return imbalance - saturation / 3;
}

/**
 * The batch's path integral and average impact: the traded-direction imbalance runs from
 * `max(0, c0)` to `max(0, c0 + Q)`, where `c0` is the balance for an export and its negation for an
 * import. Only the part of the path on the traded side bites, as in v1.
 */
export function externalTradePathImpact(input: {
  readonly direction: ExternalTradeDirection;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicy;
}): { readonly averageImpactRatio: number; readonly impactIntegral: number } {
  validateExternalTradePolicy(input.policy);
  assertPositiveFinite(input.quantity, 'quantity');
  assertFinite(input.netExportBalance, 'netExportBalance');
  const scale = input.policy.balanceScale;
  const saturation = scale * scale;
  const c0 = input.direction === 'export' ? input.netExportBalance : -input.netExportBalance;
  const a = Math.max(0, c0);
  const b = Math.max(0, c0 + input.quantity);
  const u0 = Math.min(a, saturation);
  const u1 = Math.min(b, saturation);
  const s0 = Math.max(a, saturation);
  const s1 = Math.max(b, saturation);
  const unsaturated = (2 / (3 * scale)) * (u1 ** 1.5 - u0 ** 1.5);
  const impactIntegral = unsaturated + (s1 - s0);
  const averageImpactRatio = Math.min(
    input.policy.priceImpactRatio,
    (input.policy.priceImpactRatio / input.quantity) * impactIntegral,
  );
  return { averageImpactRatio, impactIntegral };
}

/**
 * The base price the external sector quotes from under a v2 policy, before the balance impact.
 * Fails closed when the anchor's price is missing or not positive.
 */
export function resolveExternalTradeReferencePrice(input: {
  readonly policy: ExternalTradePolicyV2;
  readonly spotPrice: number;
  readonly twapPrice?: number;
  readonly outsideReferencePrice?: number;
}): { readonly referencePrice: number; readonly anchorPrice: number } {
  validateExternalTradePolicyV2(input.policy);
  assertPositiveFinite(input.spotPrice, 'spotPrice');
  const anchor = input.policy.referenceAnchor;
  const anchorPrice =
    anchor === 'spot'
      ? input.spotPrice
      : anchor === 'twap'
        ? input.twapPrice
        : input.outsideReferencePrice;
  if (anchorPrice === undefined || !Number.isFinite(anchorPrice) || anchorPrice <= 0) {
    throw new Error(`external trade reference price unavailable for anchor ${anchor}`);
  }
  const band = input.policy.anchorBandRatio;
  if (anchor === 'spot' || band === undefined) {
    return { referencePrice: anchorPrice, anchorPrice };
  }
  const low = anchorPrice / (1 + band);
  const high = anchorPrice * (1 + band);
  return { referencePrice: Math.min(high, Math.max(low, input.spotPrice)), anchorPrice };
}

/** v2 export quote: `reference × (1 − avgImpact)` per unit over the crossed path. */
export function evaluateExternalExportPriceV2(input: {
  readonly referencePrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicyV2;
}): ExternalTradeV2PriceQuote {
  return evaluateExternalTradePriceV2({ ...input, direction: 'export' });
}

/** v2 import quote: `reference × (1 + avgImpact)` per unit over the crossed path. */
export function evaluateExternalImportPriceV2(input: {
  readonly referencePrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicyV2;
}): ExternalTradeV2PriceQuote {
  return evaluateExternalTradePriceV2({ ...input, direction: 'import' });
}

function evaluateExternalTradePriceV2(input: {
  readonly direction: ExternalTradeDirection;
  readonly referencePrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicyV2;
}): ExternalTradeV2PriceQuote {
  validateExternalTradePolicyV2(input.policy);
  assertPositiveFinite(input.referencePrice, 'referencePrice');
  const { averageImpactRatio, impactIntegral } = externalTradePathImpact(input);
  const sign = input.direction === 'export' ? -1 : 1;
  const unitPrice = Math.max(0, input.referencePrice * (1 + sign * averageImpactRatio));
  // total = reference × (Q ∓ r × ∫), which is additive over consecutive batches.
  const total = Math.max(
    0,
    input.referencePrice * (input.quantity + sign * input.policy.priceImpactRatio * impactIntegral),
  );
  return {
    unitPrice,
    total,
    impactRatio: averageImpactRatio,
    referencePrice: input.referencePrice,
    impactIntegral,
    balanceBefore: input.netExportBalance,
    balanceAfter: input.netExportBalance - sign * input.quantity,
  };
}

/**
 * One entry point for the settlement layer, dispatching on `policyVersion`. v1: the base price is
 * `spotPrice × (1 ∓ spreadRatio)` priced at the balance before the batch (unchanged behavior).
 * v2: the base price is the resolved anchor `× (1 ∓ spreadRatio)` priced over the crossed path.
 * `spreadRatio` is the outside trader's half-spread when it is on (0 otherwise).
 */
export function quoteExternalTrade(input: {
  readonly direction: ExternalTradeDirection;
  readonly policy: ExternalTradePolicy | ExternalTradePolicyV2;
  readonly spotPrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly spreadRatio?: number;
  readonly twapPrice?: number;
  readonly outsideReferencePrice?: number;
}): ExternalTradePriceQuote & { readonly referencePrice: number } {
  const spread = input.spreadRatio ?? 0;
  if (!Number.isFinite(spread) || spread < 0 || spread >= 1) {
    throw new Error('spreadRatio must be in [0, 1)');
  }
  const spreadFactor = input.direction === 'export' ? 1 - spread : 1 + spread;
  const { policy } = input;
  if (isExternalTradePolicyV2(policy)) {
    const { referencePrice } = resolveExternalTradeReferencePrice({
      policy,
      spotPrice: input.spotPrice,
      ...(input.twapPrice === undefined ? {} : { twapPrice: input.twapPrice }),
      ...(input.outsideReferencePrice === undefined
        ? {}
        : { outsideReferencePrice: input.outsideReferencePrice }),
    });
    return wholeCents(
      evaluateExternalTradePriceV2({
        direction: input.direction,
        referencePrice: referencePrice * spreadFactor,
        quantity: input.quantity,
        netExportBalance: input.netExportBalance,
        policy,
      }),
    );
  }
  const referencePrice = input.spotPrice * spreadFactor;
  const v1 = {
    spotPrice: referencePrice,
    quantity: input.quantity,
    netExportBalance: input.netExportBalance,
    policy,
  };
  const quote =
    input.direction === 'export'
      ? evaluateExternalExportPrice(v1)
      : evaluateExternalImportPrice(v1);
  return wholeCents({ ...quote, referencePrice });
}

/** money-cents-v1: a batch settles a whole number of cents (half to even); the unit price follows. */
function wholeCents<T extends { readonly total: number; readonly unitPrice: number }>(quote: T): T {
  const total = roundCents(quote.total);
  return { ...quote, total };
}
