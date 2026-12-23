/**
 * The `bank` and `ledger` tables.
 */
import { readW4BankingState } from '@aivilization/world';
import { computeActorCreditFacts } from '../../justiceCredit';
import { dailySums, ledgerMoneyViewsFor } from '../../ledger/ledger';
import { ledgerPartyName } from '../../ledger/partyName';
import { buildBankMortgageView, buildHouseholdLedgerSection } from '../../mortgage/view';
import { centsToYuan, formatTownTime } from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf, matchesText } from './shared';

export function queryBank(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const publicBank = w.publicBank;
  const w4 = readW4BankingState(w);

  const commercialBanks = Object.values(w4?.banks ?? {})
    .filter(
      (b) =>
        args.filter === undefined ||
        matchesText(b.bankId, args.filter) ||
        matchesText(b.name, args.filter),
    )
    .map((bank) => ({
      bankId: bank.bankId,
      name: bank.name,
      status: bank.status,
      rates: bank.rates,
      myAccounts: Object.values(bank.ledger.deposits)
        .filter((acc) => acc.holderId === actorId)
        .map((acc) => ({
          accountId: acc.accountId,
          balanceYuan: centsToYuan(acc.balanceCents),
        })),
      myTermDeposits: Object.values(bank.ledger.termDeposits)
        .filter((t) => t.holderId === actorId)
        .map((t) => ({
          termId: t.termId,
          principalYuan: centsToYuan(t.principalCents),
          rateBps: t.rateBps,
          maturesAt: formatTownTime(t.maturesAt, dayMs),
        })),
      myLoans: Object.values(bank.ledger.loans)
        .filter((l) => l.borrowerId === actorId)
        .map((l) => ({
          loanId: l.loanId,
          principalYuan: centsToYuan(l.principalCents),
          outstandingYuan: centsToYuan(l.outstandingCents),
          rateBps: l.rateBps,
          maturesAt: formatTownTime(l.maturesAt, dayMs),
        })),
      myOffers: Object.values(bank.offers)
        .filter((o) => o.borrowerId === actorId && o.status === 'open')
        .map((o) => ({
          offerId: o.offerId,
          principalYuan: centsToYuan(o.principalCents),
          rateBps: o.rateBps,
          termDays: o.termDays,
        })),
    }));

  const myDeposit = w.bank?.deposits[actorId] ?? 0;
  const bankMortgage = buildBankMortgageView({
    state,
    manifest: input.manifest,
    policies: input.policies,
    actorId,
  });
  const creditRecord = computeActorCreditFacts(state, actorId);
  const counterpartyCreditRecord =
    args.filter !== undefined && args.filter !== actorId && w.agents[args.filter] !== undefined
      ? computeActorCreditFacts(state, args.filter)
      : undefined;
  return {
    topic: 'bank',
    asOf: formatTownTime(w.clock.now, dayMs),
    myCashYuan: centsToYuan(w.agents[actorId]?.balance ?? 0),
    creditRecord,
    unsecuredLoanBlockedByJudgmentDebt: creditRecord.hasDishonestRecord,
    ...(counterpartyCreditRecord === undefined ? {} : { counterpartyCreditRecord }),
    townBank:
      publicBank === undefined
        ? null
        : {
            depositDailyRate: publicBank.terms.depositDailyInterestRate,
            loanDailyRate: publicBank.terms.loanDailyInterestRate,
            myDepositYuan: centsToYuan(myDeposit),
            myLoanYuan: bankMortgage.myLoanYuan,
            maxLoanYuan: bankMortgage.maxLoanYuan,
            reserveAvailableYuan: bankMortgage.reserveAvailableYuan,
            loans: bankMortgage.loans,
          },
    mortgagePlans: bankMortgage.mortgagePlans,
    commercialBanks,
  };
}

export function queryLedger(input: AiQueryInput) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const myBalanceYuan = centsToYuan(w.agents[actorId]?.balance ?? 0);
  const myFirms = Object.values(w.enterprises)
    .filter((e) => e.ownerAgentId === actorId)
    .map((e) => ({
      enterpriseId: e.enterpriseId,
      name: e.name,
      cashYuan: centsToYuan(e.balance),
    }));
  // What others pay each other is theirs: these are the resident's own payments and their firms'.
  const entries = dailySums(ledgerMoneyViewsFor(state, actorId), dayMs)
    .slice(-100)
    .map((one) => ({
      at: formatTownTime(one.at, dayMs),
      account: one.accountId.startsWith('enterprise:')
        ? one.accountId.slice('enterprise:'.length)
        : 'you',
      amountYuan: centsToYuan(one.direction === 'in' ? one.amountCents : -one.amountCents),
      with: ledgerPartyName(state, input.manifest, one.counterparty),
      purpose: one.purposeLabel,
      ref: one.ref,
      note: one.note,
    }));
  const household = buildHouseholdLedgerSection({
    state,
    manifest: input.manifest,
    policies: input.policies,
    actorId,
  });
  return {
    topic: 'ledger',
    asOf: formatTownTime(w.clock.now, dayMs),
    myBalanceYuan,
    myFirms,
    household,
    treasuryYuan: centsToYuan(w.treasury ?? 0),
    entries,
  };
}
