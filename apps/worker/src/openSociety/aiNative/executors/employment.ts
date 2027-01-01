/**
 * Executor of `job_employment`: both sides of a job, whoever begins.
 */
import {
  hiredAs,
  isDelegatedManager,
  type JobPostingWords,
  netOpenJobSlots,
  postingSays,
  unpaidEarnedCents,
} from '@aivilization/enterprise';
import { refusal } from '@aivilization/sim-core';
import {
  enterpriseWorkRoom,
  hasActiveFormalEmployment,
  isDayWork,
  publicPostPlaces,
  resolveFactoryLine,
  unplacedStartupFallbackPlace,
} from '@aivilization/world';
import { ageDaysOf, legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { dayWageText } from '../../dayWage';
import { wagesOwedCents } from '../../enterprise/firmDues';
import { contractOf, jobOverText } from '../../toldResults';
import { publicPostDecision, recruitmentCycleNow } from '../../publicPostDecision';
import {
  aiErr,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  explained,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolveResident,
} from '../selfHeal';
import { dayMsOf } from '../views/shared';
import { offerAndTell, proposeTemplate } from './agreements';
import { actingFirm, type Firm, heldBy, notYours, ownerOnly, runBy } from './enterprise';
import {
  type AiNativeCallFn,
  availableRecipesForFirm,
  isPrivateEnterprise,
  notUsedHere,
  openEnterpriseJobCandidates,
  ownEnterprisesOf,
  shiftAt,
  type ToolContext,
  type ToolInput,
  withUnheard,
  wrapResult,
} from './shared';
import { execTalk, type Person } from './talk';

/** What an advertisement says besides the job and its wage. */
const postingText = (
  { world }: ToolContext['state'],
  wageCents: number,
  { workFrom, workUntil, words }: JobPostingWords = {},
): string =>
  [
    `日薪是${dayWageText(world, wageCents, { from: workFrom, until: workUntil })}`,
    ...(words === undefined ? [] : [`招工牌上写着「${words}」`]),
  ]
    .map((one) => `；${one}`)
    .join('');

function postJob(
  input: ToolInput<'job_employment'>,
  call: AiNativeCallFn,
  firm: Firm,
): AiToolResult {
  const vacancies = input.args.open_slots!;
  const unused =
    vacancies === 0
      ? notUsedHere(
          input.args,
          ['daily_wage_yuan', 'occupation_name', 'work_from', 'work_until', 'text'],
          'open_slots=0 是停止招聘',
        )
      : undefined;
  if (unused !== undefined) return unused;
  const posted = firm.jobPosting?.wageOffer ?? 0;
  const wage = input.args.daily_wage_yuan ?? (posted > 0 ? centsToYuan(posted) : undefined);
  const job = input.args.occupation_name ?? firm.jobPosting?.occupationName;
  const staff = firm.employeeAgentIds.length;
  // The posting records the head count hired up to; a resident says how many more they want.
  const holds = enterpriseWorkRoom(input.state.world, firm) ?? Infinity;
  const headcount = vacancies === 0 ? 0 : Math.min(holds, staff + vacancies);
  if (vacancies > 0 && headcount <= staff)
    return aiErr(
      'workplace-too-small',
      `「${firm.name}」的地方最多装得下 ${holds} 个人做工，已经有 ${staff} 人了。`,
      '换个大些的地方：盖楼，或租空铺（query_table(topic="property")），再用 manage_enterprise(action="move", place_id="<地点ID>") 搬过去。',
    );
  // Room first: somewhere nobody can work, no wage is asked about.
  if (wage === undefined)
    return aiErr(
      'missing-argument',
      '第一次招聘要给出日薪 daily_wage_yuan。',
      `例如 job_employment(action="post_job", firm_id="${firm.enterpriseId}", open_slots=${Math.max(1, vacancies)}, daily_wage_yuan=168)。`,
    );
  const { work_from: workFrom, work_until: workUntil, text: words } = input.args;
  // What is said again replaces what it said; what is not said stays.
  const says = { ...firm.jobPosting?.says, ...given({ workFrom, workUntil, words }) };
  const result = call('world.post_job', {
    enterpriseId: firm.enterpriseId,
    openSlots: headcount,
    wageOffer: wage,
    ...(job === undefined ? {} : { occupationName: job }),
    ...(headcount === 0 ? {} : postingSays({ says })),
  });
  const open = Math.max(0, headcount - staff);
  const summary =
    headcount === 0
      ? '停止招聘'
      : `招聘${job === undefined ? '' : `「${job}」`} ${open} 人，日薪 ${wage} 元（现有 ${staff} 人${open < vacancies ? `；地方最多装得下 ${holds} 人，所以没有招满 ${vacancies} 人` : ''}）${postingText(input.state, Math.round(wage * 100), says)}`;
  if (result.ok && isDelegatedManager(firm, input.actorId))
    input.hooks.onRecordDelegatedAction({
      actorId: input.actorId,
      enterpriseId: firm.enterpriseId,
      action: 'post_job',
      detail: summary,
      requestId: input.requestId,
    });
  return wrapResult(result, summary);
}

export function execJobEmployment(
  input: ToolInput<'job_employment'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, firm_id: firmRef } = input.args;
  switch (action) {
    case 'apply':
      return applyForJob(input, call);
    case 'leave':
      return leaveJob(input, call);
    case 'claim_wage':
      return claimWage(input, call);
    case 'post_job':
    case 'hire':
    case 'layoff': {
      // A manager may advertise; who is taken on and who goes is the owner's to say.
      const daily = action === 'post_job';
      const target = actingFirm(input, firmRef, (daily ? runBy : heldBy)(input.actorId));
      if (!target.ok) return target.err;
      const { firm } = target;
      if (!runBy(input.actorId)(firm)) return notYours(input, firm);
      if (!daily && isDelegatedManager(firm, input.actorId)) return ownerOnly(action);
      if (daily) return postJob(input, call, firm);
      const person = resolveResident(input.state, input.args.employee_id!, {
        manifest: input.manifest,
      });
      if (!person.ok) return person.err;
      if (action === 'hire') return hire(input, call, firm, person);
      const said = jobOver(input, firm, person.id, 'laid-off');
      const open = netOpenJobSlots(firm);
      return wrapResult(
        call('world.layoff_employee', {
          enterpriseId: firm.enterpriseId,
          employeeAgentId: person.id,
          ...wordsOf(input),
        }),
        `${said}${open > 0 ? `。招工牌还在招 ${open} 人，不想招了：job_employment(action="post_job", firm_id="${firm.enterpriseId}", open_slots=0)` : ''}`,
      );
    }
  }
}

const wordsOf = ({ args }: ToolInput<'job_employment'>): { readonly words?: string } =>
  args.text === undefined ? {} : { words: args.text };

/** What the end of a job leaves, as whoever ends it now reads it. */
function jobOver(
  { state, actorId, manifest }: ToolInput<'job_employment'>,
  { enterpriseId, name }: Firm,
  workerId: string,
  why: 'laid-off' | 'resigned',
): string {
  const ref = contractOf(state, enterpriseId, workerId);
  return jobOverText(
    {
      enterpriseId,
      workerId,
      why,
      firmName: name,
      owedCents: wagesOwedCents(state, enterpriseId, workerId),
      ...(ref === undefined ? {} : { ref }),
    },
    actorId,
    (id) => (id === actorId ? '你' : `${residentNameOf(state, id, manifest)}（${id}）`),
  );
}

/** A contract of employment offered by either side; what nobody said is the town's own terms. */
function offerJob(
  input: ToolInput<'job_employment'>,
  call: AiNativeCallFn,
  firm: Firm,
  other: Person,
  side: 'provide' | 'pay',
): AiToolResult {
  const { args } = input;
  if (workplaceOf(input, firm) === undefined) return nowhereToWork(firm);
  const posted = firm.jobPosting?.wageOffer ?? 0;
  const wage = args.daily_wage_yuan ?? (posted > 0 ? centsToYuan(posted) : undefined);
  if (wage === undefined)
    return aiErr(
      'missing-argument',
      `「${firm.name}」没有挂过日薪，要说一天多少钱。`,
      '补上 daily_wage_yuan。',
    );
  const occupation = args.occupation_name ?? hiredAs(firm);
  const text =
    args.text ??
    (side === 'pay'
      ? `请你来「${firm.name}」做${occupation}，一天 ${wage} 元`
      : `我想来「${firm.name}」做${occupation}，一天 ${wage} 元`);
  // Said again with other terms, the job they were offered here is the job as it is offered now.
  const offered = Object.values(input.state.agreements?.agreements ?? {}).find(
    ({ status, proposerId, counterpartyIds, legs }) =>
      status === 'open' &&
      proposerId === input.actorId &&
      counterpartyIds.includes(other.id) &&
      legs.some((leg) => leg.kind === 'employ' && leg.enterpriseId === firm.enterpriseId),
  );
  const replaces = args.ref_id ?? offered?.id;
  return offerAndTell(input, call, [other], text, () =>
    proposeTemplate(input, call, other, {
      template: 'employ',
      side,
      firm: firm.enterpriseId,
      text,
      values: {
        ...hoursAgreed(input, firm, side === 'pay' ? other.id : input.actorId),
        occupation,
        wage,
        ...rest(args),
      },
      ...(replaces === undefined ? {} : { replaces }),
    }),
  );
}

const given = (values: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

const rest = (args: ToolInput<'job_employment'>['args']) =>
  given({ payEvery: args.payday_days, until: args.until_time });

const workplaceOf = ({ state }: ToolInput<'job_employment'>, firm: Firm): string | undefined =>
  firm.placeId ?? unplacedStartupFallbackPlace(state.world, firm.enterpriseId);

/** No shop, and whoever owns it has no home to work in either. */
const nowhereToWork = (firm: Firm): AiToolResult =>
  aiErr(
    'no-workplace',
    `「${firm.name}」没有铺面，老板也没有住处，没有上班的地方，现在雇不了人。`,
    `空铺和租金见 query_table(topic="property")；有了铺面再谈。`,
  );

/** The hours as written; of a minor, where none were, as many as they may work in a day. */
const hoursAgreed = (input: ToolInput<'job_employment'>, firm: Firm, workerId: string) => {
  const { state, args } = input;
  const from = Number(/^\d+/u.exec(args.work_from ?? '08:00')?.[0]);
  const lightHours =
    legalCapacityOf(state, workerId) === 'everyday-and-work'
      ? state.childhood?.work.lightWorkMaxHoursPerDay
      : undefined;
  return given({
    place: workplaceOf(input, firm),
    leaveAt: args.work_from,
    workUntil:
      args.work_until ??
      (lightHours === undefined
        ? undefined
        : `${String(from + lightHours).padStart(2, '0')}:${(args.work_from ?? '08:00').split(':')[1] ?? '00'}`),
  });
};

/** The hours they keep at the firm, where the call says no others. */
function hoursNow(
  input: ToolInput<'job_employment'>,
  firm: Firm,
  { id }: Person,
): { readonly work_from?: string; readonly work_until?: string } {
  const { args, state } = input;
  if (args.work_from !== undefined || args.work_until !== undefined) return {};
  const place = workplaceOf(input, firm);
  const spec = state.residents[id]?.routines?.find(
    (one) =>
      one.status === 'active' && one.spec.kind === 'commute-work' && one.spec.placeId === place,
  )?.spec;
  return spec?.kind === 'commute-work'
    ? { work_from: spec.leaveAt, work_until: spec.workUntil }
    : {};
}

/** Takes somebody on; for one of the firm's own staff it is their hours, or their pay, that change. */
function hire(
  input: ToolInput<'job_employment'>,
  call: AiNativeCallFn,
  firm: Firm,
  person: Person,
): AiToolResult {
  const { args } = input;
  if (!firm.employeeAgentIds.some((id) => id === person.id))
    return offerJob(input, call, firm, person, 'pay');
  const job = args.occupation_name ?? input.state.world.agents[person.id]?.job ?? hiredAs(firm);
  if (args.daily_wage_yuan !== undefined)
    return offerJob(
      {
        ...input,
        args: {
          ...args,
          ...hoursNow(input, firm, person),
          occupation_name: job,
          text: args.text ?? `以后在「${firm.name}」做${job}，一天 ${args.daily_wage_yuan} 元`,
        },
      },
      call,
      firm,
      person,
      'pay',
    );
  if (args.work_from === undefined || args.work_until === undefined)
    return aiErr(
      'already-on-the-staff',
      `${person.name} 已经是「${firm.name}」的人，要说改什么：日薪，还是上班的钟点。`,
      '改日薪填 daily_wage_yuan，改钟点填 work_from 和 work_until；本人答应才算。',
    );
  const unused = notUsedHere(
    args,
    ['payday_days', 'until_time'],
    `${person.name} 已经是店里的人，不写 daily_wage_yuan 就只改钟点`,
  );
  if (unused !== undefined) return unused;
  if (workplaceOf(input, firm) === undefined) return nowhereToWork(firm);
  const text = args.text ?? `以后 ${args.work_from} 到 ${args.work_until} 上班`;
  return offerAndTell(input, call, [person], text, () =>
    proposeTemplate(input, call, person, {
      template: 'shift',
      text,
      values: {
        ...hoursAgreed(input, firm, person.id),
        occupation: job,
      },
      ...(args.ref_id === undefined ? {} : { replaces: args.ref_id }),
    }),
  );
}

function applyForJob(input: ToolInput<'job_employment'>, call: AiNativeCallFn): AiToolResult {
  const { firm_id: firmRef, public_post: post } = input.args;
  if (firmRef === undefined && post === undefined)
    return aiErr(
      'missing-argument',
      '应聘企业填 firm_id，应聘公职填 public_post。',
      '先调用 query_table(topic="jobs") 查看在招岗位。',
    );
  const nothingOffered = (why: string) => notUsedHere(input.args, ['ref_id'], why);
  if (post !== undefined) {
    const unused = nothingOffered('公职按公告录人，没有提议可改');
    if (unused !== undefined) return unused;
    const decision = publicPostDecision(
      input.state.world,
      recruitmentCycleNow(input.state.world),
      input.policies.calendar?.dayLengthMs,
    );
    if (isDayWork(input.state.world, post)) {
      const place = publicPostPlaces(input.state.world.publicLabor!.configuration, post)[0]!;
      return wrapResult(
        call('world.apply_job', { occupationName: post }),
        `当场收下你做「${post}」；工地有活的日子去${placeNameOf(input.state, place)}上工：go_to(destination="${place}")，到了 work_shift(action="start")`,
      );
    }
    const job = input.state.world.agents[input.actorId]?.job;
    const holds = hasActiveFormalEmployment(input.state.world, input.actorId);
    return wrapResult(
      call('world.apply_job', { occupationName: post }),
      `申请了公职「${post}」${holds ? `（出结果前现在的「${job}」照干，录上了当时就转过去）` : ''}${decision === undefined ? '' : `，${decision.at} 出结果：${decision.how}；报了几个的，先报的先录`}`,
    );
  }
  const match = resolveEnterprise(input.state, firmRef!);
  if (!match.ok) return match.err;
  const firm = input.state.world.enterprises[match.id]!;
  if (!isPrivateEnterprise(input.state, firm.enterpriseId))
    return wrapResult(
      call('world.apply_job', { occupationName: firm.occupationName }),
      `应聘「${firm.name}」`,
    );
  const job = input.state.world.agents[input.actorId]?.job;
  if (
    job !== null &&
    job !== undefined &&
    hasActiveFormalEmployment(input.state.world, input.actorId)
  )
    return aiErr(
      'already-employed',
      `你现在有工作「${job}」，同时只能有一份正式工作。`,
      '想换工作就先调用 job_employment(action="leave") 离职。',
    );
  const unfit = minorRefusal(input, firm);
  if (unfit !== undefined) return unfit;
  if (firm.ownerAgentId === input.actorId)
    return aiErr(
      'own-firm-needs-no-application',
      `「${firm.name}」是你自己的，不用应聘。`,
      resolveFactoryLine({ projection: input.state.world, enterprise: firm }) !== undefined ||
        availableRecipesForFirm(input.policies, firm.industryTag).length > 0
        ? `直接上工：${shiftAt(input, firm)}。`
        : '它不生产东西，你不用上工；货架、定价和到店服务用 set_shop_policy 管。',
    );
  // Terms of one's own, a firm that advertises nothing or that let them go: its owner is asked.
  const owner = resolveResident(input.state, firm.ownerAgentId, { manifest: input.manifest });
  const letGo = firm.letGoAgentIds?.some((id) => id === input.actorId) === true;
  if (owner.ok && (letGo || netOpenJobSlots(firm) <= 0 || ownTerms(input)))
    return offerJob(input, call, firm, owner, 'provide');
  const unused = nothingOffered('这家照招工牌当场收人，没有提议可改');
  if (unused !== undefined) return unused;
  const joined = wrapResult(
    call('world.join_enterprise', { enterpriseId: firm.enterpriseId }),
    `加入「${firm.name}」，日薪 ${centsToYuan(firm.jobPosting?.wageOffer ?? 0)} 元${postingText(input.state, firm.jobPosting?.wageOffer ?? 0, firm.jobPosting?.says)}`,
  );
  const { text } = input.args;
  if (!joined.ok || text === undefined || !owner.ok) return joined;
  // Taken on as the sign says, nobody has to answer: what they said goes to the owner as a word.
  const told = execTalk({ ...input, args: { text, to_person: owner.id } }, call);
  return {
    ...joined,
    effects: [
      ...(joined.effects ?? []),
      told.ok
        ? `${(told.effects ?? []).join('；')}：「${text}」`
        : `你写的话没有带到：${told.message}`,
    ],
  };
}

/** Whether an applicant asks for anything but the job as it is advertised. */
const ownTerms = ({ args }: ToolInput<'job_employment'>): boolean =>
  [args.daily_wage_yuan, args.work_from, args.work_until, args.payday_days, args.until_time].some(
    (term) => term !== undefined,
  );

/** Why a minor cannot take this job, if so. */
function minorRefusal(input: ToolContext, firm: Firm): AiToolErr | undefined {
  const capacity = legalCapacityOf(input.state, input.actorId);
  if (capacity === 'none' || capacity === 'everyday')
    return explained(refusal('too-young-to-work'), dayMsOf(input.policies));
  const terms = input.state.childhood?.work;
  const age = ageDaysOf(input.state, input.actorId);
  if (
    capacity !== 'everyday-and-work' ||
    terms === undefined ||
    age === undefined ||
    age >= terms.lightWorkUntilAgeDays ||
    !terms.heavyOccupations.includes(firm.occupationName)
  )
    return undefined;
  const candidates = openEnterpriseJobCandidates(input.state, input.actorId);
  return aiErr(
    'light-work-only',
    `未成年人每天最多做 ${terms.lightWorkMaxHoursPerDay} 小时轻活，不能做「${firm.occupationName}」（禁做：${terms.heavyOccupations.join('、')}）。`,
    candidates.length > 0
      ? '下方是你能做的岗位。'
      : '眼下没有合适的企业岗位；跑腿配送零工见 query_table(topic="jobs")。',
    { candidates },
  );
}

function leaveJob(input: ToolInput<'job_employment'>, call: AiNativeCallFn): AiToolResult {
  const { world } = input.state;
  const { public_post: post } = input.args;
  if (post !== undefined && world.agents[input.actorId]?.job !== post)
    return wrapResult(
      call('world.leave_public_job', { applicationFor: post }),
      `不要公职「${post}」了，申请已经撤回`,
    );
  if (input.args.firm_id !== undefined) {
    const match = resolveEnterprise(input.state, input.args.firm_id);
    if (!match.ok) return match.err;
    const firm = world.enterprises[match.id]!;
    return wrapResult(
      call('world.leave_enterprise', { enterpriseId: match.id, ...wordsOf(input) }),
      jobOver(input, firm, input.actorId, 'resigned'),
    );
  }
  const firms = Object.values(world.enterprises).filter((firm) => firm.status === 'active');
  const employer = firms.find((firm) => firm.employeeAgentIds.some((id) => id === input.actorId));
  if (employer !== undefined)
    return wrapResult(
      call('world.leave_enterprise', { enterpriseId: employer.enterpriseId, ...wordsOf(input) }),
      jobOver(input, employer, input.actorId, 'resigned'),
    );
  // A founder may still carry the title of a firm that never employed them: hand that back.
  const job = world.agents[input.actorId]?.job;
  const owned = ownEnterprisesOf(input.state, input.actorId)[0];
  if (job != null && owned !== undefined && !hasActiveFormalEmployment(world, input.actorId))
    return withUnheard(
      wrapResult(
        call('world.leave_enterprise', { enterpriseId: owned.enterpriseId }),
        `不再挂「${job}」的名`,
      ),
      input.args.text,
    );
  return wrapResult(
    call('world.leave_public_job', {}),
    `辞去公职${input.args.text === undefined ? '' : `；公职没有老板，你写的「${input.args.text}」没有人收`}`,
  );
}

function claimWage(input: ToolInput<'job_employment'>, call: AiNativeCallFn): AiToolResult {
  const named =
    input.args.firm_id === undefined
      ? undefined
      : resolveEnterprise(input.state, input.args.firm_id);
  if (named !== undefined && !named.ok) return named.err;
  const firms = Object.values(input.state.world.enterprises).filter(
    (firm) => named === undefined || firm.enterpriseId === named.id,
  );
  const claims = firms
    .flatMap((firm) => Object.values(firm.earnedPayroll?.claims ?? {}))
    .filter((claim) => claim.actorId === input.actorId && unpaidEarnedCents(claim) > 0)
    .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id, 'en'));
  const oldest = claims[0];
  if (oldest === undefined)
    return aiErr(
      'no-unpaid-wage-claim',
      '没有欠你的工资。',
      '刚下班的话，工资会在结算后到账；明细见 query_table(topic="ledger", scope="mine")。',
    );
  return wrapResult(
    call('world.claim_wage', { id: oldest.id, expectedRevision: oldest.revision }),
    `领取欠薪 ${centsToYuan(unpaidEarnedCents(oldest))} 元${claims.length > 1 ? `（还有 ${claims.length - 1} 笔，可继续领）` : ''}`,
  );
}
