/**
 * Executor of `court_case`.
 */
import { refusal } from '@aivilization/sim-core';
import { enterprisePartyId } from '@aivilization/world';
import { digest } from '../../journal';
import { findCaseEvidenceBetween, resolveDefendant } from '../../justiceCredit';
import type { CourtSale } from '../../mortgage/courtSale';
import { courtSaleText } from '../../mortgage/courtSaleWords';
import { readTime } from '../../units/humanUnits';
import {
  aiErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  explained,
  formatTownTime,
} from '../selfHeal';
import { type AiNativeCallFn, notUsedHere, type ToolInput, wrapResult } from './shared';

export function execCourtCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const { args } = input;
  switch (args.action) {
    case 'file':
      return fileCase(input, call);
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

/**
 * A suit over an agreement, one time of it or a debt, named by its number: a ruling then settles
 * that and nothing else. Against somebody by name, it is over what the claim says and no record.
 */
function fileCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const { state, manifest, actorId } = input;
  const against = input.args.against!.trim();
  const claim = input.args.text!;
  const dayMs = dayLengthOfState(state);
  const filed = (result: ReturnType<AiNativeCallFn>, over: string): AiToolResult => {
    const { answerBy, ...data } = (result.data ?? {}) as { readonly answerBy?: number };
    return wrapResult(
      { ...result, data },
      `立案了，告的是${over}。对方在 ${formatTownTime(answerBy ?? 0, dayMs)} 前可以答辩，答辩了或到了那时法官才判`,
    );
  };
  const { obligations = {}, agreements = {} } = state.agreements ?? {};
  if (obligations[against] !== undefined || agreements[against] !== undefined)
    return filed(call('cases.file', { ref: against, claim }), ` ${against} 这一件`);
  const defendant = resolveDefendant(state, manifest, against);
  if (!defendant.ok) return defendant.err;
  if (defendant.respondentId === actorId) return explained(refusal('case:against-yourself'), dayMs);
  const between = findCaseEvidenceBetween(
    state,
    actorId,
    defendant.respondentId,
    defendant.enterpriseIds,
  );
  const cite = [
    ...[...defendant.enterpriseIds].map(enterprisePartyId),
    ...between.wageClaims.map(({ claimId }) => `wage:${claimId}`),
  ];
  const result = filed(
    call('cases.file', {
      against: defendant.respondentId,
      cite:
        cite.length > 0 ? cite.slice(0, 20) : [`civil:${digest([actorId, claim]).slice(0, 10)}`],
      claim,
    }),
    `${defendant.displayName}，按你说的事由审，没有挂在哪份约定上`,
  );
  const records = [...between.agreements, ...between.obligations];
  return !result.ok || records.length === 0
    ? result
    : {
        ...result,
        effects: [
          ...(result.effects ?? []),
          `你们之间在办的有 ${records.slice(0, 8).join('、')}，这个案子都不动它们；要告的就是其中一件，先撤案，再把编号写进 against 重新起诉`,
        ],
      };
}

type Remedy = NonNullable<ToolInput<'court_case'>['args']['remedies']>[number];

/** What each remedy cannot do without, and what else it can say: the parties, where they are not the two of the case. */
const REMEDY_TERMS: Readonly<
  Record<Remedy['kind'], { readonly needs: readonly Term[]; readonly uses?: readonly Term[] }>
> = {
  dismiss: { needs: [] },
  foreclose: { needs: [] },
  sign: { needs: [] },
  order: { needs: ['text', 'due_time'], uses: ['from_id', 'to_id'] },
  discharge: { needs: ['obligation_id'] },
  fine: { needs: ['amount_yuan'], uses: ['from_id'] },
  transfer: { needs: ['amount_yuan'], uses: ['from_id', 'to_id'] },
  'judgment-obligation': { needs: ['amount_yuan', 'due_time'], uses: ['from_id', 'to_id'] },
};
type Term = Exclude<keyof Remedy, 'kind'>;

/** What is wrong with a remedy as it is written. */
function remedyAmiss(remedy: Remedy, index: number, now: number, dayMs: number) {
  const { needs, uses = [] } = REMEDY_TERMS[remedy.kind];
  const which = `remedies[${index}]（${remedy.kind}）`;
  const missing = needs.filter((term) => remedy[term] === undefined);
  const { due_time: due } = remedy;
  if (due !== undefined && readTime(due, now, dayMs) === undefined) missing.push('due_time');
  if (missing.length > 0)
    return aiErr(
      'missing-argument',
      `${which}需要 ${missing.join('、')}${missing.includes('due_time') ? '（日子写成 7 天后）' : ''}。`,
      '补齐后重试；判决还没有作出。',
    );
  return notUsedHere(
    remedy,
    (Object.keys(remedy) as (keyof Remedy)[]).filter(
      (term) => term !== 'kind' && ![...needs, ...uses].includes(term),
    ),
    which,
  );
}

/** A remedy in the court's own terms. */
function courtRemedy(
  { kind, amount_yuan: amount, due_time: due, text, obligation_id, from_id, to_id }: Remedy,
  parties: { readonly from: string; readonly to: string },
): Readonly<Record<string, unknown>> {
  const from = from_id ?? parties.from;
  const to = to_id ?? parties.to;
  switch (kind) {
    case 'dismiss':
    case 'foreclose':
    case 'sign':
      return { kind };
    case 'order':
      return { kind, from, to, text, due };
    case 'discharge':
      return { kind, obligation: obligation_id };
    case 'fine':
      return { kind, from, amount };
    case 'transfer':
      return { kind, from, to, amount };
    case 'judgment-obligation':
      return { kind, debtor: from, creditor: to, amount, due };
  }
}

function ruleCase(input: ToolInput<'court_case'>, call: AiNativeCallFn): AiToolResult {
  const caseId = input.args.case_id!;
  const now = input.state.world.clock.now;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const kase = input.state.agreements?.cases[caseId];
  if (kase === undefined) return explained(refusal('case:unknown'), dayMs);
  const parties = { from: kase.respondentId, to: kase.filerId };
  const remedies: Readonly<Record<string, unknown>>[] = [];
  for (const [index, remedy] of input.args.remedies!.entries()) {
    const amiss = remedyAmiss(remedy, index, now, dayMs);
    if (amiss !== undefined) return amiss;
    remedies.push(courtRemedy(remedy, parties));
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
  const { sale, signed, ...ruled } = (ruleRes.data ?? {}) as {
    readonly sale?: CourtSale;
    readonly signed?: string;
  };
  const effects = [
    ...(signed === undefined ? [] : [`约定 ${signed}`]),
    ...(sale === undefined ? [] : [courtSaleText(input.state, input.manifest, sale)]),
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
