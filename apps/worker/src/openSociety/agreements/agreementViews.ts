/**
 * What a resident reads of the agreements context: the brief's "waiting for you" lines (the
 * addressed-request read model, `pendingRequestsFor`), the list and one record in full. Lines are
 * short Chinese sentences with the record's short id as the handle; amounts in 元, times as
 * "第 N 天 HH:MM" (the human-units port). Only the parties (and a case's judge) see a record.
 */
import { acceptRefusal } from '../lifeCourseV2/legalCapacity';
import {
  recurringPaymentsOf,
  respondToAgreement,
  securityFor,
  type Agreement,
  type AgreementLeg,
  type AgreementsState,
  type Case,
  type Obligation,
} from '@aivilization/agreements';
import { parseEnterprisePartyId, permitsOf, w3PropertyStateOf } from '@aivilization/world';
import type { TownDefinition, WorldCommandPolicies } from '@aivilization/world';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { holdsOffice } from '../property/context';
import { ToolRefusal } from '../arguments';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText, yuanText } from '../units/humanUnits';
import { agreementRulesOf, caseJudgeOf, dayLengthOf, partyIdsFor } from './agreementPolicy';
import { settleLegs } from './settlement';
import { performAgreedAct } from './actPort';
import { townDefinitionOf } from '../townDefinition';
import { sameShift } from '../routines/routineSpec';
import { renqingPendingLines } from '../renqing/renqingViews';

type Names = (id: string) => string;
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function namesOf(state: OpenSocietyState, manifest: OpenSocietyManifest): Names {
  // Name and ID, as the dossier writes people: a name alone was taken for another resident's.
  return (id) => {
    const entId = parseEnterprisePartyId(id);
    if (entId !== undefined) {
      const ent = state.world.enterprises[entId];
      return ent !== undefined ? `${ent.name}（${id}）` : id;
    }
    if (id === PUBLIC_CREDITOR) return '镇公共账户（public）';
    const firm = state.world.enterprises[id];
    if (firm !== undefined) return `${firm.name}（${id}）`;
    const display = residentIdentity(state, manifest, id)?.displayName;
    return display === undefined || display === id ? id : `${display}（${id}）`;
  };
}

/** One leg from the viewer's side: "你付 500 元", "对方第 33 天 18:00 前还你 520 元". */
export function legLine(leg: AgreementLeg, viewer: string, name: Names, day: number): string {
  if (leg.kind === 'act') return `办理：${clip(leg.summary, 60)}`;
  const who = leg.from === viewer ? '你' : name(leg.from);
  const whom = leg.to === viewer ? '你' : name(leg.to);
  if (leg.kind === 'habit') return `${who}从此按习惯：${clip(leg.summary, 60)}`;
  if (leg.kind === 'employ')
    return `${who}雇${whom}在${name(leg.enterpriseId)}做${leg.occupation}，日薪 ${yuanText(leg.dailyCents)}（按上工时长算，店里有钱当天付），每 ${Math.round(leg.everyMs / day)} 天镇上把欠的工钱结清，干到 ${timeText(leg.until, day)}`;
  if (leg.kind === 'pledge')
    return `${who}以${leg.asset.kind === 'goods' ? `${leg.asset.commodity} ${leg.asset.quantity}` : `房产 ${leg.asset.propertyId}`}作押给${whom}（违约后${whom}可收走抵债）`;
  if (leg.kind === 'pay-every') {
    const every = Math.round(leg.everyMs / day);
    const end =
      leg.until !== undefined && leg.count !== undefined
        ? `，到 ${timeText(leg.until, day)} 为止或共 ${leg.count} 次（先到者为准）`
        : leg.until !== undefined
          ? `，到 ${timeText(leg.until, day)} 为止`
          : leg.count !== undefined
            ? `，共 ${leg.count} 次`
            : '，直到约定结束';
    return `${who}从 ${timeText(leg.start, day)} 起每 ${every} 天付给${whom} ${yuanText(leg.amountCents)}${end}`;
  }
  const when = leg.due === undefined ? '当场' : `${timeText(leg.due, day)} 前`;
  if (leg.kind === 'pay') return `${who}${when}付给${whom} ${yuanText(leg.amountCents)}`;
  if (leg.kind === 'deliver') return `${who}${when}交给${whom} ${leg.commodity} ${leg.quantity}`;
  return `${who}${when}为${whom}做到「${clip(leg.text, 40)}」`;
}

function obligationWhat(o: Obligation, name: Names = (id) => id): string {
  return o.content.kind === 'money'
    ? yuanText(o.content.amountCents)
    : o.content.kind === 'goods'
      ? `${o.content.commodity} ${o.content.quantity}`
      : o.content.kind === 'wages'
        ? `${name(o.content.enterpriseId)}欠下的工钱`
        : `「${clip(o.content.text, 40)}」`;
}

const SOON_DAYS = 3;

/**
 * The exact shapes a resident can write for `appeal` (cases.*): shared by refusals and menu
 * lines so the judge's options and the resident's filing words never drift from the parser.
 */
export const COURT_REMEDY_SHAPES = [
  '{"kind":"dismiss"}',
  '{"kind":"transfer","from":"付款人ID","to":"收款人ID","amount":"50 元"}',
  '{"kind":"fine","from":"被罚人ID","amount":"50 元"}',
  '{"kind":"judgment-obligation","debtor":"债务人ID","creditor":"债权人ID","amount":"50 元","due":"3 天后"}',
  '{"kind":"discharge","obligation":"义务ID"}',
  '{"kind":"share-transfer","property":"房产ID","from":"转出人ID","to":"转入人ID","amount":"50 元"}',
] as const;
export const APPEAL_USAGE_TEXT =
  'appeal 正确写法：file {"ref":"A12.2","text":"发生了什么、要法官怎么判"}（没有约定时 file {"against":"居民ID","cite":["凭证/事实ID"],"text":"…"}）；answer {"ref":"C3","text":"答辩"}；rule {"ref":"C3","text":"理由","remedies":[{"kind":"dismiss"}]}；withdraw {"ref":"C3"}。file/answer/rule 都要写 text；remedies 要 1-6 项，每项选一种：' +
  COURT_REMEDY_SHAPES.join('；') +
  '。案号/约定号/义务号从【待你回应】或 政务 App 菜单行里取。';

export type CourtCaseHint = {
  readonly ref: string;
  readonly filerId: string;
  readonly filer: string;
  readonly respondentId: string;
  readonly respondent: string;
  readonly subject: string;
  readonly claim: string;
  readonly answered: boolean;
  readonly role: 'filer' | 'respondent' | 'judge';
  readonly canRule: boolean;
};
export type CourtFileOption = {
  readonly ref: string;
  readonly kind: 'obligation';
  readonly debtorId: string;
  readonly debtor: string;
  readonly what: string;
  readonly status: 'defaulted' | 'overdue';
  readonly dueAt: number;
};
/** The court facts one resident may act on now, with the short refs to name in appeal. */
export type CourtFacts = {
  readonly judgeId?: string;
  readonly canRule: readonly CourtCaseHint[];
  readonly waitingAnswer: readonly CourtCaseHint[];
  readonly yourOpenCases: readonly CourtCaseHint[];
  readonly fileOptions: readonly CourtFileOption[];
};

/**
 * What this resident's court docket shows: the pending cases they may rule or answer, the open
 * cases they are party to, and the debts owed to them that are due/defaulted and not yet under an
 * open case. Only the case's parties and its judge see it; only the creditor sees a debt as theirs
 * to sue on. Read-only; nothing here files, answers or rules by itself.
 */
export function courtFactsFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
): CourtFacts | undefined {
  const s = state.agreements;
  if (s === undefined) return undefined;
  const name = namesOf(state, manifest);
  const now = state.world.clock.now;
  const hint = (c: Case): CourtCaseHint => ({
    ref: c.id,
    filerId: c.filerId,
    filer: name(c.filerId),
    respondentId: c.respondentId,
    respondent: name(c.respondentId),
    subject: subjectText(c.subject),
    claim: c.claim,
    answered: c.answer !== undefined,
    role: c.filerId === actorId ? 'filer' : c.respondentId === actorId ? 'respondent' : 'judge',
    canRule: caseJudgeOf(state.world, c) === actorId,
  });
  const open = s.openCases
    .map((id) => s.cases[id])
    .filter((c): c is Case => c !== undefined && c.status === 'open');
  const yourOpenCases = open
    .filter(
      (c) =>
        c.filerId === actorId ||
        c.respondentId === actorId ||
        caseJudgeOf(state.world, c) === actorId,
    )
    .map(hint);
  const canRule = yourOpenCases.filter((c) => c.canRule);
  const waitingAnswer = yourOpenCases.filter((c) => c.role === 'respondent' && !c.answered);
  const underOpenCase = new Set(
    open.flatMap((c) => (c.subject.kind === 'obligation' ? [c.subject.id] : [])),
  );
  const fileOptions: CourtFileOption[] = Object.values(s.obligations)
    .filter(
      (o) =>
        o.creditorId === actorId &&
        (o.status === 'defaulted' || (o.status === 'open' && o.dueAt <= now)) &&
        !underOpenCase.has(o.id),
    )
    .sort(
      (a, b) =>
        Number(b.status === 'defaulted') - Number(a.status === 'defaulted') ||
        a.dueAt - b.dueAt ||
        a.id.localeCompare(b.id, 'en'),
    )
    .map((o) => ({
      ref: o.id,
      kind: 'obligation' as const,
      debtorId: o.debtorId,
      debtor: name(o.debtorId),
      what: obligationWhat(o, name),
      status: o.status === 'defaulted' ? ('defaulted' as const) : ('overdue' as const),
      dueAt: o.dueAt,
    }));
  const offices = state.world.publicGovernance?.authority.offices;
  const judgeOffice = offices?.offices.find((o) => o.actions.includes('rule-case'));
  const judgeId =
    judgeOffice === undefined ? undefined : offices?.seats[judgeOffice.id]?.holder?.residentId;
  return {
    ...(judgeId === undefined ? {} : { judgeId }),
    canRule,
    waitingAnswer,
    yourOpenCases,
    fileOptions,
  };
}

/**
 * What the clock does with an obligation when it falls due, from the debtor's or creditor's side
 * (agreements-v1: a money or goods obligation settles at its due instant when it can). Said
 * wherever a resident sees one: live run 2's only repeated payment was an accepted wage paid by
 * the town at its due time and then given three more times by a debtor who did not know.
 */
export function dueText(o: Obligation, viewer: string, name: Names, day: number): string {
  const due = timeText(o.dueAt, day);
  if (o.content.kind === 'deed') return '';
  const what = obligationWhat(o, name);
  if (o.content.kind === 'wages')
    return o.debtorId === viewer
      ? `${due} 是发薪日：镇上从${name(o.content.enterpriseId)}的现金里把欠${name(o.creditorId)}的工钱结清；店里钱不够就在宽限期里再试，过了宽限期记欠薪违约（对方可以讨薪、起诉）`
      : `${due} 是发薪日：镇上从${name(o.content.enterpriseId)}的现金里把欠你的工钱结清；结不清过了宽限期记欠薪违约，你可以在 职场 讨薪，或起诉`;
  if (o.debtorId === viewer)
    return o.content.kind === 'money'
      ? `${due} 到期时镇上自动从你账上付 ${what} 给${name(o.creditorId)}，不用再给；钱不够就在宽限期里再试，过了宽限期记违约。想提前还用 respond pay`
      : `${due} 到期你们在同一处时自动交给${name(o.creditorId)} ${what}，不用再给`;
  return o.content.kind === 'money'
    ? `${due} 到期时镇上自动从${name(o.debtorId)}账上付你 ${what}`
    : `${due} 到期你们在同一处时${name(o.debtorId)}自动交给你 ${what}`;
}

/** Lines for the obligations an accepted agreement opened, as each party will see them settle. */
export function openedObligationLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  events: readonly {
    readonly type: string;
    readonly change?: string;
    readonly obligation?: Obligation;
  }[],
  viewer: string,
): readonly string[] {
  const name = namesOf(state, manifest);
  const day = dayLengthOf(policies);
  return events.flatMap((event) =>
    event.type === 'ObligationChanged' &&
    event.change === 'created' &&
    event.obligation !== undefined &&
    event.obligation.content.kind !== 'deed'
      ? [`${event.obligation.id}：${dueText(event.obligation, viewer, name, day)}`]
      : [],
  );
}

/**
 * Why an agreement's `employ` leg cannot currently be accepted (full roster or applicant already
 * employed): lets menus omit broken accept handles and tell employers to decline instead of
 * retrying `employ:join-refused` in a loop (live-run-10: 33/45 refusals).
 */
export function employAcceptBlockedReason(
  state: OpenSocietyState,
  legs: readonly AgreementLeg[],
): string | undefined {
  for (const leg of legs) {
    if (leg.kind !== 'employ') continue;
    const firm = state.world.enterprises[leg.enterpriseId];
    if (firm === undefined || firm.status !== 'active') return '该企业已关闭，无法录用';
    if (firm.employeeAgentIds.length >= firm.maxEmployees)
      return `${firm.name}人手已满（${firm.employeeAgentIds.length}/${firm.maxEmployees}），无法再录用`;
    const worker = state.world.agents[leg.to];
    if (worker !== undefined && worker.job !== null)
      return `对方已有工作（${worker.job}），无法再录用`;
  }
  return undefined;
}

const acceptReasonText = (reason: string): string => {
  if (reason.includes('busy with sleep')) return '对方正在睡觉，没法当面交货';
  if (reason.includes('busy with labor')) return '对方正在上班，没法当面交货';
  if (reason.includes('busy with travel')) return '对方正在路上，没法当面交货';
  if (reason.includes('busy with production')) return '对方正在忙生产，没法当面交货';
  if (reason.includes('co-located')) return '你们不在同一处，没法当面交货';
  if (reason.startsWith('insufficient '))
    return `对方手上的货不够（${reason.slice('insufficient '.length)}）`;
  return reason;
};

const acceptBlockedFromRefusal = (error: ToolRefusal): string => {
  const data = error.data ?? {};
  if (error.reason === 'goods-not-handed-over') {
    const raw = typeof data.reason === 'string' ? data.reason : '';
    return raw === '' ? '现在没法当面交货' : acceptReasonText(raw);
  }
  if (error.reason === 'routine-overlap') {
    const other = data.other as { leaveAt?: string; workUntil?: string } | undefined;
    const hours =
      other?.leaveAt && other.workUntil ? `（${other.leaveAt}-${other.workUntil}）` : '';
    return `你已有一份时间重叠的上班习惯${hours}，答应会冲突`;
  }
  if (error.reason === 'routine-spec-incomplete') {
    const missing = Array.isArray(data.missing) ? data.missing.map(String).join('、') : '';
    return missing === ''
      ? '这项习惯的条件不全，答应也办不成'
      : `这项排班的条件不全（缺 ${missing}），答应也办不成`;
  }
  if (error.reason === 'routine-limit') {
    const max = typeof data.maxRoutines === 'number' ? `（最多 ${data.maxRoutines} 条）` : '';
    return `你的习惯数已到上限${max}，先停用或取消一条再答应`;
  }
  if (error.reason === 'habit-limit') {
    const max = typeof data.maxHabits === 'number' ? `（最多 ${data.maxHabits} 条）` : '';
    return `你的习惯数已到上限${max}，先停用或取消一条再答应`;
  }
  if (error.reason === 'not-enough-money' || error.reason === 'insufficient-balance')
    return '你手头的钱不够当场付清';
  const reason = typeof data.reason === 'string' ? data.reason : error.reason;
  return `现在答应办不成（${acceptReasonText(reason)}）`;
};

/**
 * Why accepting this open offer addressed to `actorId` would be refused right now, in the
 * resident's words — computed with the same pure decision and settlement check that `respond`
 * runs, so menus and the brief never offer an accept handle that can only fail. `undefined` means
 * accepting now is possible (settlement commits nothing here).
 */
export function agreementAcceptBlockedReason(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly agreement: Agreement;
}): string | undefined {
  const { state, manifest, policies, actorId, agreement } = input;
  const s = state.agreements;
  if (s === undefined || agreement.counterpartyId !== actorId || agreement.status !== 'open')
    return undefined;
  if (agreement.expiresAt <= state.world.clock.now) return '这份提议已经过期';
  if (acceptRefusal(state, actorId, agreement.legs) !== undefined) return undefined;
  const employBlocked = employAcceptBlockedReason(state, agreement.legs);
  if (employBlocked !== undefined) return employBlocked;
  const definition = townDefinitionOf(manifest);
  const decision = respondToAgreement({
    state: s,
    rules: agreementRulesOf(definition, policies),
    agreementId: agreement.id,
    actorId,
    accept: true,
    at: state.world.clock.now,
  });
  if (!decision.ok) return undefined;
  if (decision.immediate.length === 0) return undefined;
  try {
    settleLegs({
      state,
      manifest,
      legs: decision.immediate,
      agreementId: agreement.id,
      proposerId: agreement.proposerId,
      counterpartyId: agreement.counterpartyId,
      requestId: `preview:${agreement.id}`,
      ports: {
        policies,
        performAct: (act) => performAgreedAct({ ...act, manifest, definition }),
      },
      before: { agreementEvents: decision.events },
      agreementLegs: agreement.legs,
    });
    return undefined;
  } catch (error) {
    if (error instanceof ToolRefusal) return acceptBlockedFromRefusal(error);
    throw error;
  }
}

/**
 * Everything waiting for this resident's own answer, oldest first: offers to them, debts due soon
 * or defaulted, deeds owed to them that fell due (to confirm), cases against them or before them.
 */
export function pendingRequestLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
): string[] {
  const s = state.agreements;
  if (s === undefined) return [];
  const name = namesOf(state, manifest);
  const day = dayLengthOf(policies);
  const now = state.world.clock.now;
  const lines: string[] = [];
  for (const id of s.openAgreements) {
    const a = s.agreements[id]!;
    if (a.counterpartyId !== actorId) continue;
    // What they cannot sign is not theirs to answer (the same check their acceptance meets).
    if (acceptRefusal(state, actorId, a.legs) !== undefined) continue;
    if (a.status !== 'open' || a.expiresAt <= now) continue;
    // A shift the resident already keeps is said as such: answering it changes nothing.
    const kept = (state.residents[actorId]?.routines ?? []).filter((r) => r.status === 'active');
    const same = a.legs.some(
      (leg) =>
        leg.kind === 'habit' &&
        leg.from === actorId &&
        kept.some((routine) => sameShift(routine.spec, leg.spec)),
    );
    const blocked = agreementAcceptBlockedReason({
      state,
      manifest,
      policies,
      actorId,
      agreement: a,
    });
    lines.push(
      `[${a.id}] ${name(a.proposerId)}提议「${clip(a.text, 50)}」：${a.legs
        .map((leg) => legLine(leg, actorId, name, day))
        .join(
          '；',
        )}${same ? '（你已经按这个班上工，答应了照旧，不会多出一条）' : ''}${blocked === undefined ? '' : `（现在先别答应：${blocked}）`}。${timeText(a.expiresAt, day)}前答复（${blocked === undefined ? '答应/拒绝/还价' : '拒绝/还价；等能办成再答应'}）`,
    );
  }
  for (const id of s.openObligations) {
    const o = s.obligations[id]!;
    if (o.debtorId === actorId && o.content.kind !== 'deed') {
      if (o.status === 'defaulted')
        lines.push(
          `[${o.id}] 你欠${name(o.creditorId)} ${obligationWhat(o, name)}，已违约（${timeText(o.dueAt, day)}到期）`,
        );
      else if (o.dueAt - now <= SOON_DAYS * day)
        lines.push(
          `[${o.id}] 你欠${name(o.creditorId)} ${obligationWhat(o, name)}：${dueText(o, actorId, name, day)}`,
        );
    } else if (o.creditorId === actorId) {
      if (o.status === 'defaulted')
        lines.push(
          `[${o.id}] ${name(o.debtorId)}欠你 ${obligationWhat(o, name)}，已违约（可起诉：appeal {"action":"file","ref":"${o.id}","text":"发生了什么、要法官怎么判"}；也可宽限、豁免、转让${securityFor(s, o.id) === undefined ? '' : '或收走押品抵债'}）`,
        );
      else if (o.content.kind === 'deed' && o.dueAt <= now)
        lines.push(
          `[${o.id}] ${name(o.debtorId)}答应为你做到${obligationWhat(o, name)}，已到期：做到了就确认，没做到可起诉 appeal {"action":"file","ref":"${o.id}","text":"…"}`,
        );
    }
  }
  for (const id of s.openCases) {
    const c = s.cases[id]!;
    if (c.respondentId === actorId && c.answer === undefined)
      lines.push(
        `[${c.id}] ${name(c.filerId)}就 ${subjectText(c.subject)} 起诉你：「${clip(c.claim, 50)}」，可以答辩 appeal {"action":"answer","ref":"${c.id}","text":"…"}`,
      );
    else if (caseJudgeOf(state.world, c) === actorId)
      lines.push(
        `[${c.id}] 可以判了，请你裁决：${name(c.filerId)}诉${name(c.respondentId)}（${subjectText(c.subject)}）——appeal {"action":"rule","ref":"${c.id}","text":"理由","remedies":[{"kind":"dismiss"}]}（remedies 1-6 项，可选 dismiss/transfer/fine/judgment-obligation/discharge/share-transfer，字段见 appeal 说明）`,
      );
  }
  lines.push(...renqingPendingLines(state, manifest, actorId));
  lines.push(...permitLines(state, manifest, actorId, name));
  return lines;
}

/**
 * Development permits are decided by the competent office, not signed as an agreement, so they
 * would wait unseen: the office-holder reads each application here, and the builder reads that
 * theirs was granted (the next step is in 组织) or refused.
 */
function permitLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  name: Names,
): string[] {
  const terms = manifest.townDefinition?.w3?.permits;
  if (terms === undefined) return [];
  const w = state.world;
  const decides = holdsOffice(w, actorId, terms.authorityOfficeIds);
  const used = w3PropertyStateOf(w).construction?.usedPermits ?? {};
  const lines: string[] = [];
  for (const permit of Object.values(permitsOf(w)).sort((a, b) =>
    a.permitId.localeCompare(b.permitId, 'en'),
  )) {
    if (permit.status === 'applied' && decides && permit.applicantId !== actorId)
      lines.push(
        `[${permit.permitId}] ${name(permit.applicantId)}申请在 ${permit.parcelId} 盖 ${permit.floorAreaSqm}㎡ 的房，等你批（政务 App：批准或驳回开发许可）`,
      );
    else if (
      permit.status === 'granted' &&
      permit.applicantId === actorId &&
      used[permit.permitId] === undefined
    )
      lines.push(
        `[${permit.permitId}] 你在 ${permit.parcelId} 的开发许可已批准：备齐建材后到 组织 App「开工盖房」，竣工后领产权、搬进去住（缺什么料，组织 App 里那一行会写）`,
      );
  }
  return lines;
}

/** The brief's `pendingRequests` block (`{lines, total}`), or undefined when nothing waits. */
export function pendingRequestsFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
): { readonly lines: readonly string[]; readonly total: number } | undefined {
  const lines = pendingRequestLines(state, manifest, policies, actorId);
  return lines.length === 0 ? undefined : { lines, total: lines.length };
}

const mine = (state: OpenSocietyState, s: AgreementsState, actorId: string) => ({
  agreements: Object.values(s.agreements).filter(
    (a) => a.proposerId === actorId || a.counterpartyId === actorId,
  ),
  obligations: Object.values(s.obligations).filter(
    (o) => o.debtorId === actorId || o.creditorId === actorId,
  ),
  cases: Object.values(s.cases).filter(
    (c) =>
      c.filerId === actorId ||
      c.respondentId === actorId ||
      caseJudgeOf(state.world, c) === actorId,
  ),
});

function agreementView(a: Agreement, viewer: string, name: Names, day: number) {
  return {
    ref: a.id,
    with: name(a.proposerId === viewer ? a.counterpartyId : a.proposerId),
    youProposed: a.proposerId === viewer,
    text: a.text,
    legs: a.legs.map((leg) => legLine(leg, viewer, name, day)),
    status: a.status,
    proposed: timeText(a.proposedAt, day),
    ...(a.status === 'open' ? { answerBy: timeText(a.expiresAt, day) } : {}),
    ...(a.arbitratorId === undefined ? {} : { arbitrator: name(a.arbitratorId) }),
    ...(a.counterOf === undefined ? {} : { counters: a.counterOf }),
    ...(a.counteredBy === undefined ? {} : { counteredBy: a.counteredBy }),
  };
}
function obligationView(o: Obligation, viewer: string, name: Names, day: number) {
  return {
    ref: o.id,
    owes: o.debtorId === viewer ? '你' : name(o.debtorId),
    to: o.creditorId === viewer ? '你' : name(o.creditorId),
    what: obligationWhat(o, name),
    due: timeText(o.dueAt, day),
    status: o.status,
    ...(o.status === 'open' && o.content.kind !== 'deed'
      ? { settles: dueText(o, viewer, name, day) }
      : {}),
    ...(o.defaultedAt === undefined ? {} : { defaulted: timeText(o.defaultedAt, day) }),
    ...(o.assignedFrom === undefined ? {} : { assignedFrom: o.assignedFrom.map(name) }),
  };
}
/** What a case is about, as a resident reads it. */
function subjectText(subject: Case['subject']): string {
  return subject.kind === 'wrong' ? `一件事（${subject.refs.join('、')}）` : subject.id;
}

function caseView(c: Case, name: Names, day: number, judgeNow: string | undefined) {
  return {
    ref: c.id,
    filer: name(c.filerId),
    respondent: name(c.respondentId),
    judge:
      c.status !== 'open'
        ? name(c.judgeId ?? '')
        : judgeNow === undefined
          ? '镇上法官的位子眼下空着，选出法官后审理'
          : name(judgeNow),
    judgeKind: c.judgeKind === 'arbitrator' ? '约定的仲裁人' : '镇上的法官',
    about: subjectText(c.subject),
    claim: c.claim,
    ...(c.answer === undefined ? {} : { answer: c.answer }),
    status: c.status,
    filed: timeText(c.filedAt, day),
    ...(c.ruling === undefined
      ? {}
      : {
          ruling: {
            text: c.ruling.text,
            remedies: c.ruling.remedies,
            at: timeText(c.ruling.at, day),
          },
        }),
  };
}

export function listFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  definition: Pick<TownDefinition, 'gen2'>,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  actorId: string,
) {
  const s = state.agreements;
  if (s === undefined) throw new ToolRefusal('agreements-not-enabled');
  const name = namesOf(state, manifest);
  const day = dayLengthOf(policies);
  const own = mine(state, s, actorId);
  const seen = new Set<string>();
  const recurring = partyIdsFor(state, actorId)
    .flatMap((partyId) => recurringPaymentsOf(s, partyId))
    .filter((fact) => {
      const key = `${fact.agreementId}:${fact.legIndex}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        a.nextDue - b.nextDue ||
        a.agreementId.localeCompare(b.agreementId, 'en') ||
        a.legIndex - b.legIndex,
    );
  const open = <T extends { status: string }>(list: T[], keep: (x: T) => boolean) =>
    list.filter(keep).reverse();
  return {
    agreements: open(own.agreements, (a) => a.status === 'open').map((a) =>
      agreementView(a, actorId, name, day),
    ),
    obligations: open(own.obligations, (o) => o.status === 'open' || o.status === 'defaulted').map(
      (o) => obligationView(o, actorId, name, day),
    ),
    cases: open(own.cases, (c) => c.status === 'open').map((c) =>
      caseView(c, name, day, caseJudgeOf(state.world, c)),
    ),
    ...(recurring.length === 0
      ? {}
      : {
          recurringPayments: recurring.map((fact) => ({
            agreement: fact.agreementId,
            pays: fact.from === actorId ? 'you' : name(fact.from),
            to: fact.to === actorId ? 'you' : name(fact.to),
            amount: yuanText(fact.amountCents),
            everyDays: Math.round(fact.everyMs / day),
            nextDue: timeText(fact.nextDue, day),
            remaining: fact.remaining ?? 'open-ended',
            ...(fact.nextObligationId === undefined ? {} : { obligation: fact.nextObligationId }),
          })),
        }),
    templates: (definition.gen2?.agreements?.templates ?? []).map((t) => ({
      template: t.id,
      label: t.label,
      description: t.description,
      values: Object.fromEntries(t.parameters.map((p) => [p.name, p.label])),
      example: t.example,
    })),
  };
}

export function describeRecord(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: Pick<WorldCommandPolicies, 'calendar'>,
  actorId: string,
  ref: string,
) {
  const s = state.agreements;
  if (s === undefined) throw new ToolRefusal('agreements-not-enabled');
  const name = namesOf(state, manifest);
  const day = dayLengthOf(policies);
  const a = s.agreements[ref];
  if (a !== undefined && (a.proposerId === actorId || a.counterpartyId === actorId))
    return {
      ...agreementView(a, actorId, name, day),
      obligations: Object.values(s.obligations)
        .filter((o) => o.source.kind === 'agreement' && o.source.id === a.id)
        .map((o) => obligationView(o, actorId, name, day)),
    };
  const o = s.obligations[ref];
  if (o !== undefined && (o.debtorId === actorId || o.creditorId === actorId))
    return obligationView(o, actorId, name, day);
  const c = s.cases[ref];
  if (
    c !== undefined &&
    (c.filerId === actorId || c.respondentId === actorId || caseJudgeOf(state.world, c) === actorId)
  ) {
    const subject =
      c.subject.kind === 'wrong'
        ? undefined
        : c.subject.kind === 'agreement'
          ? s.agreements[c.subject.id]
          : s.obligations[c.subject.id];
    return {
      ...caseView(c, name, day, caseJudgeOf(state.world, c)),
      // The judge reads the record as written: the agreement's words and legs, the obligation, or
      // for a wrong the rights and facts the filer cited.
      record:
        c.subject.kind === 'wrong'
          ? { cited: c.subject.refs }
          : subject === undefined
            ? null
            : 'legs' in subject
              ? agreementView(subject, c.filerId, name, day)
              : obligationView(subject, c.filerId, name, day),
    };
  }
  throw new ToolRefusal('agreement:unknown-or-not-yours');
}
