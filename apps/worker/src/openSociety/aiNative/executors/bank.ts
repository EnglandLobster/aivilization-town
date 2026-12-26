import { buildCreditRefusalForUnsecuredLoan } from '../../justiceCredit';
import { freshId } from '../../mechanicalArguments';
import { aiErr, type AiToolResult, centsToYuan, refusedFor, yuanToCents } from '../selfHeal';
import { resolveParty } from './civic';
import { type AiNativeCallFn, type ToolInput, wrapResult } from './shared';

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
    case 'repay': {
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

function borrow(input: ToolInput<'bank_account'>, call: AiNativeCallFn, why: string): AiToolResult {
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
    wrapResult(call('world.borrow', { amount }), `向镇银行信用借款 ${amount} 元（无抵押）${why}`)
  );
}
