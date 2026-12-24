/**
 * Executor of `court_case`.
 */
import { refusal } from '@aivilization/sim-core';
import { executePlainCaseFile } from '../../justiceCredit';
import type { forecloseMortgage } from '../../mortgage/arrears';
import { readTime } from '../../units/humanUnits';
import { aiErr, type AiToolResult, centsToYuan, dayLengthOfState, explained } from '../selfHeal';
import { type AiNativeCallFn, type ToolInput, wrapResult } from './shared';

export function execCourtCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  switch (args.action) {
    case 'file':
      return executePlainCaseFile({
        state: input.state,
        manifest: input.manifest,
        actorId: input.actorId,
        against: args.against!,
        ...(args.amount_yuan === undefined ? {} : { amountYuan: args.amount_yuan }),
        text: args.text!,
        call,
      });
    case 'answer':
      return wrapResult(
        call('cases.answer', { ref: args.case_id, text: args.text }),
        `已就案件 ${args.case_id} 答辩`,
      );
    case 'withdraw':
      return wrapResult(
        call('cases.withdraw', { ref: args.case_id }),
        `已撤回案件 ${args.case_id}`,
      );
    case 'rule':
      return ruleCase(input, call);
  }
}

type Remedy = NonNullable<ToolInput<'court_case'>['args']['remedies']>[number];

/** A remedy in the court's own terms, or the fields it still needs. */
function courtRemedy(
  remedy: Remedy,
  parties: { readonly from: string; readonly to: string },
  now: number,
  dayMs: number,
): { readonly remedy: Readonly<Record<string, unknown>> } | { readonly missing: string } {
  const { kind, amount_yuan: amount, due_time: due } = remedy;
  const from = remedy.from_id ?? parties.from;
  const to = remedy.to_id ?? parties.to;
  switch (kind) {
    case 'dismiss':
    case 'foreclose':
      return { remedy: { kind } };
    case 'discharge':
      return remedy.obligation_id === undefined
        ? { missing: 'obligation_id' }
        : { remedy: { kind, obligation: remedy.obligation_id } };
    case 'fine':
      return amount === undefined ? { missing: 'amount_yuan' } : { remedy: { kind, from, amount } };
    case 'transfer':
      return amount === undefined
        ? { missing: 'amount_yuan' }
        : { remedy: { kind, from, to, amount } };
    case 'judgment-obligation':
      return amount === undefined || due === undefined || readTime(due, now, dayMs) === undefined
        ? { missing: 'amount_yuan、due_time（如 7 天后）' }
        : { remedy: { kind, debtor: from, creditor: to, amount, due } };
  }
}

type House = ReturnType<typeof forecloseMortgage>['taken'];

function ruleCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const caseId = input.args.case_id!;
  const now = input.state.world.clock.now;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const kase = input.state.agreements?.cases[caseId];
  if (kase === undefined) return explained(refusal('case:unknown'), dayMs);
  const parties = { from: kase.respondentId, to: kase.filerId };
  const remedies: Readonly<Record<string, unknown>>[] = [];
  for (const [index, remedy] of input.args.remedies!.entries()) {
    const read = courtRemedy(remedy, parties, now, dayMs);
    if ('missing' in read)
      return aiErr(
        'missing-argument',
        `remedies[${index}]（${remedy.kind}）需要 ${read.missing}。`,
        '补齐后重试；判决还没有作出。',
      );
    remedies.push(read.remedy);
  }
  const ruleRes = call('cases.rule', { ref: caseId, text: input.args.text, remedies });
  if (!ruleRes.ok) return wrapResult(ruleRes);
  const enforcement = input.hooks.onAfterCaseRule({
    actorId: input.actorId,
    caseId,
    requestId: input.requestId,
  });
  const enforcementNote =
    enforcement === undefined
      ? undefined
      : `强制执行完成：追回 ${centsToYuan(enforcement.totalRecoveredCents)} 元` +
        `${enforcement.wageClaimedCents > 0 ? `（含欠薪结清 ${centsToYuan(enforcement.wageClaimedCents)} 元）` : ''}` +
        `${enforcement.enterpriseCashSeizedCents > 0 ? `（含扣划企业现金 ${centsToYuan(enforcement.enterpriseCashSeizedCents)} 元）` : ''}` +
        `${enforcement.inventoryValueSeizedCents > 0 ? `（含查封抵债库存折价 ${centsToYuan(enforcement.inventoryValueSeizedCents)} 元）` : ''}` +
        `${enforcement.remainingJudgmentDebtCents > 0 ? `；尚余失信欠款 ${centsToYuan(enforcement.remainingJudgmentDebtCents)} 元已登记入征信失信账` : '；判决已全部履行完毕'}`;
  const { houses = [], ...ruled } = (ruleRes.data ?? {}) as { readonly houses?: readonly House[] };
  const effects = [
    ...houses.map(
      (one) =>
        `${one.propertyId} 收归镇里，作价 ${one.worthYuan} 元抵掉房贷 ${one.debtYuan} 元，镇里付给银行 ${one.bankPaidYuan} 元` +
        (one.owedToOwnerYuan > 0
          ? `；多出来的 ${one.owedToOwnerYuan} 元归原房主，由镇里分期付`
          : ''),
    ),
    ...(enforcementNote === undefined ? [] : [enforcementNote]),
  ];
  const enrichedData =
    enforcement === undefined
      ? ruled
      : {
          ...ruled,
          enforcement: {
            wageClaimedYuan: centsToYuan(enforcement.wageClaimedCents),
            enterpriseCashSeizedYuan: centsToYuan(enforcement.enterpriseCashSeizedCents),
            inventoryValueSeizedYuan: centsToYuan(enforcement.inventoryValueSeizedCents),
            totalRecoveredYuan: centsToYuan(enforcement.totalRecoveredCents),
            remainingJudgmentDebtYuan: centsToYuan(enforcement.remainingJudgmentDebtCents),
            dishonestRegistered: enforcement.dishonestRegistered,
          },
        };
  return {
    ok: true,
    data: enrichedData,
    ...(effects.length === 0 ? {} : { effects }),
  };
}
