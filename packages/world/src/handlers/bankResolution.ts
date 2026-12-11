/**
 * `bank-resolution-v1` at the world boundary (W4 block Ⅰ, RFC W4 §1 D7, §4 BC5, BA4).
 *
 * - Filing: the upper supervisor (an outside party, never a resident) files on an objective
 *   trigger. The resolution fact and the W3 insolvency filing against the bank enterprise are one
 *   commit, so a sitting judge accepts it through the unchanged W3 acceptance (which suspends the
 *   officers' grants, appoints an adjudicated administrator and opens custody).
 * - Purchase and assumption: inside the auction window after acceptance, another bank's officer
 *   bids; the acquirer takes every deposit and every asset, the fund covers the rest of the gap at
 *   least cost, and the acquirer must still meet both BC3 floors afterwards (BA4).
 * - Payout liquidation: after the window with no assumption, the fund pays every insured depositor
 *   up to the limit and the vault is divided by the v2 order (depositors with the subrogated fund,
 *   then ordinary creditors, then the owners). Loans stay on the closed bank's book in run-off; a
 *   later repayment refills the vault and the month-end divides it again by the same order.
 *
 * Σ receipts = vault distributed + fund payout, exactly; nothing is minted to save a deposit.
 */
import {
  bankDepositAccountIdOf,
  bankDepositTotals,
  bankPayoutWaterfall,
  bankResolutionTriggerOf,
  withDepositAccountOpened,
  withDepositDelta,
  withLoanIssued,
  withTermDepositOpened,
  decidePurchaseAndAssumption,
  depositInsurancePayoutPlan,
  depositsByHolder,
  type BankRegulatorTerms,
  type BankResolutionCase,
  type BankResolutionTerms,
  type BankResolutionTrigger,
  type DepositInsuranceTerms,
} from '@aivilization/credit';
import type { WorldProjection } from '../projection';
import { readW3InstitutionState } from '../w3InstitutionSidecar';
import { createW4PortBindings } from '../w4PortBindings';
import {
  bankInsiders,
  bankOfficerMay,
  centsTransaction,
  commercialBankOf,
  DAY_MS,
  DEPOSIT_INSURANCE_FUND_PARTY_ID,
  noMoney,
  outsideAccount,
  reserveAccount,
  riskGate,
  w4BankingStateOf,
  type W4BankRecord,
} from './banking';
import {
  custodyReleaseFact,
  eventBuilder,
  knownParty,
  partyAccount,
  rejected,
  TREASURY_PARTY_ID,
  type W3Command,
  type W3HandlerResult,
} from './custody';
import { insolvencyFilingFact } from './insolvency';

/** The W3 case id a resolution rests on. */
export const bankResolutionCaseId = (resolutionId: string): string => `case:${resolutionId}`;

/** The open resolution of a bank, if any. */
export function openResolutionOf(
  projection: WorldProjection,
  bankId: string,
): BankResolutionCase | undefined {
  return Object.values(w4BankingStateOf(projection).resolutions).find(
    (entry) => entry.bankId === bankId && entry.status !== 'closed',
  );
}

/** The W3 case behind a resolution, read from the W3 slice. */
function caseOf(projection: WorldProjection, resolution: BankResolutionCase) {
  const caseId = resolution.insolvencyCaseId;
  return caseId === undefined
    ? undefined
    : readW3InstitutionState(projection)?.insolvency?.[caseId];
}

/** Accepted: the W3 case left `filed` and is not closed (derived, never a second fact). */
export function bankResolutionAcceptedAt(
  projection: WorldProjection,
  resolution: BankResolutionCase,
): number | undefined {
  const entry = caseOf(projection, resolution);
  if (entry === undefined) return undefined;
  if (['filed', 'dismissed', 'closed'].includes(entry.record.status)) return undefined;
  return entry.record.acceptedAt;
}

/**
 * The supervisor's filing: `BankResolutionFiled` and the W3 filing in the caller's builder.
 * Refused (no fact) when the bank already has an open resolution or the W3 filing is refused.
 */
export function bankResolutionFilingFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly resolutionId: string;
    readonly bankId: string;
    readonly trigger: BankResolutionTrigger;
    readonly factRefs: readonly string[];
    readonly terms: BankResolutionTerms;
    readonly at: number;
  },
): { readonly accepted: true } | { readonly accepted: false; readonly reason: string } {
  if (commercialBankOf(projection, input.bankId) === undefined)
    return { accepted: false, reason: 'bank:not-chartered' };
  if (openResolutionOf(projection, input.bankId) !== undefined)
    return { accepted: false, reason: 'bank-resolution:already-open' };
  const caseId = bankResolutionCaseId(input.resolutionId);
  const resolution: BankResolutionCase = {
    version: 'bank-resolution-v1',
    resolutionId: input.resolutionId,
    bankId: input.bankId,
    insolvencyCaseId: caseId,
    filer: 'upper-supervisor',
    trigger: input.trigger,
    factRefs: [...input.factRefs],
    filedAt: input.at,
    status: 'filed',
  };
  builder.push('BankResolutionFiled', { resolution, at: input.at }, input.at);
  const filed = insolvencyFilingFact(projection, builder, {
    caseId,
    debtorId: input.bankId,
    applicantId: input.terms.supervisorId,
    factRefs: [`bank-resolution:${input.resolutionId}`],
    at: input.at,
  });
  if (!filed.accepted) return filed;
  return { accepted: true };
}

/** The W3 custody of an accepted case, released back to the bank enterprise so the case can close. */
function releaseCaseCustody(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  command: W3Command,
  resolution: BankResolutionCase,
): void {
  const entry = caseOf(projection, resolution);
  const custodyId = entry?.custodyId;
  const balance =
    custodyId === undefined
      ? 0
      : (readW3InstitutionState(projection)?.custody?.[custodyId]?.balance ?? 0);
  if (custodyId === undefined || balance <= 1e-9) return;
  custodyReleaseFact(projection, builder, {
    command,
    custodyId,
    by: 'procedure:bank-resolution',
    allocation: [{ partyId: resolution.bankId, amount: balance }],
    procedural: true,
    close: true,
  });
}

function closeCaseFact(
  builder: ReturnType<typeof eventBuilder>,
  resolution: BankResolutionCase,
  at: number,
): void {
  builder.push('InsolvencyClosed', {
    caseId: resolution.insolvencyCaseId,
    outcome: 'liquidated',
    at,
    restoredGrantIds: [],
  });
}

/**
 * `bank.resolution.bid`: purchase and assumption by another bank. The acquirer absorbs `bidCents`
 * of the gap; the fund pays the rest only when that is the least-cost tool; the acquirer must meet
 * both BC3 floors after taking the book (BA4).
 */
export function handleBankResolutionBidCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: BankResolutionTerms;
  readonly regulator: BankRegulatorTerms;
  readonly insurance?: DepositInsuranceTerms;
  readonly acquiringBankId: string;
  readonly resolutionId: string;
  readonly bidCents: number;
}): W3HandlerResult {
  const { projection, command } = input;
  if (!input.terms.tools.includes('purchase-and-assumption'))
    return rejected('bank-resolution:tool-not-allowed');
  const resolution = w4BankingStateOf(projection).resolutions[input.resolutionId];
  if (resolution === undefined) return rejected('bank-resolution:unknown');
  if (resolution.status !== 'filed') return rejected('bank-resolution:not-open');
  const acceptedAt = bankResolutionAcceptedAt(projection, resolution);
  if (acceptedAt === undefined) return rejected('bank-resolution:not-accepted');
  if (command.issuedAt > acceptedAt + input.terms.auctionWindowDays * DAY_MS)
    return rejected('bank-resolution:window-closed');
  if (input.acquiringBankId === resolution.bankId) return rejected('bank-resolution:self-bid');
  const acquirer = commercialBankOf(projection, input.acquiringBankId);
  if (acquirer === undefined || acquirer.status !== 'active') return rejected('bank:not-chartered');
  if (!bankOfficerMay(projection, acquirer.bankId, command.actorId, 'bank.lend'))
    return rejected('bank:grant-suspended');
  const failed = commercialBankOf(projection, resolution.bankId)!;
  const decided = decidePurchaseAndAssumption({
    failedLedger: failed.ledger,
    failedReservesCents: failed.reservesCents,
    bidCents: input.bidCents,
    ...(input.insurance === undefined
      ? {}
      : { coverageLimitCents: input.insurance.coverageLimitCents }),
  });
  if (!decided.accepted) return rejected(decided.reason);
  const { subsidyCents, gapCents } = decided.quote;
  // BA4: the acquirer's ledger and vault after the assumption must meet both floors.
  let ledgerAfter = acquirer.ledger;
  const holders = depositsByHolderDemand(failed);
  for (const [holderId, amount] of holders) {
    const accountId = bankDepositAccountIdOf(acquirer.bankId, holderId);
    if (ledgerAfter.deposits[accountId] === undefined)
      ledgerAfter = withDepositAccountOpened(ledgerAfter, {
        accountId,
        bankId: acquirer.bankId,
        holderId,
        openedAt: command.issuedAt,
      });
    if (amount > 0) ledgerAfter = withDepositDelta(ledgerAfter, accountId, amount);
  }
  for (const term of Object.values(failed.ledger.termDeposits))
    ledgerAfter = withTermDepositOpened(ledgerAfter, { ...term, bankId: acquirer.bankId });
  for (const loan of Object.values(failed.ledger.loans))
    ledgerAfter = withLoanIssued(ledgerAfter, { ...loan, bankId: acquirer.bankId });
  const reservesAfter = acquirer.reservesCents + failed.reservesCents + subsidyCents;
  const gate = riskGate(projection, input.regulator, acquirer.bankId, ledgerAfter, reservesAfter);
  if (gate !== undefined) return rejected(gate);
  const builder = eventBuilder(command);
  const reserveTransaction = centsTransaction(`${command.id}:pa-reserves`, 'bank-pa-reserves', [
    { account: reserveAccount(failed.bankId), cents: -failed.reservesCents },
    { account: reserveAccount(acquirer.bankId), cents: failed.reservesCents },
  ]);
  const transaction = centsTransaction(`${command.id}:pa-subsidy`, 'deposit-insurance-pa-cover', [
    { account: outsideAccount(DEPOSIT_INSURANCE_FUND_PARTY_ID), cents: -subsidyCents },
    { account: reserveAccount(acquirer.bankId), cents: subsidyCents },
  ]);
  const writtenOffInterbank = Object.values(failed.ledger.interbank)
    .filter((position) => position.borrowerBankId === failed.bankId)
    .map((position) => ({
      positionId: position.positionId,
      lenderBankId: position.lenderBankId,
      principalCents: position.principalCents,
    }));
  const interbankAssetIds = Object.values(failed.ledger.interbank)
    .filter((position) => position.lenderBankId === failed.bankId)
    .map((position) => position.positionId)
    .sort();
  releaseCaseCustody(projection, builder, command, resolution);
  builder.push('BankDepositsAssumed', {
    resolutionId: resolution.resolutionId,
    failedBankId: failed.bankId,
    acquiringBankId: acquirer.bankId,
    accounts: holders.map(([holderId, amountCents]) => ({
      accountId: bankDepositAccountIdOf(failed.bankId, holderId),
      holderId,
      amountCents,
    })),
    assetsCents:
      failed.reservesCents +
      Object.values(failed.ledger.loans).reduce((sum, loan) => sum + loan.outstandingCents, 0),
    insuredShortfallCents: subsidyCents,
    ...(transaction === undefined ? {} : { transaction }),
    at: command.issuedAt,
    ...(reserveTransaction === undefined ? {} : { reserveTransaction }),
    loanIds: Object.keys(failed.ledger.loans).sort(),
    termIds: Object.keys(failed.ledger.termDeposits).sort(),
    interbankAssetIds,
    writtenOffInterbank,
    bidCents: input.bidCents,
    closesCaseId: resolution.insolvencyCaseId,
  });
  closeCaseFact(builder, resolution, command.issuedAt);
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      resolutionId: resolution.resolutionId,
      gapCents,
      subsidyCents,
      payoutCostCents: decided.quote.payoutCostCents,
    },
  };
}

/** Each holder's demand balance at a bank, in holder order (terms move as terms). */
function depositsByHolderDemand(bank: W4BankRecord): (readonly [string, number])[] {
  const out = new Map<string, number>();
  for (const account of Object.values(bank.ledger.deposits))
    out.set(account.holderId, (out.get(account.holderId) ?? 0) + account.balanceCents);
  return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/** The equity holders of a bank enterprise in parts per million. */
function equityHoldersOf(projection: WorldProjection, bankId: string): Record<string, number> {
  const enterprise = projection.enterprises[bankId];
  if (enterprise === undefined) return {};
  const shares = enterprise.ownershipShares ?? { [enterprise.ownerAgentId]: 1 };
  const out: Record<string, number> = {};
  for (const [id, share] of Object.entries(shares))
    if (share > 0 && knownParty(projection, id) && id !== bankId)
      out[id] = Math.round(share * 1_000_000);
  return out;
}

/**
 * Divide a (failed or closed) bank's vault by the v2 order and push one `DepositInsurancePaid`
 * carrying the insured payout (when `pay` is set) and the division. Insiders' deposits rank as
 * subordinated, after every outside creditor (BA3).
 */
function payoutAndDivide(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly bank: W4BankRecord;
    readonly resolution: BankResolutionCase;
    readonly insurance?: DepositInsuranceTerms;
    readonly pay: boolean;
    readonly at: number;
    readonly commandId: string;
    readonly closesCaseId?: string;
  },
): boolean {
  const { bank } = input;
  const state = w4BankingStateOf(projection);
  // D8 (W4.F): tax claims (`TaxClaimPort`) rank before the depositors and are paid first.
  const taxLines: { partyId: string; tier: 'tax'; claimId: string; amountCents: number }[] = [];
  let vaultForCreditors = bank.reservesCents;
  for (const claim of createW4PortBindings(projection, {}).taxClaims.outstandingTaxClaims(
    bank.bankId,
    input.at,
  )) {
    const paid = Math.min(vaultForCreditors, claim.cents);
    if (paid <= 0) continue;
    taxLines.push({
      partyId: TREASURY_PARTY_ID,
      tier: 'tax',
      claimId: claim.claimId,
      amountCents: paid,
    });
    vaultForCreditors -= paid;
  }
  const fundClaims: Record<string, number> = {
    ...(state.insurance[bank.bankId]?.subrogatedClaims ?? {}),
  };
  const remaining: Record<string, number> = { ...depositsByHolder(bank.ledger) };
  const payouts =
    input.pay && input.insurance !== undefined
      ? depositInsurancePayoutPlan(bank.ledger, input.insurance.coverageLimitCents)
      : [];
  for (const payout of payouts) {
    remaining[payout.holderId] = (remaining[payout.holderId] ?? 0) - payout.amountCents;
    fundClaims[payout.holderId] = (fundClaims[payout.holderId] ?? 0) + payout.amountCents;
  }
  const insiders = bankInsiders(projection, bank);
  const outside: Record<string, number> = {};
  const insiderClaims: Record<string, number> = {};
  for (const [holderId, amount] of Object.entries(remaining))
    if (amount > 0) (insiders.has(holderId) ? insiderClaims : outside)[holderId] = amount;
  const ordinary: Record<string, number> = {};
  for (const position of Object.values(bank.ledger.interbank))
    if (position.borrowerBankId === bank.bankId)
      ordinary[position.lenderBankId] =
        (ordinary[position.lenderBankId] ?? 0) + position.principalCents;
  const divided = bankPayoutWaterfall({
    reservesCents: vaultForCreditors,
    depositorClaims: outside,
    fundClaims,
    ordinaryClaims: ordinary,
    equityHolders: {},
    fundId: DEPOSIT_INSURANCE_FUND_PARTY_ID,
  });
  // Insiders' deposits come after every outside creditor, then the owners take the rest.
  const insiderPass = bankPayoutWaterfall({
    reservesCents: divided.waterfall.residualCents,
    depositorClaims: insiderClaims,
    fundClaims: {},
    ordinaryClaims: {},
    equityHolders: equityHoldersOf(projection, bank.bankId),
    fundId: DEPOSIT_INSURANCE_FUND_PARTY_ID,
  });
  const lines = [
    ...taxLines,
    ...divided.waterfall.lines.map((line) => ({
      partyId: line.creditorId,
      tier: line.tier === 'depositors' ? ('depositors' as const) : ('ordinary' as const),
      claimId: line.claimId,
      amountCents: line.amountCents,
    })),
    ...insiderPass.waterfall.lines.map((line) => ({
      partyId: line.creditorId,
      tier: 'depositors' as const,
      claimId: line.claimId,
      amountCents: line.amountCents,
    })),
    ...insiderPass.equityLines.map((line) => ({
      partyId: line.partyId,
      tier: 'equity' as const,
      claimId: `equity:${line.partyId}`,
      amountCents: line.amountCents,
    })),
  ];
  const payoutTotal = payouts.reduce((sum, payout) => sum + payout.amountCents, 0);
  if (payoutTotal === 0 && lines.length === 0 && input.closesCaseId === undefined) return false;
  const accountOf = (partyId: string) =>
    partyId === DEPOSIT_INSURANCE_FUND_PARTY_ID
      ? outsideAccount(DEPOSIT_INSURANCE_FUND_PARTY_ID)
      : commercialBankOf(projection, partyId) !== undefined
        ? reserveAccount(partyId)
        : partyAccount(projection, partyId);
  const payoutTransaction =
    centsTransaction(`${input.commandId}:insured-payout`, 'deposit-insurance-payout', [
      { account: outsideAccount(DEPOSIT_INSURANCE_FUND_PARTY_ID), cents: -payoutTotal },
      ...payouts.map((payout) => ({
        account: partyAccount(projection, payout.holderId),
        cents: payout.amountCents,
      })),
    ]) ?? noMoney(`${input.commandId}:insured-payout`, 'deposit-insurance-payout');
  const distributed = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const distributionTransaction = centsTransaction(
    `${input.commandId}:vault-division`,
    'bank-payout-liquidation',
    [
      { account: reserveAccount(bank.bankId), cents: -distributed },
      ...lines.map((line) => ({ account: accountOf(line.partyId), cents: line.amountCents })),
    ],
  );
  builder.push(
    'DepositInsurancePaid',
    {
      resolutionId: input.resolution.resolutionId,
      bankId: bank.bankId,
      payouts: payouts.map((payout) => ({ ...payout })),
      totalCents: payoutTotal,
      transaction: payoutTransaction,
      at: input.at,
      distribution: {
        priorityVersion: 'v2',
        lines,
        ...(distributionTransaction === undefined ? {} : { transaction: distributionTransaction }),
      },
      ...(input.closesCaseId === undefined ? {} : { closesCaseId: input.closesCaseId }),
    },
    input.at,
  );
  return true;
}

/**
 * The resolution cadence at `now`: an accepted resolution whose auction window ended without an
 * assumption is paid out and divided (one commit, the W3 case closed in it); a closed bank in
 * run-off whose vault refilled is divided again.
 */
export function bankResolutionCadenceFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: {
    readonly now: number;
    readonly commandId: string;
    readonly terms: BankResolutionTerms;
    readonly insurance?: DepositInsuranceTerms;
    readonly command: W3Command;
    readonly runOff: boolean;
  },
): number {
  let count = 0;
  const state = w4BankingStateOf(projection);
  for (const resolutionId of Object.keys(state.resolutions).sort()) {
    const resolution = state.resolutions[resolutionId]!;
    const bank = commercialBankOf(projection, resolution.bankId);
    if (bank === undefined) continue;
    if (resolution.status === 'filed') {
      const acceptedAt = bankResolutionAcceptedAt(projection, resolution);
      if (acceptedAt === undefined) continue;
      const windowEnd = acceptedAt + input.terms.auctionWindowDays * DAY_MS;
      const payoutAllowed = input.terms.tools.includes('payout-liquidation');
      if (!payoutAllowed || input.now < windowEnd) continue;
      const at = windowEnd;
      releaseCaseCustody(projection, builder, { ...input.command, issuedAt: at }, resolution);
      payoutAndDivide(projection, builder, {
        bank,
        resolution,
        ...(input.insurance === undefined ? {} : { insurance: input.insurance }),
        pay: true,
        at,
        commandId: `${input.commandId}:${resolutionId}`,
        closesCaseId: resolution.insolvencyCaseId!,
      });
      closeCaseFact(builder, resolution, at);
      count += 1;
    } else if (
      input.runOff &&
      resolution.status === 'paid-out' &&
      bank.status === 'closed' &&
      bank.reservesCents > 0
    ) {
      const pushed = payoutAndDivide(projection, builder, {
        bank,
        resolution,
        ...(input.insurance === undefined ? {} : { insurance: input.insurance }),
        pay: false,
        at: input.now,
        commandId: `${input.commandId}:${resolutionId}:run-off`,
      });
      if (pushed) count += 1;
    }
  }
  return count;
}

/** Deposits a closed bank still owes (its run-off claims), for reports. */
export function closedBankClaimsCents(bank: W4BankRecord): number {
  const totals = bankDepositTotals(bank.ledger);
  return totals.demandCents + totals.termCents;
}

/** The supervisor's month-end trigger for one bank against the outside regulator's lines. */
export function bankResolutionTriggerOfBank(
  bank: W4BankRecord,
  regulator: BankRegulatorTerms,
): BankResolutionTrigger | undefined {
  return bankResolutionTriggerOf({
    ledger: bank.ledger,
    reservesCents: bank.reservesCents,
    regulator,
  });
}
