/**
 * `outside-port-v3` attribute pricing (W2a Track K).
 *
 * The outside verifies goods, so an export batch is priced from its *real* attributes; an import
 * is delivered at the definition's nominal point for that commodity (RFC §4 D2). The function is a
 * pure quote: the caller records the resulting `PortTradeSettledV3` fact, so replay reads the
 * price from the event instead of recomputing it.
 */
import { roundCents } from '@aivilization/sim-core';
import type { HedonicPricing, NamedPoint } from '../attributeSpace';
import { hedonicPointValue, hedonicValue, namedPointFor } from './attributePoints';
import type { AttributeSpaceTerms } from '../attributeSpace';

export type AttributePortQuote = {
  readonly commodity: string;
  readonly quantity: number;
  readonly direction: 'export' | 'import';
  /** The value the real batch carries; for an import this is the nominal point's value. */
  readonly realUnitValue: number;
  /** The definition's nominal point value; equal to `realUnitValue` on a nominal delivery. */
  readonly nominalUnitValue: number;
  readonly realTotal: number;
  readonly nominalTotal: number;
  /** `real - nominal`: what the outside pays for the batch's true attributes. */
  readonly attributePremium: number;
  readonly unitPrice: number;
  readonly total: number;
};

const finiteNonNegative = (value: number): number =>
  Number.isFinite(value) && value > 0 ? value : 0;

/** Price one export batch by the attributes it actually carries. */
export function quoteAttributeExport(input: {
  readonly commodity: string;
  readonly quantity: number;
  readonly pricing: HedonicPricing;
  readonly terms: AttributeSpaceTerms;
  readonly attributes: Readonly<Record<string, number>>;
  readonly qualityTier?: number;
  readonly spreadBps?: number;
}): AttributePortQuote {
  const quantity = finiteNonNegative(input.quantity);
  const nominal = namedPointFor(input.terms, input.commodity);
  const realUnitValue = hedonicValue(input.pricing, input.attributes);
  const nominalUnitValue = nominal === undefined ? 0 : hedonicPointValue(input.pricing, nominal);
  const spread = (input.spreadBps ?? 0) / 10_000;
  const unitPrice = realUnitValue * (1 - spread);
  return {
    commodity: input.commodity,
    quantity,
    direction: 'export',
    realUnitValue,
    nominalUnitValue,
    realTotal: realUnitValue * quantity,
    nominalTotal: nominalUnitValue * quantity,
    attributePremium: (realUnitValue - nominalUnitValue) * quantity,
    unitPrice,
    // money-cents-v1: a batch settles whole cents (half to even).
    total: roundCents(unitPrice * quantity),
  };
}

/** Price one import delivered at the definition's nominal point for that commodity. */
export function quoteAttributeImport(input: {
  readonly commodity: string;
  readonly quantity: number;
  readonly pricing: HedonicPricing;
  readonly point: NamedPoint;
  readonly spreadBps?: number;
}): AttributePortQuote {
  const quantity = finiteNonNegative(input.quantity);
  const nominalUnitValue = hedonicPointValue(input.pricing, input.point);
  const spread = (input.spreadBps ?? 0) / 10_000;
  const unitPrice = nominalUnitValue * (1 + spread);
  return {
    commodity: input.commodity,
    quantity,
    direction: 'import',
    realUnitValue: nominalUnitValue,
    nominalUnitValue,
    realTotal: nominalUnitValue * quantity,
    nominalTotal: nominalUnitValue * quantity,
    attributePremium: 0,
    unitPrice,
    // money-cents-v1: a batch settles whole cents (half to even).
    total: roundCents(unitPrice * quantity),
  };
}
