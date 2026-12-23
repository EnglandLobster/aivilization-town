/**
 * Executor of `bank_account`.
 */
import { readW4BankingState } from '@aivilization/world';
import { buildCreditRefusalForUnsecuredLoan } from '../../justiceCredit';
import { freshId } from '../../mechanicalArguments';
import { aiErr, type AiToolResult, centsToYuan, refusedFor, yuanToCents } from '../selfHeal';
import { resolveParty } from './civic';
import { type AiNativeCallFn, featureCall, type ToolInput, wrapResult } from './shared';

/** Basis points of a yearly percentage. */
const toBps = (percent: number): number => Math.round(percent * 100);

export function execBankAccount(
  input: ToolInput<'bank_account'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const amount = args.amount_yuan;
  switch (args.action) {
    case 'deposit':
      if (args.bank_id !== undefined) break;
      return wrapResult(call('world.deposit', { amount }), `存入 ${amount} 元`);
    case 'withdraw':
      if (args.bank_id !== undefined) break;
      return withdrawSavings(input, call);
    case 'borrow':
      return borrow(input, call);
    case 'repay': {
      if (args.bank_id !== undefined) break;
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
    default:
      break;
  }
  return useCommercialBank(input, call);
}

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

function borrow(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const { amount_yuan: amount, collateral_id: collateralRef } = input.args;
  if (collateralRef !== undefined)
    return input.hooks.onMortgageBorrow({
      actorId: input.actorId,
      collateralRef,
      principalCents: yuanToCents(amount)!,
      requestId: input.requestId,
    });
  return (
    buildCreditRefusalForUnsecuredLoan(input.state, input.actorId) ??
    wrapResult(call('world.borrow', { amount }), `向镇银行信用借款 ${amount} 元（无抵押）`)
  );
}

function useCommercialBank(input: ToolInput<'bank_account'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  const banks = Object.values(readW4BankingState(input.state.world)?.banks ?? {});
  const bank =
    args.bank_id === undefined
      ? banks.length === 1
        ? banks[0]
        : undefined
      : banks.find((entry) => entry.bankId === args.bank_id || entry.name === args.bank_id);
  if (bank === undefined)
    return aiErr(
      banks.length === 0
        ? 'no-commercial-bank'
        : args.bank_id === undefined
          ? 'bank-id-required'
          : 'bank-not-found',
      banks.length === 0
        ? `本镇没有商业银行，办不了「${args.action}」。`
        : args.bank_id === undefined
          ? '本镇不止一家商业银行，请说明是哪一家。'
          : `找不到商业银行「${args.bank_id}」。`,
      banks.length === 0
        ? '在镇银行存取借还不用填 bank_id，例如 bank_account(action="deposit", amount_yuan=<元>)。'
        : '从下方 candidates 选一个 ID 作为 bank_id 重试。',
      {
        candidates: banks.map((entry) => ({
          id: entry.bankId,
          name: entry.name,
          kind: 'bank',
          detail: entry.status,
        })),
      },
    );
  const bankId = bank.bankId;
  const amountCents = yuanToCents(args.amount_yuan);
  const run = (
    operation: string,
    payload: Readonly<Record<string, unknown>>,
    summary: string,
  ): AiToolResult =>
    wrapResult(featureCall(call, operation, { bankId, ...payload }), `${bank.name}：${summary}`);
  switch (args.action) {
    case 'open_account':
      return run('bank.account.open', {}, '开户');
    case 'deposit':
      return run('bank.deposit', { amountCents }, `存入 ${args.amount_yuan} 元`);
    case 'withdraw':
      return run('bank.withdraw', { amountCents }, `取出 ${args.amount_yuan} 元`);
    case 'transfer':
      return run(
        'bank.transfer',
        { toBankId: bankId, toAccountId: args.to_account_id, amountCents },
        `转账 ${args.amount_yuan} 元到 ${args.to_account_id}`,
      );
    case 'open_term':
      return run(
        'bank.term.open',
        { amountCents, termDays: args.term_days },
        `定期存入 ${args.amount_yuan} 元，${args.term_days} 天`,
      );
    case 'close_term':
      return run('bank.term.close', { termId: args.term_id }, `支取定期 ${args.term_id}`);
    case 'post_rate':
      return run(
        'bank.rates.post',
        { rates: [{ product: args.product, rateBps: toBps(args.rate_percent!) }] },
        `${args.product} 年利率挂牌 ${args.rate_percent}%`,
      );
    case 'offer_loan': {
      const borrower = resolveParty(input, args.to_person!);
      if (!borrower.ok) return borrower.err;
      return run(
        'bank.loan.offer',
        {
          borrowerId: borrower.id,
          principalCents: amountCents,
          rateBps: toBps(args.rate_percent!),
          termDays: args.term_days,
        },
        `向 ${borrower.name} 提供贷款 ${args.amount_yuan} 元，年利率 ${args.rate_percent}%，${args.term_days} 天`,
      );
    }
    case 'accept_loan':
      return run(
        'bank.loan.accept',
        { offerId: args.loan_offer_id },
        `接受贷款 ${args.loan_offer_id}`,
      );
    case 'repay':
      if (args.loan_id === undefined)
        return aiErr(
          'missing-argument',
          '还商业银行的贷款要说明是哪一笔 loan_id。',
          '贷款 ID 见 query_table(topic="bank", scope="mine")。',
        );
      return run(
        'bank.loan.repay',
        { loanId: args.loan_id, amountCents },
        `归还贷款 ${args.loan_id} ${args.amount_yuan} 元`,
      );
    case 'borrow':
    case 'escrow_lock':
    case 'escrow_release':
    case 'escrow_settle':
      throw new Error(`not-a-commercial-bank-action:${args.action}`);
  }
}
