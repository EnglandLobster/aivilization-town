import { totalDeposits, type LoanRateBreakdownItem } from '@aivilization/credit';
import { firmLoanQuote, planFirmLoanWorldEvents } from '../../mortgage/firmLoans';
import { explainRefusal } from '../refusals';
import { FIRM_DECISION, type FirmDecision } from '../../enterprise/firmDecision';
import { signersFor } from '../../enterprise/firmDecisions';
import { buildCreditRefusalForUnsecuredLoan } from '../../justiceCredit';
import { freshId } from '../../mechanicalArguments';
import {
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  explained,
  refusedFor,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
  yuanToCents,
} from '../selfHeal';
import { decideOrOffer } from './firmHolders';
import { resolveParty } from './civic';
import { type AiNativeCallFn, notUsedHere, type ToolInput, wrapResult } from './shared';

export function execBankAccount(
  input: ToolInput<'bank_account'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const amount = args.amount_yuan;
  // The bank asks for no reason: it is the resident's own note, and stands in what they are told.
  const why = args.purpose === undefined ? '' : `；你说的用途：${args.purpose}（银行不看用途）`;
  switch (args.action) {
    case 'deposit':
      return wrapResult(call('world.deposit', { amount }), `存入 ${amount} 元${why}`);
    case 'withdraw':
      return withdrawSavings(input, call);
    case 'borrow':
      return borrow(input, call, why);
    case 'quote':
      return quoteLoan(input);
    case 'repay': {
      if (args.firm_id !== undefined) return repayFirmLoan(input, call);
      return input.hooks.onMortgageRepay({
        actorId: input.actorId,
        ...(args.loan_id === undefined ? {} : { loanId: args.loan_id }),
        amountCents: yuanToCents(amount)!,
        requestId: input.requestId,
      });
    }
    case 'escrow_lock': {
      const beneficiary = resolveParty(input, args.to_person!);
      if (!beneficiary.ok) return beneficiary.err;
      const escrowId = freshId('escrow', input.actorId, input.requestId);
      const locked = call('deposits.lock', {
        id: escrowId,
        amount,
        beneficiaryId: beneficiary.id,
        purpose: args.purpose ?? '押金',
      });
      return wrapResult(
        locked.ok ? { ...locked, data: { escrowId } } : locked,
        `托管押金 ${amount} 元，受益人 ${beneficiary.name}`,
      );
    }
    case 'escrow_release':
    case 'escrow_settle': {
      const escrow = input.state.world.residentCommerce?.deposits[args.escrow_id!];
      if (escrow === undefined)
        return aiErr(
          'escrow-not-found',
          `找不到托管押金「${args.escrow_id}」。`,
          '先调用 query_table(topic="bank", scope="mine") 核对押金 ID。',
        );
      const releases = args.action === 'escrow_release';
      return wrapResult(
        call(releases ? 'deposits.release' : 'deposits.settle', {
          id: escrow.id,
          expectedRevision: escrow.revision,
        }),
        releases ? `退还押金 ${escrow.id}` : `押金 ${escrow.id} 付给受益人`,
      );
    }
  }
}

const withWords = (result: AiToolResult, why: string): AiToolResult =>
  result.ok && why !== ''
    ? { ...result, effects: [...(result.effects ?? []), why.replace(/^；/u, '')] }
    : result;

function withdrawSavings(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const amount = input.args.amount_yuan;
  const result = call('world.withdraw', { amount });
  const firm = result.ok
    ? undefined
    : Object.values(input.state.world.enterprises)
        .filter(
          (e) => e.status === 'active' && e.ownerAgentId === input.actorId && e.balance >= 100,
        )
        .sort((a, b) => b.balance - a.balance)[0];
  return wrapResult(
    result,
    `取出 ${amount} 元`,
    firm === undefined || refusedFor(result, 'withdrawal-exceeds-deposit') === undefined
      ? undefined
      : `这里只能取你个人的存款。你的企业「${firm.name}」账上有 ${centsToYuan(firm.balance)} 元，要拿出来用 manage_enterprise(action="dividend", firm_id="${firm.enterpriseId}", amount_yuan=<元>)。`,
  );
}

function firmCollateralLabel(
  collateral:
    | {
        readonly kind: string;
        readonly commodity?: string;
        readonly propertyId?: string;
        readonly quantity?: number;
      }
    | undefined,
  collateralValueCents: number,
): string {
  if (collateral === undefined) return '无抵押（信用借款）';
  if (collateral.kind === 'property')
    return `抵押房产 ${collateral.propertyId}（估值 ${centsToYuan(collateralValueCents)} 元）`;
  if (collateral.kind === 'equipment')
    return `抵押店里设备（账面值 ${centsToYuan(collateralValueCents)} 元）`;
  return `抵押存货 ${collateral.commodity} ×${collateral.quantity}（估值 ${centsToYuan(collateralValueCents)} 元）`;
}

function breakdownWhy(
  items: readonly LoanRateBreakdownItem[],
  collateralValueCents: number,
): string {
  return items
    .map((item) => {
      const pct = (item.dailyRateAdd * 365 * 100).toFixed(2);
      switch (item.reason) {
        case 'base':
          return `底价年息 ${pct}%（镇长定的贷款底价折算）`;
        case 'unsecured':
          return `无抵押加年息 ${pct}%`;
        case 'collateral':
          return `有抵押（抵押物估值 ${centsToYuan(collateralValueCents)} 元、抵押成数 ${((item.basisValue ?? 0) * 100).toFixed(1)}%）加年息 ${pct}%`;
        case 'existing-debt':
          return `店现有银行欠款 ${centsToYuan(item.basisValue ?? 0)} 元，按公开档加年息 ${pct}%`;
        case 'delinquent':
          return (item.basisValue ?? 0) > 0
            ? `有贷款逾期未还够，加年息 ${pct}%`
            : `当前没有逾期贷款，逾期加项 0%`;
      }
    })
    .join('；');
}

function borrowFirm(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const found = resolveEnterprise(input.state, input.args.firm_id!);
  if (!found.ok) return found.err;
  const firm = input.state.world.enterprises[found.id]!;
  if (String(firm.ownerAgentId) !== input.actorId)
    return aiErr(
      'firm-borrow-manager-only',
      `店贷款要管店的负责人申请：「${firm.name}」现在由 ${residentNameOf(input.state, firm.ownerAgentId, input.manifest)} 管事。`,
      '让管事的合伙人来申请；合伙人签名会按约定的单人限额一起请。',
    );
  const principalCents = yuanToCents(input.args.amount_yuan)!;
  let guarantorId: string | undefined;
  if (input.args.guarantor_id !== undefined) {
    const person = resolveResident(input.state, input.args.guarantor_id, {
      manifest: input.manifest,
    });
    if (!person.ok) return person.err;
    guarantorId = person.id;
  }
  const preview = firmLoanQuote({
    state: input.state,
    manifest: input.manifest,
    policies: input.policies,
    firm,
    principalCents,
    ...(input.args.collateral_id === undefined ? {} : { collateralRef: input.args.collateral_id }),
    ...(input.args.collateral_quantity === undefined
      ? {}
      : { collateralQuantity: input.args.collateral_quantity }),
  });
  if (!preview.ok) return explained(preview.reason, dayLengthOfState(input.state));
  const decision: FirmDecision = {
    act: 'borrow',
    enterpriseId: firm.enterpriseId,
    cents: principalCents,
    ...(input.args.collateral_id === undefined ? {} : { collateralRef: input.args.collateral_id }),
    ...(input.args.collateral_quantity === undefined
      ? {}
      : { collateralQuantity: input.args.collateral_quantity }),
    ...(guarantorId === undefined ? {} : { guarantorId }),
  };
  const guarantorText =
    guarantorId === undefined
      ? '没有人另外担保：店还不上默认只到店的资产（现金、抵押物和店自己的清偿），合伙人私人钱不自动担'
      : `担保人 ${residentNameOf(input.state, guarantorId, input.manifest)} 须一起签：抵押物处置后仍还不上的欠款转由担保人承担`;
  const offerWords = `「${firm.name}」向镇银行借 ${centsToYuan(principalCents)} 元（年息约 ${(preview.dailyInterestRate * 365 * 100).toFixed(2)}%，${preview.termDays} 天期；${firmCollateralLabel(preview.collateral, preview.collateralValueCents)}）。${guarantorText}。利率为什么是这个：${breakdownWhy(preview.breakdown, preview.collateralValueCents)}`;
  return decideOrOffer(
    input,
    call,
    decision,
    offerWords,
    (data) =>
      `「${firm.name}」借到镇银行贷款 ${centsToYuan(Number(data.principalCents ?? principalCents))} 元（编号 ${String(data.loanId)}，年息约 ${(Number(data.dailyInterestRate ?? preview.dailyInterestRate) * 365 * 100).toFixed(2)}%，${String(data.termDays ?? preview.termDays)} 天期，钱已进店账）。${guarantorText}`,
  );
}

function repayFirmLoan(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const found = resolveEnterprise(input.state, input.args.firm_id!);
  if (!found.ok) return found.err;
  const firm = input.state.world.enterprises[found.id]!;
  const cents = yuanToCents(input.args.amount_yuan)!;
  const decision: FirmDecision = {
    act: 'loan_repay',
    enterpriseId: firm.enterpriseId,
    cents,
    ...(input.args.loan_id === undefined ? {} : { loanId: input.args.loan_id }),
  };
  return decideOrOffer(
    input,
    call,
    decision,
    `从「${firm.name}」店账还镇银行贷款 ${centsToYuan(cents)} 元（先还违约欠款和利息，再还本金）`,
    (data) =>
      `「${firm.name}」还款 ${centsToYuan(Number(data.paidCents ?? 0))} 元${Number(data.paidCents ?? 0) < cents ? `（你写的 ${centsToYuan(cents)} 元，多的没有动）` : ''}（其中利息 ${centsToYuan(Number(data.interestPaidCents ?? 0))} 元），还欠银行 ${centsToYuan(Number(data.remainingDebtCents ?? 0))} 元${data.status === 'repaid' ? '，这笔贷款已还清，抵押已解' : ''}`,
  );
}

function quoteLoan(input: ToolInput<'bank_account'>): AiToolResult {
  const { args } = input;
  if (args.firm_id === undefined) {
    const unused = notUsedHere(args, ['collateral_id'], '个人借款没有单独报价，都是底价');
    if (unused !== undefined) return unused;
    const bank = input.state.world.bank;
    const policy = input.policies.credit;
    const baseRate = policy?.loanDailyInterestRate ?? 0;
    const perDay = Math.round(yuanToCents(args.amount_yuan)! * baseRate);
    return aiOk(
      {
        loanDailyRate: baseRate,
        annualRatePct: Math.round(baseRate * 365 * 10000) / 100,
        reserveAvailableYuan:
          bank === undefined || policy === undefined
            ? 0
            : centsToYuan(
                Math.max(0, Math.floor(bank.balance - totalDeposits(bank) * policy.reserveRatio)),
              ),
        note: '个人信用借款与房产按揭见 query_table(topic="bank")；店借款报价加 firm_id。',
      },
      [
        `镇银行当前个人贷款底价日利率 ${(baseRate * 100).toFixed(4)}%：借 ${args.amount_yuan} 元，头一天利息约 ${centsToYuan(perDay)} 元。店的借款利率在底价上加抵押、欠款、逾期等公开条款；报价填 firm_id。`,
      ],
    );
  }
  const found = resolveEnterprise(input.state, args.firm_id);
  if (!found.ok) return found.err;
  const firm = input.state.world.enterprises[found.id]!;
  const principalCents = yuanToCents(args.amount_yuan)!;
  const preview = firmLoanQuote({
    state: input.state,
    manifest: input.manifest,
    policies: input.policies,
    firm,
    principalCents,
    ...(args.collateral_id === undefined ? {} : { collateralRef: args.collateral_id }),
    ...(args.collateral_quantity === undefined
      ? {}
      : { collateralQuantity: args.collateral_quantity }),
  });
  if (!preview.ok) return explained(preview.reason, dayLengthOfState(input.state));
  const dayMs = dayLengthOfState(input.state);
  const plan = planFirmLoanWorldEvents({
    state: input.state,
    manifest: input.manifest,
    policies: input.policies,
    firm,
    principalCents,
    ...(args.collateral_id === undefined ? {} : { collateralRef: args.collateral_id }),
    ...(args.collateral_quantity === undefined
      ? {}
      : { collateralQuantity: args.collateral_quantity }),
    requestId: `${input.requestId}:quote-check`,
    nextSequence: input.state.worldSequence + 1,
  });
  const decision = {
    act: 'borrow' as const,
    enterpriseId: firm.enterpriseId,
    cents: principalCents,
    ...(args.collateral_id === undefined ? {} : { collateralRef: args.collateral_id }),
    ...(args.collateral_quantity === undefined
      ? {}
      : { collateralQuantity: args.collateral_quantity }),
  };
  const signers = signersFor(input.state, input.actorId, decision);
  const annualPct = (preview.dailyInterestRate * 365 * 100).toFixed(2);
  const dailyDueApprox =
    principalCents / preview.termDays + principalCents * preview.dailyInterestRate;
  const blockReason = plan.ok ? null : explainRefusal(plan.reason, dayMs).message;
  const soloLimitText =
    firm.soloLimit === undefined ? '不设单人限额' : `单人限额 ${centsToYuan(firm.soloLimit)} 元`;
  const soloOk = Array.isArray(signers) && signers.length === 0;
  const applyLine =
    input.actorId !== firm.ownerAgentId
      ? `这家店现在由 ${residentNameOf(input.state, firm.ownerAgentId, input.manifest)} 管事，店贷款由那位负责人申请。`
      : soloOk
        ? `店由你管事（${soloLimitText}），这笔在你一个人能批的范围内；要借就用 action="borrow" 在同一银行工具填 firm_id 和 amount_yuan，钱进店账由店还。`
        : `店由你管事（${soloLimitText}），这笔超过限额或有约定限制，须其他相关人一起签才会放款，未签齐前不动钱。`;
  return aiOk(
    {
      firmId: firm.enterpriseId,
      firmName: firm.name,
      principalYuan: centsToYuan(principalCents),
      dailyInterestRate: preview.dailyInterestRate,
      annualRatePct: Number(annualPct),
      termDays: preview.termDays,
      collateral: preview.collateral ?? null,
      collateralValueYuan: centsToYuan(preview.collateralValueCents),
      lendableReserveYuan: centsToYuan(preview.lendableReserveCents),
      breakdown: preview.breakdown,
      dailyInstallmentApproxYuan: centsToYuan(Math.ceil(dailyDueApprox)),
      bankApprovesNow: plan.ok,
      bankBlockReason: blockReason,
    },
    [
      `「${firm.name}」借 ${centsToYuan(principalCents)} 元报价：年息约 ${annualPct}%（日利率 ${preview.dailyInterestRate}），期限 ${preview.termDays} 天，抵押情况：${firmCollateralLabel(preview.collateral, preview.collateralValueCents)}。`,
      `为什么是这个利率：${breakdownWhy(preview.breakdown, preview.collateralValueCents)}。`,
      `银行按准备金约束当前最多还能放出 ${centsToYuan(preview.lendableReserveCents)} 元；这笔金额现在${plan.ok ? '过得了银行额度与准备金关' : `过不了银行审批：${blockReason}`}，预计每天首期约还 ${centsToYuan(Math.ceil(dailyDueApprox))} 元（从店账扣）。${applyLine}`,
    ],
  );
}

function borrow(input: ToolInput<'bank_account'>, call: AiNativeCallFn, why: string): AiToolResult {
  const { amount_yuan: amount, collateral_id: collateralRef, firm_id: firmId } = input.args;
  if (firmId !== undefined) return withWords(borrowFirm(input, call), why);
  if (collateralRef !== undefined)
    return withWords(
      input.hooks.onMortgageBorrow({
        actorId: input.actorId,
        collateralRef,
        principalCents: yuanToCents(amount)!,
        requestId: input.requestId,
      }),
      why,
    );
  return (
    buildCreditRefusalForUnsecuredLoan(input.state, input.actorId) ??
    wrapResult(call('world.borrow', { amount }), `向镇银行信用借款 ${amount} 元（无抵押）${why}`)
  );
}
