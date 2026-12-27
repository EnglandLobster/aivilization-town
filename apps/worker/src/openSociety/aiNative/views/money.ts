import { entrustedLines } from '../../agreements/entrusted';
import { regularPayments } from '../../agreements/regularCharges';
import { computeActorCreditFacts } from '../../justiceCredit';
import { dailySums, ledgerMoneyViewsFor } from '../../ledger/ledger';
import { ledgerPartyName } from '../../ledger/partyName';
import { buildBankMortgageView, buildHouseholdLedgerSection } from '../../mortgage/view';
import { centsToYuan, formatTownTime } from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf, matchesText } from './shared';

/** Which bill a payment was: 水费, 电费. */
const utilityOf = (reason: string): string | undefined => {
  const [, carrier] = /^utility-bill:(.+)$/u.exec(reason) ?? [];
  return carrier === undefined ? undefined : `${carrier}费`;
};

export function queryBank(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const publicBank = w.publicBank;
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
      note: one.note ?? utilityOf(one.reason),
    }));
  const entrusted = entrustedLines(state, input.manifest, actorId);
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
    /** What goes out or comes in by itself, before it does. */
    regularPayments: regularPayments(state, input.manifest, actorId).map(
      ({ accountId, amountCents, nextAt, ...one }) => ({
        ...one,
        account: accountId.startsWith('enterprise:')
          ? accountId.slice('enterprise:'.length)
          : 'you',
        ...(amountCents === undefined ? {} : { amountYuan: centsToYuan(amountCents) }),
        nextAt: formatTownTime(nextAt, dayMs),
      }),
    ),
    entries,
    ...(entrusted.length === 0 ? {} : { goodsInOthersHands: entrusted }),
  };
}
