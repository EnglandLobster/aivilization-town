/**
 * `bank-liquidity-v1` at the world boundary (W4 block Ⅰ, RFC W4 §1 D5).
 *
 * A draw is an outside financial-account inflow into the vault (never minting, BC1); its
 * repayment, principal plus penalty interest, flows back out. At maturity an unpaid draw lets the
 * window take its collateral and, when bank resolution is on, the upper supervisor files a
 * resolution in the same commit. `credit` decides the collateral, the haircut and the interest.
 */
import {
  decideLiquidityDraw,
  liquidityInterestCents,
  type BankRegulatorTerms,
  type LiquidityWindowTerms,
} from '@aivilization/credit';
import type { WorldProjection } from '../projection';
import {
  activeBank,
  bankOfficerMay,
  centsTransaction,
  commercialBankOf,
  LENDER_OF_LAST_RESORT_ID,
  outsideAccount,
  reserveAccount,
  w4BankingStateOf,
} from './banking';
import { eventBuilder, rejected, type W3Command, type W3HandlerResult } from './custody';

/** `bank.window.draw`: an officer borrows against eligible collateral at the penalty rate. */
export function handleLiquidityDrawCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly regulator: BankRegulatorTerms;
  readonly terms: LiquidityWindowTerms;
  readonly bankId: string;
  readonly amountCents: number;
  readonly collateral: readonly { readonly kind: string; readonly instrumentId: string }[];
  readonly termDays: number;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.liquidity'))
    return rejected('bank:grant-suspended');
  const decided = decideLiquidityDraw({
    terms: input.terms,
    regulator: input.regulator,
    ledger: checked.bank.ledger,
    facilities: w4BankingStateOf(input.projection).facilities,
    facilityId: `window:${input.command.id}`,
    amountCents: input.amountCents,
    collateral: input.collateral,
    termDays: input.termDays,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const transaction = centsTransaction(`${input.command.id}:window-draw`, 'liquidity-window-draw', [
    { account: outsideAccount(LENDER_OF_LAST_RESORT_ID), cents: -input.amountCents },
    { account: reserveAccount(input.bankId), cents: input.amountCents },
  ])!;
  const builder = eventBuilder(input.command);
  builder.push('LiquidityWindowDrawn', {
    facility: decided.facility,
    transaction,
    at: input.command.issuedAt,
  });
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      facilityId: decided.facility.facilityId,
      penaltyRateBps: decided.facility.penaltyRateBps,
      dueAt: decided.facility.dueAt,
      lendableCents: decided.lendableCents,
    },
  };
}

function repayFact(
  builder: ReturnType<typeof eventBuilder>,
  projection: WorldProjection,
  facilityId: string,
  at: number,
  transactionId: string,
  spentCents = 0,
): { readonly paidCents: number } | { readonly short: true } | undefined {
  const facility = w4BankingStateOf(projection).facilities[facilityId];
  if (facility === undefined || facility.status !== 'open') return undefined;
  const bank = commercialBankOf(projection, facility.bankId);
  if (bank === undefined) return undefined;
  const interestCents = liquidityInterestCents(facility, at);
  const due = facility.principalCents + interestCents;
  if (bank.reservesCents - spentCents < due) return { short: true };
  const transaction = centsTransaction(transactionId, 'liquidity-window-repayment', [
    { account: reserveAccount(facility.bankId), cents: -due },
    { account: outsideAccount(LENDER_OF_LAST_RESORT_ID), cents: due },
  ])!;
  builder.push(
    'LiquidityWindowRepaid',
    {
      facilityId,
      bankId: facility.bankId,
      principalCents: facility.principalCents,
      interestCents,
      transaction,
      at,
    },
    at,
  );
  return { paidCents: due };
}

/** `bank.window.repay`: principal and penalty interest back to the window. */
export function handleLiquidityRepayCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly facilityId: string;
}): W3HandlerResult {
  const facility = w4BankingStateOf(input.projection).facilities[input.facilityId];
  if (facility === undefined || facility.bankId !== input.bankId)
    return rejected('liquidity:unknown-facility');
  if (facility.status !== 'open') return rejected('liquidity:not-open');
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.liquidity'))
    return rejected('bank:grant-suspended');
  const builder = eventBuilder(input.command);
  const paid = repayFact(
    builder,
    input.projection,
    input.facilityId,
    input.command.issuedAt,
    `${input.command.id}:window-repay`,
  );
  if (paid === undefined) return rejected('liquidity:not-open');
  if ('short' in paid) return rejected('liquidity:insufficient-reserves');
  return {
    status: 'accepted',
    events: builder.events,
    data: { facilityId: input.facilityId, paidCents: paid.paidCents },
  };
}

/**
 * The maturity cadence at `now`: each open draw due by now is collected from the vault at its due
 * instant, or its collateral is seized there. Returns the seized draws so the caller can file the
 * supervisor's resolution in the same commit.
 */
export function liquidityMaturityFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: { readonly now: number; readonly commandId: string },
): readonly { readonly facilityId: string; readonly bankId: string; readonly at: number }[] {
  const facilities = w4BankingStateOf(projection).facilities;
  const seized: { facilityId: string; bankId: string; at: number }[] = [];
  const spent = new Map<string, number>();
  const due = Object.keys(facilities)
    .filter((id) => facilities[id]!.status === 'open' && facilities[id]!.dueAt <= input.now)
    .sort((a, b) => facilities[a]!.dueAt - facilities[b]!.dueAt || a.localeCompare(b));
  for (const facilityId of due) {
    const facility = facilities[facilityId]!;
    const paid = repayFact(
      builder,
      projection,
      facilityId,
      facility.dueAt,
      `${input.commandId}:window-collect:${facilityId}`,
      spent.get(facility.bankId) ?? 0,
    );
    if (paid !== undefined && !('short' in paid)) {
      spent.set(facility.bankId, (spent.get(facility.bankId) ?? 0) + paid.paidCents);
      continue;
    }
    const bank = commercialBankOf(projection, facility.bankId);
    let bookValueCents = 0;
    for (const line of facility.collateral)
      bookValueCents +=
        line.kind === 'performing-mortgage'
          ? (bank?.ledger.loans[line.instrumentId]?.outstandingCents ?? 0)
          : (bank?.ledger.bonds[line.instrumentId]?.faceCents ?? 0);
    builder.push(
      'LiquidityCollateralSeized',
      {
        facilityId,
        bankId: facility.bankId,
        collateral: facility.collateral.map((line) => ({ ...line })),
        resolutionId: `resolution:${facilityId}`,
        at: facility.dueAt,
        bookValueCents,
        settledCents: facility.principalCents + liquidityInterestCents(facility, facility.dueAt),
      },
      facility.dueAt,
    );
    seized.push({ facilityId, bankId: facility.bankId, at: facility.dueAt });
  }
  return seized;
}
