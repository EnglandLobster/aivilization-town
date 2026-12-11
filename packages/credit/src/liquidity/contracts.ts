/**
 * `bank-liquidity-v1`: the outside lender-of-last-resort window (W4 Wave 0, RFC W4 §1 D5).
 *
 * Bagehot terms, all external: the penalty rate is the one-year LPR plus a definition spread, the
 * collateral set is closed and haircut, the term is at most seven days and there is no total limit
 * inside the collateral value. A draw and a repayment are financial-account boundary flows; an
 * unpaid draw lets the window seize the collateral and files a resolution in the same commit.
 *
 * Types, version constants and structural validators only.
 */
import type { Cents } from '../commercialBank/contracts';
import {
  isBps,
  isCents,
  isName,
  isRateBps,
  isRecord,
  isTime,
  isList,
} from '../commercialBank/shape';

export const BANK_LIQUIDITY_VERSION = 'bank-liquidity-v1' as const;
export type BankLiquidityVersion = typeof BANK_LIQUIDITY_VERSION;

/** The closed collateral set the window accepts (D5). */
export const LIQUIDITY_COLLATERAL_KINDS = ['public-bond', 'performing-mortgage'] as const;
export type LiquidityCollateralKind = (typeof LIQUIDITY_COLLATERAL_KINDS)[number];

/** The longest window draw (D5: seven days). */
export const LIQUIDITY_MAXIMUM_TERM_MS = 7 * 86_400_000;

/** `w4.liquidity`: the window's external terms. */
export type LiquidityWindowTerms = {
  readonly version: typeof BANK_LIQUIDITY_VERSION;
  /** Added to the one-year LPR: the window is never cheaper than the market (BK3). */
  readonly penaltySpreadBps: number;
  readonly maximumTermMs: number;
  readonly haircutsBps: Readonly<Record<LiquidityCollateralKind, number>>;
};

/** One pledged collateral line, valued at its latest committed reference price. */
export type LiquidityCollateral = {
  readonly kind: LiquidityCollateralKind;
  readonly instrumentId: string;
  readonly referenceValueCents: Cents;
};

/** One window draw: its own aggregate (D5). */
export type LiquidityFacility = {
  readonly version: typeof BANK_LIQUIDITY_VERSION;
  readonly facilityId: string;
  readonly bankId: string;
  readonly principalCents: Cents;
  readonly penaltyRateBps: number;
  readonly collateral: readonly LiquidityCollateral[];
  readonly drawnAt: number;
  readonly dueAt: number;
  readonly status: 'open' | 'repaid' | 'seized';
};

/** Throws `invalid-liquidity-window-terms:<detail>`. */
export function assertLiquidityWindowTerms(terms: LiquidityWindowTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-liquidity-window-terms:shape');
  if (terms.version !== BANK_LIQUIDITY_VERSION)
    throw new Error('invalid-liquidity-window-terms:version');
  if (!isRateBps(terms.penaltySpreadBps) || terms.penaltySpreadBps === 0)
    throw new Error('invalid-liquidity-window-terms:spread');
  if (
    !isTime(terms.maximumTermMs) ||
    terms.maximumTermMs <= 0 ||
    terms.maximumTermMs > LIQUIDITY_MAXIMUM_TERM_MS
  )
    throw new Error('invalid-liquidity-window-terms:term');
  if (!isRecord(terms.haircutsBps)) throw new Error('invalid-liquidity-window-terms:haircuts');
  for (const key of Object.keys(terms.haircutsBps))
    if (!(LIQUIDITY_COLLATERAL_KINDS as readonly string[]).includes(key))
      throw new Error(`invalid-liquidity-window-terms:collateral-kind:${key}`);
  for (const kind of LIQUIDITY_COLLATERAL_KINDS)
    if (!isBps(terms.haircutsBps[kind]) || terms.haircutsBps[kind] === 10_000)
      throw new Error(`invalid-liquidity-window-terms:haircut:${kind}`);
}

/** Throws `invalid-liquidity-facility:<detail>`. */
export function assertLiquidityFacility(facility: LiquidityFacility): void {
  if (!isRecord(facility)) throw new Error('invalid-liquidity-facility:shape');
  if (facility.version !== BANK_LIQUIDITY_VERSION)
    throw new Error('invalid-liquidity-facility:version');
  if (!isName(facility.facilityId) || !isName(facility.bankId))
    throw new Error('invalid-liquidity-facility:identity');
  if (!isCents(facility.principalCents) || facility.principalCents <= 0)
    throw new Error('invalid-liquidity-facility:principal');
  if (!isRateBps(facility.penaltyRateBps)) throw new Error('invalid-liquidity-facility:rate');
  if (!isList(facility.collateral) || facility.collateral.length === 0)
    throw new Error('invalid-liquidity-facility:collateral');
  for (const line of facility.collateral)
    if (
      !isRecord(line) ||
      !(LIQUIDITY_COLLATERAL_KINDS as readonly string[]).includes(line.kind) ||
      !isName(line.instrumentId) ||
      !isCents(line.referenceValueCents)
    )
      throw new Error('invalid-liquidity-facility:collateral-line');
  if (
    !isTime(facility.drawnAt) ||
    !isTime(facility.dueAt) ||
    facility.dueAt <= facility.drawnAt ||
    facility.dueAt - facility.drawnAt > LIQUIDITY_MAXIMUM_TERM_MS
  )
    throw new Error('invalid-liquidity-facility:term');
  if (!['open', 'repaid', 'seized'].includes(facility.status))
    throw new Error('invalid-liquidity-facility:status');
}
