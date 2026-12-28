import { entrustedLines } from '../../agreements/entrusted';
import { regularPayments } from '../../agreements/regularCharges';
import { computeActorCreditFacts } from '../../justiceCredit';
import { dailySums, ledgerMoneyViewsFor } from '../../ledger/ledger';
import { ledgerPartyName } from '../../ledger/partyName';
import { firmIdOfBorrower, outstandingLoanDebt } from '@aivilization/credit';
import { holdersOf } from '@aivilization/enterprise';
import { buildBankMortgageView, buildHouseholdLedgerSection } from '../../mortgage';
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
  const firmTerms = input.manifest.townDefinition?.credit.firm;
  const firmLoans = Object.values(w.bank?.loans ?? {})
    .filter((loan) => {
      const firmId = firmIdOfBorrower(loan.borrowerAgentId);
      if (firmId === undefined) return false;
      const firm = w.enterprises[firmId];
      if (firm === undefined) return false;
      return (
        holdersOf(firm).includes(actorId) ||
        firm.ownerAgentId === actorId ||
        loan.guarantorId === actorId
      );
    })
    .map((loan) => {
      const firmId = firmIdOfBorrower(loan.borrowerAgentId)!;
      const firm = w.enterprises[firmId]!;
      const g = loan.guarantorId;
      return {
        loanId: loan.loanId,
        firmId,
        firmName: firm.name,
        owedYuan: centsToYuan(Math.ceil(outstandingLoanDebt(loan))),
        principalYuan: centsToYuan(loan.principal),
        interestYuan: centsToYuan(loan.accruedInterest),
        annualRatePct: Math.round(loan.dailyInterestRate * 365 * 10000) / 100,
        termDays: loan.termDays,
        missedPayments: loan.missedPayments,
        status: loan.status,
        collateral: loan.collateral ?? null,
        guarantorId: g ?? null,
        liability:
          g === undefined
            ? '由店还；店还不上默认只到店的资产，合伙人的私人钱不自动承担'
            : '由店还；处置抵押后仍还不上时，未还清部分由担保人承担',
      };
    })
    .sort((a, b) => a.loanId.localeCompare(b.loanId, 'en'));
  const pct = (daily: number) => `${(daily * 365 * 100).toFixed(2)}% 年息`;
  const firmLoanTerms =
    firmTerms === undefined
      ? undefined
      : {
          规则说明: `底价由镇长定（当前底价年息 ${pct(publicBank?.terms.loanDailyInterestRate ?? input.policies.credit?.loanDailyInterestRate ?? 0)}）；申请前利率 = 底价加以下按账本事实定的加价，不打分。报价用 bank_account(action="quote", firm_id="<店>", amount_yuan=<元>)`,
          借款上限: {
            有抵押最高元: centsToYuan(firmTerms.maxLoanCents),
            无抵押最高元: centsToYuan(firmTerms.unsecuredMaxLoanCents),
            最多同时几笔: firmTerms.maxOpenLoans,
            期限天: firmTerms.termDays,
            最高抵押成数: firmTerms.maxLtvRatio,
          },
          无抵押加价年息: pct(firmTerms.unsecuredSpreadDailyRate),
          抵押成数加价: firmTerms.ltvSpreadSteps.map((step) => ({
            抵押成数不超过: step.maxLtv,
            加年息: pct(step.dailySpread),
          })),
          现有银行欠款加价: firmTerms.existingDebtSpreadSteps.map((step) => ({
            已有欠款至少元: centsToYuan(step.minExistingDebtCents),
            加年息: pct(step.dailySpread),
          })),
          有逾期加价年息: pct(firmTerms.delinquentSpreadDailyRate),
        };
  return {
    topic: 'bank',
    asOf: formatTownTime(w.clock.now, dayMs),
    myCashYuan: centsToYuan(w.agents[actorId]?.balance ?? 0),
    ...(firmLoanTerms === undefined ? {} : { firmLoanTerms }),
    firmLoans,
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
