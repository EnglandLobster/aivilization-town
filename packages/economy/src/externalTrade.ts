/**
 * External trade path-integral pricing against an exogenous anchor.
 *
 * Every unit is priced at the impact of the balance it crosses:
 * `avgImpact = (r / Q) × ∫_a^b min(1, √x / S) dx`, continuous and additive across consecutive
 * batches so splitting a trade never changes its total.
 */
import { roundCents } from '@aivilization/sim-core';

export const EXTERNAL_TRADE_VERSION = 'external-trade-v2' as const;
export const EXTERNAL_TRADE_REFERENCE_ANCHORS = ['outside-reference', 'twap', 'spot'] as const;
export type ExternalTradeReferenceAnchor = (typeof EXTERNAL_TRADE_REFERENCE_ANCHORS)[number];
export type ExternalTradeDirection = 'export' | 'import';

export type ExternalTradePolicy = {
  readonly policyVersion: string;
  readonly balanceDecayRatioPerCadence: number;
  readonly cadenceMs: number;
  readonly priceImpactRatio: number;
  readonly balanceScale: number;
  readonly source: string;
  readonly referenceAnchor?: ExternalTradeReferenceAnchor;
  readonly anchorBandRatio?: number;
};

export type ExternalTradePriceQuote = {
  readonly unitPrice: number;
  readonly total: number;
  readonly impactRatio: number;
  readonly referencePrice?: number;
  readonly impactIntegral?: number;
  readonly balanceBefore?: number;
  readonly balanceAfter?: number;
};

export type ExternalTradeResolvedQuote = ExternalTradePriceQuote & {
  readonly referencePrice: number;
  readonly impactIntegral: number;
  readonly balanceBefore: number;
  readonly balanceAfter: number;
};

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
  if (
    policy.referenceAnchor !== undefined &&
    !(EXTERNAL_TRADE_REFERENCE_ANCHORS as readonly string[]).includes(policy.referenceAnchor)
  ) {
    throw new Error('external trade referenceAnchor is unknown');
  }
  if (
    policy.anchorBandRatio !== undefined &&
    (!Number.isFinite(policy.anchorBandRatio) || policy.anchorBandRatio < 0)
  ) {
    throw new Error('external trade anchorBandRatio must be a non-negative finite number');
  }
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

/**
 * The cumulative impact mass `M(x) = ∫_0^x min(1, √t / S) dt` for an imbalance `x ≥ 0`.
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
 * The batch's path integral and average impact over the crossed imbalance `[max(0, c0), max(0, c0 + Q)]`.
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

/** The base price the external sector quotes from, before the balance impact. */
export function resolveExternalTradeReferencePrice(input: {
  readonly policy: ExternalTradePolicy;
  readonly spotPrice: number;
  readonly twapPrice?: number;
  readonly outsideReferencePrice?: number;
}): { readonly referencePrice: number; readonly anchorPrice: number } {
  validateExternalTradePolicy(input.policy);
  assertPositiveFinite(input.spotPrice, 'spotPrice');
  const anchor = input.policy.referenceAnchor ?? 'spot';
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

function evaluateExternalTradePrice(input: {
  readonly direction: ExternalTradeDirection;
  readonly referencePrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicy;
}): ExternalTradeResolvedQuote {
  validateExternalTradePolicy(input.policy);
  assertPositiveFinite(input.referencePrice, 'referencePrice');
  const { averageImpactRatio, impactIntegral } = externalTradePathImpact(input);
  const sign = input.direction === 'export' ? -1 : 1;
  const unitPrice = Math.max(0, input.referencePrice * (1 + sign * averageImpactRatio));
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

/** Export quote: `reference × (1 − avgImpact)` per unit over the crossed path. */
export function evaluateExternalExportPrice(input: {
  readonly referencePrice?: number;
  readonly spotPrice?: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicy;
}): ExternalTradeResolvedQuote {
  const referencePrice = input.referencePrice ?? input.spotPrice;
  if (referencePrice === undefined) throw new Error('referencePrice must be positive finite');
  return evaluateExternalTradePrice({
    direction: 'export',
    referencePrice,
    quantity: input.quantity,
    netExportBalance: input.netExportBalance,
    policy: input.policy,
  });
}

/** Import quote: `reference × (1 + avgImpact)` per unit over the crossed path. */
export function evaluateExternalImportPrice(input: {
  readonly referencePrice?: number;
  readonly spotPrice?: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicy;
}): ExternalTradeResolvedQuote {
  const referencePrice = input.referencePrice ?? input.spotPrice;
  if (referencePrice === undefined) throw new Error('referencePrice must be positive finite');
  return evaluateExternalTradePrice({
    direction: 'import',
    referencePrice,
    quantity: input.quantity,
    netExportBalance: input.netExportBalance,
    policy: input.policy,
  });
}

/** Single path-integral entry point for the settlement layer. */
export function quoteExternalTrade(input: {
  readonly direction: ExternalTradeDirection;
  readonly policy: ExternalTradePolicy;
  readonly spotPrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly spreadRatio?: number;
  readonly twapPrice?: number;
  readonly outsideReferencePrice?: number;
}): ExternalTradeResolvedQuote {
  const spread = input.spreadRatio ?? 0;
  if (!Number.isFinite(spread) || spread < 0 || spread >= 1) {
    throw new Error('spreadRatio must be in [0, 1)');
  }
  const spreadFactor = input.direction === 'export' ? 1 - spread : 1 + spread;
  const { referencePrice } = resolveExternalTradeReferencePrice({
    policy: input.policy,
    spotPrice: input.spotPrice,
    ...(input.twapPrice === undefined ? {} : { twapPrice: input.twapPrice }),
    ...(input.outsideReferencePrice === undefined
      ? {}
      : { outsideReferencePrice: input.outsideReferencePrice }),
  });
  const quote = evaluateExternalTradePrice({
    direction: input.direction,
    referencePrice: referencePrice * spreadFactor,
    quantity: input.quantity,
    netExportBalance: input.netExportBalance,
    policy: input.policy,
  });
  return { ...quote, total: roundCents(quote.total) };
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

// -----------------------------------------------------------------------------
// Compile-bridge aliases for Track D2 (remove once world/worker drop V2 names)
// -----------------------------------------------------------------------------
export const EXTERNAL_TRADE_V2_VERSION = EXTERNAL_TRADE_VERSION;
export type ExternalTradePolicyV2 = ExternalTradePolicy & {
  readonly policyVersion: typeof EXTERNAL_TRADE_VERSION;
  readonly referenceAnchor: ExternalTradeReferenceAnchor;
};
export type ExternalTradeV2PriceQuote = ExternalTradeResolvedQuote;
export function isExternalTradePolicyV2(
  policy: ExternalTradePolicy,
): policy is ExternalTradePolicyV2 {
  return policy.policyVersion === EXTERNAL_TRADE_VERSION && policy.referenceAnchor !== undefined;
}
export const validateExternalTradePolicyV2 = validateExternalTradePolicy;
export const evaluateExternalExportPriceV2 = (input: {
  readonly referencePrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicyV2;
}): ExternalTradeV2PriceQuote => evaluateExternalExportPrice(input);
export const evaluateExternalImportPriceV2 = (input: {
  readonly referencePrice: number;
  readonly quantity: number;
  readonly netExportBalance: number;
  readonly policy: ExternalTradePolicyV2;
}): ExternalTradeV2PriceQuote => evaluateExternalImportPrice(input);
