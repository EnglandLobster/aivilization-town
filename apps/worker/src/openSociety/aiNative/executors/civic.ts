/**
 * Executors of public life: `vote` and `civic_governance`.
 */
import { clip } from '../../agreements/obligationWords';
import { refusal } from '@aivilization/sim-core';
import { officeTitle } from '../../publicOfficesView';
import { officeRefusal } from '../../gen2/townVoice';
import {
  onStandingTerms,
  type PublicAction,
  type PublicOfficeBallot,
  type PublicPaymentRecipient,
  type PublicVote,
} from '@aivilization/governance';
import { householdVoting } from '../../gen2/townVoice';
import {
  decideTownBorrowStart,
  SUPERIOR_LENDER,
  TOWN_BANK_LENDER,
  totalDeposits,
} from '@aivilization/credit';
import {
  isPublicWorkProject,
  mayVote,
  parsePublicInfraTarget,
  publicServiceBalance,
  PUBLIC_INFRA_SPECS,
  townBorrowingList,
} from '@aivilization/world';
import { freshId } from '../../mechanicalArguments';
import { purseAfter, reliefTermsText } from '../../fiscal/publicPurse';
import { policyChange } from '../publicPolicies';
import {
  aiErr,
  aiOk,
  centsToYuan,
  type AiToolErr,
  type AiToolResult,
  dayLengthOfState,
  explained,
  formatTownTime,
  refusedFor,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
  yuanToCents,
} from '../selfHeal';
import {
  type AiNativeCallFn,
  featureCall,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

/** A resident or firm as the ID an institution records. */
export function resolveParty(
  input: ToolContext,
  ref: string,
):
  | {
      readonly ok: true;
      readonly kind: 'resident' | 'enterprise';
      readonly id: string;
      readonly name: string;
    }
  | { readonly ok: false; readonly err: AiToolErr } {
  const person = resolveResident(input.state, ref, { manifest: input.manifest });
  if (person.ok) return { ok: true, kind: 'resident', id: person.id, name: person.name };
  if (person.err.error === 'ambiguous-resident') return person;
  const firm = resolveEnterprise(input.state, ref);
  if (firm.ok) return { ok: true, kind: 'enterprise', id: firm.id, name: firm.name };
  return firm.err.error === 'ambiguous-enterprise' ? firm : person;
}

export function execCivicGovernance(
  input: ToolInput<'civic_governance'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { args } = input;
  const authority = input.state.world.publicGovernance?.authority;
  // A committed office act is what `petition_overturn` later names as `decision_id`.
  const done = (result: ReturnType<AiNativeCallFn>, summary: string): AiToolResult => {
    const id = (result.data as { readonly id?: unknown } | null | undefined)?.id;
    const act = typeof id === 'string' && authority?.offices?.seats[id] === undefined;
    return wrapResult(
      result.ok ? { ...result, data: act ? { decisionId: id } : null } : result,
      summary,
    );
  };
  switch (args.action) {
    case 'stand':
      return done(
        call('governance.stand', {
          office: args.office,
          statement: args.text ?? `竞选${officeTitle(args.office!)}`,
        }),
        `报名竞选${officeTitle(args.office!)}`,
      );
    case 'withdraw_candidacy': {
      const standing = standingFor(input, input.actorId).map((one) => one.office);
      const office = args.office ?? (standing.length === 1 ? standing[0] : undefined);
      if (office === undefined)
        return aiErr(
          'office-required',
          standing.length === 0 ? '你没有在竞选什么。' : '你两个职位都在竞选，要说退出哪一个。',
          standing.length === 0 ? '不用退出。' : 'office 填 mayor 或 judge。',
        );
      return done(
        call('governance.withdraw-candidacy', { office }),
        `退出${officeTitle(office)}竞选`,
      );
    }
    case 'object_bill': {
      const bill = billNamed(input, args.bill_id!);
      if (!bill.ok) return bill.err;
      return done(
        call('governance.object', {
          id: freshId('obj', input.actorId, input.requestId),
          proposalId: bill.bill.id,
          text: args.text,
        }),
        `对议案 ${bill.bill.id} 提出异议`,
      );
    }
    case 'propose_bill': {
      if (args.to_account !== undefined || args.amount_yuan !== undefined)
        return proposePayment(input, call);
      if (args.policy_key === undefined || args.policy_value === undefined)
        return aiErr(
          'missing-argument',
          '没有说要大家表决什么。',
          '改政策填 policy_key 和 policy_value；从镇库付一笔钱填 to_account 和 amount_yuan，text 写明为什么。',
        );
      const change = policyChange(input, args.policy_key, args.policy_value);
      if (!change.ok) return change.err;
      return proposeBill(
        input,
        call,
        change.action,
        billText(
          `把「${change.policy.name}」从 ${change.policy.value}${change.policy.unit} 改为 ${change.to}`,
          args.text,
        ),
      );
    }
    case 'propose_borrow':
      return proposeTownBorrow(input, call);
    case 'decree': {
      const change = policyChange(input, args.policy_key!, args.policy_value!);
      if (!change.ok) return change.err;
      const { policy, action } = change;
      const office = officeHeldFor(input, action.kind);
      if (office === undefined || policy.changedBy !== 'decree')
        return aiErr(
          'office-required',
          policy.changedBy === 'decree'
            ? `只有能管「${policy.name}」的现任公职人员可以直接颁布。`
            : `「${policy.name}」只能由居民投票修改。`,
          mayVote(input.state.world, input.actorId)
            ? `可以提交表决：civic_governance(action="propose_bill", policy_key="${policy.key}", policy_value="${args.policy_value}")。`
            : '有选举权的居民可以提交表决；你还没有，条件和你的进度见 query_table(topic="gov")。',
        );
      const told = `「${policy.name}」由 ${policy.value}${policy.unit} 改为 ${change.to}`;
      const acted = call('governance.act', { office, action, text: billText(told, args.text) });
      const at = takesEffectAt(input, acted);
      return done(
        acted,
        `颁布：${told}${costOf(input, action)}，${at === undefined ? '现在就' : `${at} 起`}生效`,
      );
    }
    case 'public_spend':
      return publicSpend(input, call);
    case 'petition_remove': {
      const officer = resolveResident(input.state, args.person_id!, { manifest: input.manifest });
      if (!officer.ok) return officer.err;
      const seat = Object.entries(authority?.offices?.seats ?? {}).find(
        ([, entry]) => entry.holder?.residentId === officer.id,
      );
      if (seat === undefined)
        return aiErr(
          'not-an-officer',
          `${officer.name} 现在没有担任公职。`,
          '现任公职人员见 query_table(topic="gov")。',
        );
      return proposeBill(
        input,
        call,
        { kind: 'remove-officer', officeId: seat[0], holderId: officer.id, reason: args.text! },
        `罢免 ${officer.name}：${args.text}`,
      );
    }
    case 'petition_overturn': {
      const id = args.decision_id!;
      const decision = authority?.proposals[id] ?? authority?.offices?.acts[id];
      if (decision === undefined)
        return aiErr(
          'decision-not-found',
          `找不到决定「${id}」。`,
          '已生效的议案和公职决定见 query_table(topic="gov")。',
        );
      return proposeBill(
        input,
        call,
        {
          kind: 'invalidate-decision',
          proposalId: id,
          expectedRevision: decision.revision,
          reason: args.text!,
        },
        `撤销决定 ${id}：${args.text}`,
      );
    }
  }
}

/** What it does comes first, in the town's own words; why, in theirs. */
const billText = (what: string, why: string | undefined): string =>
  why === undefined ? what : `${what}：${why}`;

/** When what an office did takes effect, where that is not at once. */
function takesEffectAt(input: ToolContext, acted: ReturnType<AiNativeCallFn>): string | undefined {
  const at = (acted.data as { readonly effectiveAt?: number } | null | undefined)?.effectiveAt;
  return at === undefined
    ? undefined
    : formatTownTime(at, input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state));
}

/** What a change of relief costs the town, said when it is made. */
function costOf(input: ToolContext, action: PublicAction): string {
  if (action.kind !== 'set-relief') return '';
  // In cents, as the town keeps it.
  const amount = yuanToCents(action.terms.amount, { allowZero: true })!;
  const asked = { ...action, terms: { ...action.terms, amount } };
  // With what is announced and on its way already: two decrees of one morning are one relief.
  const acts = input.state.world.publicGovernance?.authority.offices?.acts ?? {};
  const announced = Object.values(acts)
    .filter((act) => act.status === 'pending-notice' && act.action.kind === 'set-relief')
    .reduce<PublicAction>(
      (whole, act) => onStandingTerms(act.action, { revision: 0, action: whole }),
      { kind: 'set-relief', expectedRevision: 0, terms: asked.terms },
    );
  const whole = onStandingTerms(asked, { revision: 0, action: announced });
  return whole.kind === 'set-relief' ? `（${reliefTermsText(input.state, whole.terms)}）` : '';
}

/** The office the resident holds that may issue this kind of action. */
function officeHeldFor(input: ToolContext, kind: PublicAction['kind']): string | undefined {
  const offices = input.state.world.publicGovernance?.authority.offices;
  return offices?.offices.find(
    (office) =>
      (office.actions as readonly string[]).includes(kind) &&
      offices.seats[office.id]?.holder?.residentId === input.actorId,
  )?.id;
}

type Office = 'mayor' | 'judge';

/** The elections somebody stands in now, by their ID or name, with what they say for themselves. */
function standingFor(input: ToolContext, who?: string) {
  const seats = input.state.world.publicGovernance?.authority.offices?.seats ?? {};
  return (['mayor', 'judge'] satisfies Office[]).flatMap((office) =>
    Object.values(seats[office]?.candidates ?? {})
      .sort((a, b) => a.order - b.order || a.residentId.localeCompare(b.residentId, 'en'))
      .map(({ residentId: id, statement }) => ({
        office,
        id,
        name: residentNameOf(input.state, id, input.manifest),
        statement,
      }))
      .filter(({ id, name }) => who === undefined || id === who || name === who),
  );
}

export function execVote(input: ToolInput<'vote'>, call: AiNativeCallFn): AiToolResult {
  const { candidate_id: candidate, bill_id: billId, choice } = input.args;
  if (candidate === undefined && billId === undefined)
    return aiErr(
      'missing-argument',
      '没有说投什么：选人填 candidate_id，表决议案填 bill_id 和 choice。',
      '候选人和正在表决的议案见 query_table(topic="gov")。',
    );
  if (candidate !== undefined) return voteForPerson(input, call, candidate);
  const found = billNamed(input, billId!);
  if (!found.ok) return found.err;
  const { bill } = found;
  const before = homeVote(input, bill.votes);
  const changed =
    before === undefined || before.choice === choice
      ? ''
      : `（原来是${voteText(input, before)}，一家一票）`;
  return wrapResult(
    call('governance.vote', { id: bill.id, expectedRevision: bill.revision, choice }),
    `你家对议案 ${bill.id} 投了${CHOICE_WORDS[choice!]}${changed}`,
  );
}

const CHOICE_WORDS = { yes: '赞成', no: '反对', abstain: '弃权' } as const;
type HomeVote = PublicVote | PublicOfficeBallot;
/** The one vote of somebody's household, whoever of them cast it. */
export function homeVote<V extends HomeVote>(
  { state, manifest, actorId }: Pick<ToolContext, 'state' | 'manifest' | 'actorId'>,
  votes: Readonly<Record<string, V>>,
): V | undefined {
  const voter = householdVoting(state, manifest).voterOf(actorId);
  return voter === undefined ? undefined : votes[voter];
}
/** What it was, and who of the household cast it, where that was not the one who reads it. */
export function voteText(
  { state, manifest, actorId }: Pick<ToolContext, 'state' | 'manifest' | 'actorId'>,
  vote: HomeVote,
): string {
  const by = vote.castBy ?? ('actorId' in vote ? vote.actorId : vote.voterId);
  const what =
    'choice' in vote
      ? CHOICE_WORDS[vote.choice]
      : residentNameOf(state, vote.candidateId, manifest);
  return `${by === actorId ? '你' : residentNameOf(state, by, manifest)}投的${what}`;
}

function billNamed(input: ToolContext, named: string) {
  const proposals = input.state.world.publicGovernance?.authority.proposals ?? {};
  const bill = proposals[named.replace(/^proposal:/u, '')];
  if (bill !== undefined) return { ok: true as const, bill };
  const voting = Object.values(proposals).filter((one) => one.status === 'voting');
  return {
    ok: false as const,
    err: aiErr(
      'bill-not-found',
      `找不到议案「${named}」。`,
      voting.length > 0
        ? '从下方正在表决的议案里选一个 ID 作为 bill_id。'
        : '现在没有正在表决的议案。选人投票用 vote(candidate_id="<候选人ID>")。',
      // What the bill says is its author's own wording.
      {
        candidates: voting.map((p) => ({
          id: p.id,
          name: `「${clip(p.text, 40)}」`,
          kind: 'bill',
        })),
      },
    ),
  };
}

/** The office is the one the person stands for; only somebody who stands for both needs it said. */
function voteForPerson(
  input: ToolInput<'vote'>,
  call: AiNativeCallFn,
  wanted: string,
): AiToolResult {
  const matches = standingFor(input, wanted).filter(
    ({ office }) => input.args.office === undefined || office === input.args.office,
  );
  const [chosen] = matches;
  // Who may not vote hears that first, not how to stand or whom to pick.
  if (!mayVote(input.state.world, input.actorId))
    return wrapResult(
      call('governance.elect', { office: chosen?.office ?? 'mayor', candidate: wanted }),
    );
  if (chosen === undefined || matches.length > 1) {
    const all = standingFor(input);
    return aiErr(
      chosen === undefined ? 'candidate-not-found' : 'ambiguous-candidate',
      all.length === 0
        ? '现在没有人参选。'
        : chosen === undefined
          ? `「${wanted}」没有参选。`
          : `${chosen.name} 不止参选一个职位，或有人同名。`,
      all.length === 0
        ? officeRefusal(input.state, input.actorId) === undefined
          ? '想参选就调用 civic_governance(action="stand", office="mayor")。'
          : '要等有人报名才能投。'
        : '从下方候选人里选一个 ID 作为 candidate_id；同一人参选两个职位的，再填 office。',
      {
        candidates: all.map(({ id, name, office, statement }) => ({
          id,
          name,
          kind: 'candidate',
          detail: `竞选${officeTitle(office)}（office="${office}"）：${statement}`,
        })),
      },
    );
  }
  const { office, id, name } = chosen;
  const ballots = input.state.world.publicGovernance?.authority.offices?.seats[office]?.ballots;
  const before = homeVote(input, ballots ?? {});
  const cast = call('governance.elect', { office, candidate: id });
  // A household has one vote: somebody at home may have cast it already.
  if (refusedFor(cast, 'public-office-ballot-unchanged') !== undefined)
    return aiOk({ already: 'same-vote' }, [
      `你家的${officeTitle(office)}票已经投给 ${name}（${id}），一家一票，不用再投`,
    ]);
  const changed = before === undefined ? '' : `（原来是${voteText(input, before)}，一家一票）`;
  return wrapResult(cast, `你家的${officeTitle(office)}票投给 ${name}（${id}）${changed}`);
}

/** Puts a complete action to the residents' vote; counting and carrying it out are automatic. */
function proposeBill(
  input: ToolInput<'civic_governance'>,
  call: AiNativeCallFn,
  action: PublicAction,
  text: string,
): AiToolResult {
  const authority = input.state.world.publicGovernance?.authority;
  const now = input.state.world.clock.now;
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const votingMs = Math.min(
    Math.max(dayMs, authority?.procedure.minimumVotingMs ?? 0),
    authority?.procedure.maximumVotingMs ?? dayMs,
  );
  const closesAt = now + votingMs;
  const billId = freshId('bill', input.actorId, input.requestId);
  const proposed = call('governance.propose', {
    id: billId,
    text,
    action,
    closesAt,
    expectedProcedureRevision: authority?.procedureRevision ?? 0,
  });
  return wrapResult(
    proposed.ok ? { ...proposed, data: { billId } } : proposed,
    `议案已提交表决，${formatTownTime(closesAt, dayMs)} 截止；通过后自动生效${costOf(input, action)}`,
  );
}

function publicSpend(input: ToolInput<'civic_governance'>, call: AiNativeCallFn): AiToolResult {
  const target = input.args.to_account!;
  const amountYuan = input.args.amount_yuan!;
  const text = input.args.text;
  const infraTarget = parsePublicInfraTarget(target);
  if (infraTarget !== undefined) {
    // A construction loan for this public work pays from its ring-fenced project fund first.
    const matchingLoan = townBorrowingList(input.state.world).find(
      (loan) =>
        loan.project === infraTarget &&
        publicServiceBalance(input.state.world, loan.projectFundService) > 0,
    );
    return input.hooks.onPublicInfraUpgrade({
      actorId: input.actorId,
      target,
      maxBudgetCents: yuanToCents(amountYuan)!,
      ...(matchingLoan === undefined ? {} : { projectLoanId: matchingLoan.loanId }),
      ...(text === undefined ? {} : { note: text }),
      requestId: input.requestId,
    });
  }
  const gov = input.state.world.publicGovernance;
  const offices = gov?.authority.offices;
  const payOffices = offices?.offices.filter((o) => o.actions.includes('pay')) ?? [];
  if (gov?.authority.grant.payments === undefined || payOffices.length === 0)
    return aiErr(
      'public-spend-not-available',
      '本镇没有能动用公款的公职。',
      '想让镇上出钱，可以用 civic_governance(action="propose_bill", …) 改救济等政策。',
    );
  const office = officeHeldFor(input, 'pay') ?? payOffices[0]!.id;
  const purpose = (text ?? '公共财政拨款').slice(0, 500);
  const paid = publicPayment(input, target, amountYuan, purpose);
  if (!paid.ok) return paid.err;
  const acted = call('governance.act', { office, action: paid.action, text: purpose });
  const at = takesEffectAt(input, acted);
  return wrapResult(
    acted,
    `从镇库拨款 ${amountYuan} 元给 ${paid.name}（${purpose}）${at === undefined ? '' : `，已公布，约 ${at} 付到（一天拨出的不能超过镇库的一成，大笔要先公布）`}；${purseAfter(input.state, { onceCents: yuanToCents(amountYuan)! })}`,
  );
}

/** Money out of the treasury to somebody, as an office or the residents decide on it. */
function publicPayment(input: ToolContext, target: string, amountYuan: number, purpose: string) {
  const services = input.state.world.publicBudget?.serviceBalances ?? {};
  const party = Object.hasOwn(services, target) ? undefined : resolveParty(input, target);
  if (party?.ok === false) return party;
  const recipient: PublicPaymentRecipient =
    party === undefined ? { kind: 'budget', service: target } : { kind: party.kind, id: party.id };
  const action = {
    kind: 'pay',
    source: { kind: 'treasury' },
    recipient,
    amount: amountYuan,
    purpose,
  } satisfies PublicAction;
  return { ok: true as const, name: party?.name ?? target, action };
}

/** Mayor proposes a public-work loan; residents' ballot approves or rejects it. */
function proposeTownBorrow(
  input: ToolInput<'civic_governance'>,
  call: AiNativeCallFn,
): AiToolResult {
  const mayorId =
    input.state.world.publicGovernance?.authority.offices?.seats.mayor?.holder?.residentId;
  if (mayorId !== input.actorId)
    return explained(refusal('public-office-holder-required'), dayLengthOfState(input.state));
  const definitionTerms = input.manifest.townDefinition?.credit.publicBorrowing;
  const policy = input.policies.credit;
  if (definitionTerms === undefined || policy === undefined)
    return aiErr(
      'bank-unavailable',
      '本镇没有开启镇银行公共借款条款。',
      '见 query_table(topic="bank")。',
    );
  const targetId = parsePublicInfraTarget(input.args.project);
  const lenderKind = input.args.lender ?? TOWN_BANK_LENDER;
  const principalCents = yuanToCents(input.args.amount_yuan)!;
  const monthlyPaymentCents = yuanToCents(input.args.monthly_payment_yuan)!;
  const repaymentSource = input.args.text!.trim();
  if (repaymentSource.length === 0)
    return aiErr(
      'missing-argument',
      '没写靠什么还这笔借款。',
      'text 写明还款来源（如镇库税收或专项收入）。',
    );
  const project = targetId ?? input.args.project!;
  const pre = decideTownBorrowStart({
    loanId: `preview:${input.requestId}`,
    lenderKind,
    project,
    principalCents,
    monthlyPaymentCents,
    repaymentSource,
    purpose: repaymentSource,
    at: input.state.world.clock.now,
    bankBalanceCents: input.state.world.bank?.balance ?? 0,
    totalDepositsCents:
      input.state.world.bank === undefined ? 0 : totalDeposits(input.state.world.bank),
    reserveRatio: policy.reserveRatio,
    policyDailyInterestRate: policy.loanDailyInterestRate,
    terms: definitionTerms,
    validProject: isPublicWorkProject,
  });
  if (pre.status === 'rejected') return explained(pre.reason, dayLengthOfState(input.state));
  const b = pre.borrowing;
  const spec = PUBLIC_INFRA_SPECS[b.project as keyof typeof PUBLIC_INFRA_SPECS];
  const lenderLabel =
    lenderKind === 'residents'
      ? '居民公开发债（自愿认购，前半月发售，满一个月按认购比例偿付）'
      : lenderKind === SUPERIOR_LENDER
        ? '上级政府'
        : '镇银行';
  const annualPct = (b.dailyInterestRate * 365 * 100).toFixed(2);
  const text = `镇长提案：向${lenderLabel}借款 ${centsToYuan(b.principalCents)} 元，专修「${spec?.label ?? b.project}」（${b.project}），年息约 ${annualPct}%，每月从镇库还 ${centsToYuan(b.monthlyPaymentCents)} 元，预计 ${b.termMonths} 个月还清；还款来源：${repaymentSource}。本金只进本工程专户、专款专用，不能拿来发工资或救济；到期镇库付不出即记公开违约。`;
  const action: PublicAction = {
    kind: 'town-borrow',
    lenderKind,
    project: b.project,
    amountCents: b.principalCents,
    monthlyPaymentCents: b.monthlyPaymentCents,
    termMonths: b.termMonths,
    dailyInterestRate: b.dailyInterestRate,
    repaymentSource,
  };
  const proposed = proposeBill(input, call, action, text);
  return proposed.ok
    ? { ...proposed, effects: [...(proposed.effects ?? []), `表决的是：${text}`] }
    : proposed;
}

/** The residents pay by vote what no office may: whoever holds one is paid back this way too. */
function proposePayment(input: ToolInput<'civic_governance'>, call: AiNativeCallFn): AiToolResult {
  const { to_account: target, amount_yuan: amountYuan, text } = input.args;
  if (target === undefined || amountYuan === undefined || text === undefined)
    return aiErr(
      'missing-argument',
      '请大家表决从镇库付钱，要说清付给谁、多少、为什么。',
      'to_account、amount_yuan 和 text 都要填。',
    );
  const paid = publicPayment(input, target, amountYuan, text.slice(0, 500));
  return paid.ok
    ? proposeBill(input, call, paid.action, `从镇库付 ${amountYuan} 元给 ${paid.name}：${text}`)
    : paid.err;
}
