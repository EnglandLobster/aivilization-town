/**
 * `bank-liquidity-v1`: the outside window's decisions (W4 block Ⅰ, RFC W4 §1 D5).
 *
 * Bagehot: lend freely against good collateral at a penalty rate. The collateral set is closed
 * (public bonds the bank holds, performing mortgages on its own book), valued at its book value and
 * cut by the definition haircut; a draw is allowed up to the haircut value with no other total
 * limit, for at most the definition term (never above seven days). A line already pledged to an
 * open draw cannot be pledged again. Repayment is principal plus simple penalty interest for every
 * started day.
 */
import type { BankRegulatorTerms, CommercialBankLedger } from '../commercialBank/contracts';
import { simpleInterestCents } from '../commercialBank/ledger';
import { liquidityPenaltyRateBps } from '../commercialBank/charter';
import { isCents, isName } from '../commercialBank/shape';
import type {
  LiquidityCollateral,
  LiquidityCollateralKind,
  LiquidityFacility,
  LiquidityWindowTerms,
} from './contracts';

const DAY_MS = 86_400_000;
const COLLATERAL_KINDS: readonly string[] = ['public-bond', 'performing-mortgage'];

export type LiquidityDrawDecision =
  | {
      readonly accepted: true;
      readonly facility: LiquidityFacility;
      readonly lendableCents: number;
    }
  | { readonly accepted: false; readonly reason: string };

/** Every collateral line an open draw holds, by instrument id. */
export function encumberedInstruments(
  facilities: Readonly<Record<string, LiquidityFacility>>,
): ReadonlySet<string> {
  const held = new Set<string>();
  for (const facility of Object.values(facilities))
    if (facility.status === 'open')
      for (const line of facility.collateral) held.add(line.instrumentId);
  return held;
}

/** The haircut value of one collateral line (rounded down: the window never over-lends). */
export function haircutValueCents(
  line: Pick<LiquidityCollateral, 'kind' | 'referenceValueCents'>,
  terms: LiquidityWindowTerms,
): number {
  const haircut = terms.haircutsBps[line.kind];
  return Number((BigInt(line.referenceValueCents) * BigInt(10_000 - haircut)) / 10_000n);
}

export function decideLiquidityDraw(input: {
  readonly terms: LiquidityWindowTerms;
  readonly regulator: BankRegulatorTerms;
  readonly ledger: CommercialBankLedger;
  readonly facilities: Readonly<Record<string, LiquidityFacility>>;
  readonly facilityId: string;
  readonly amountCents: number;
  readonly collateral: readonly {
    readonly kind: string;
    readonly instrumentId: string;
  }[];
  readonly termDays: number;
  readonly at: number;
}): LiquidityDrawDecision {
  if (!isName(input.facilityId)) return { accepted: false, reason: 'liquidity:facility-id' };
  if (input.facilities[input.facilityId] !== undefined)
    return { accepted: false, reason: 'liquidity:duplicate-facility' };
  if (!isCents(input.amountCents) || input.amountCents <= 0)
    return { accepted: false, reason: 'liquidity:amount' };
  if (!Number.isSafeInteger(input.termDays) || input.termDays < 1)
    return { accepted: false, reason: 'liquidity:term' };
  if (input.termDays * DAY_MS > input.terms.maximumTermMs)
    return { accepted: false, reason: 'liquidity:term-above-maximum' };
  if (input.collateral.length === 0) return { accepted: false, reason: 'liquidity:no-collateral' };
  const held = encumberedInstruments(input.facilities);
  const seen = new Set<string>();
  const lines: LiquidityCollateral[] = [];
  for (const line of input.collateral) {
    if (!COLLATERAL_KINDS.includes(line.kind) || !isName(line.instrumentId))
      return { accepted: false, reason: 'liquidity:collateral-kind' };
    if (seen.has(line.instrumentId) || held.has(line.instrumentId))
      return { accepted: false, reason: `liquidity:collateral-encumbered:${line.instrumentId}` };
    seen.add(line.instrumentId);
    const kind = line.kind as LiquidityCollateralKind;
    let referenceValueCents: number | undefined;
    if (kind === 'performing-mortgage') {
      const loan = input.ledger.loans[line.instrumentId];
      if (loan !== undefined && loan.kind === 'mortgage' && loan.maturesAt > input.at)
        referenceValueCents = loan.outstandingCents;
    } else referenceValueCents = input.ledger.bonds[line.instrumentId]?.faceCents;
    if (referenceValueCents === undefined || referenceValueCents <= 0)
      return { accepted: false, reason: `liquidity:collateral-not-eligible:${line.instrumentId}` };
    lines.push({ kind, instrumentId: line.instrumentId, referenceValueCents });
  }
  const lendableCents = lines.reduce((sum, line) => sum + haircutValueCents(line, input.terms), 0);
  if (input.amountCents > lendableCents)
    return { accepted: false, reason: 'liquidity:above-collateral-value' };
  const facility: LiquidityFacility = {
    version: 'bank-liquidity-v1',
    facilityId: input.facilityId,
    bankId: input.ledger.bankId,
    principalCents: input.amountCents,
    penaltyRateBps: liquidityPenaltyRateBps(input.regulator, input.terms),
    collateral: lines,
    drawnAt: input.at,
    dueAt: input.at + input.termDays * DAY_MS,
    status: 'open',
  };
  return { accepted: true, facility, lendableCents };
}

/** Penalty interest owed at `at`: every started day counts, never less than one. */
export function liquidityInterestCents(facility: LiquidityFacility, at: number): number {
  const days = Math.max(1, Math.ceil((Math.min(at, facility.dueAt) - facility.drawnAt) / DAY_MS));
  return simpleInterestCents(facility.principalCents, facility.penaltyRateBps, days);
}
