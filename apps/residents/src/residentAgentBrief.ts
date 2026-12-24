import type { ResidentStanding, StandingRole } from '@aivilization/worker';

/**
 * resident-harness-v2: the three layers of self a native resident is given, rendered as plain words
 * from the worker's `standing` slice (resident-standing-v1, committed facts only). Pure templates:
 * no model, no adjectives, nothing ranked or advised.
 *
 * 1. The identity brief opens each conversation once, after the shared prefix (system prompt,
 *    tools, town reference), so the prefix stays byte-identical for every resident of a town.
 * 2. The status header leads every wake message in full, never as a diff: time and place, body and
 *    money (one decimal), job, household, and each role with what it governs and its entry. A
 *    resident who holds a bank's seat reads that on every wake, also after the conversation reopens.
 * 3. Role and relationship changes are written as lines of their own in the wake's "what changed".
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The context's standing slice, when the town sends one. */
export function standingOf(
  context: Readonly<Record<string, unknown>>,
): ResidentStanding | undefined {
  const standing = context.standing;
  return isObject(standing) && standing.version === 'resident-standing-v1'
    ? (standing as unknown as ResidentStanding)
    : undefined;
}

const one = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
/**
 * money-cents-v1: the runtime's context already shows world amounts in 元 — a number in a gen1
 * town, `human-units-v1` text ("2530 元") in a gen2 one. Text is printed as the town wrote it.
 */
const money = (value: number | string, unit: string) =>
  typeof value === 'string'
    ? value
    : `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/u, '')} ${unit}`;
const unitOf = (context: Readonly<Record<string, unknown>>) =>
  isObject(context.units) && typeof context.units.money === 'string' ? context.units.money : '元';
const place = (value: { readonly id: string; readonly name: string } | null) =>
  value === null ? '路上' : value.name === value.id ? value.id : `${value.name}（${value.id}）`;
export const LIFE_STAGE: Readonly<Record<string, string>> = {
  child: '儿童',
  teen: '少年',
  adult: '成年人',
  elderly: '老年人',
};

/** life-course-v2 stages as a resident reads them. */
export const LIFE_COURSE_STAGE: Readonly<Record<string, string>> = {
  infant: '婴幼儿',
  child: '儿童',
  adolescent: '少年',
  adult: '成年人',
  elder: '老年人',
};
/** What a minor may do in their own name, said once in who they are (adults: nothing to say). */
export const CAPACITY_TEXT: Readonly<Record<string, string | undefined>> = {
  everyday:
    '你还未成年：上学、吃住、出门、和人说话、在柜台买东西、送人东西、当面付一笔小钱都可以自己做；签约、找工作、开店、摆柜台卖货、和外地做买卖、借贷、打官司要成年人来做。',
  'everyday-and-work':
    '你还未成年：上学、吃住、出门、和人说话、在柜台买东西、送人东西、当面付一笔小钱都可以自己做，也可以去店里打工；签约、申请公岗、开店、摆柜台卖货、和外地做买卖、借贷、打官司要成年人来做。',
};

/** Map a role entry string to its resident tool entry. */
function roleEntry(entry: string): string {
  const lower = entry.toLowerCase();
  if (/(?:land|permit|build|construction)/u.test(lower)) return 'build_on_land';
  if (/(?:property|housing)/u.test(lower)) return 'manage_property';
  if (/(?:bank|deposit|credit|loan)/u.test(lower)) return 'bank_account';
  if (/(?:enterprise|business|firm|shop|market|labor|production|commerce)/u.test(lower))
    return 'manage_enterprise';
  if (/(?:gov|court|case|civic|fiscal|tax|budget|elect|justice|rules)/u.test(lower))
    return 'civic_governance';
  return 'query_table(topic="gov")';
}

/** One role as a line: what you are, since when, what you govern, where its operations are. */
export function roleLine(role: StandingRole): string {
  const since = role.sinceDay === undefined ? '' : `（第 ${role.sinceDay} 天起）`;
  const powers = role.powers.length === 0 ? '' : `你管：${role.powers.join('、')}。`;
  const mapped = [...new Set(role.entries.map(roleEntry))];
  const entries =
    mapped.length === 0 ? '入口：query_table(topic="gov")' : `入口：${mapped.join('、')}`;
  return `你是${role.title}${since}。${powers}${entries}`;
}

function roleLines(standing: ResidentStanding): string[] {
  const { visiting } = standing;
  if (visiting !== undefined && visiting.roles.length > 0)
    return [
      `你是来做客的，在${visiting.homeTown}你照旧是：${visiting.roles.join('；')}`,
      ...standing.roles.map((role) => roleLine(role)),
    ];
  if (standing.rolesTotal === 0)
    return ['职权：普通居民，没有额外职权（可随时用 query_table(topic="gov") 查看）'];
  const more = standing.rolesTotal - standing.roles.length;
  return [
    ...standing.roles.map((role) => roleLine(role)),
    ...(more > 0 ? [`另有 ${more} 项职权：query_table(topic="gov")`] : []),
  ];
}

/** Where somebody lives; a visitor's home is in the town they come from. */
export function residenceText(standing: ResidentStanding, none: string): string {
  const here = standing.residence === null ? undefined : place(standing.residence);
  const { visiting } = standing;
  if (visiting === undefined) return here ?? none;
  const home = `${visiting.residence ?? '家'}（在${visiting.homeTown}，照旧是你的）`;
  return here === undefined ? home : `${home}；在这里住${here}`;
}

export function jobText(standing: ResidentStanding): string {
  const job = standing.job;
  const { visiting } = standing;
  if (job === null && visiting?.job !== undefined)
    return `${visiting.job}（在${visiting.homeTown}，照旧）`;
  if (job === null) return '无受雇岗位';
  const employer =
    job.employer === undefined ? '' : `，受雇于${job.employer.name}（${job.employer.id}）`;
  return `${job.occupation ?? '受雇'}${employer}`;
}

/** How they come to be in this town. */
export const sinceText = ({ visiting, inTownSince }: ResidentStanding): string =>
  visiting !== undefined
    ? `家在${visiting.homeTown}，来这里做客`
    : inTownSince === 'founding'
      ? '从开镇起住在这里'
      : '开镇后迁来这里';

export const noRolesText = ({ visiting }: ResidentStanding): string =>
  visiting === undefined
    ? '没有公职、银行席位、章程授权，名下也没有企业。'
    : visiting.roles.length === 0
      ? '没有公职，名下也没有企业。'
      : `在${visiting.homeTown}照旧是：${visiting.roles.join('；')}。`;

/** The hours they have really worked, by trade. */
const practisedText = ({ practised }: ResidentStanding): string =>
  practised === '' ? '' : `；干过的行当：${practised}`;

const people = (
  list: readonly { readonly id: string; readonly name: string; readonly relation: string }[],
) => list.map((person) => `${person.name}（${person.relation}，${person.id}）`).join('、');

/** What an illness does to the health beside it, and when it is over by itself. */
function illnessText(illness: unknown, now: unknown): string {
  if (!isObject(illness)) return '';
  const { healthDecayPerSecond: loss, recoverAtMs } = illness;
  if (typeof loss !== 'number' || typeof recoverAtMs !== 'number' || typeof now !== 'number')
    return '（生病了）';
  const hours = Math.max(1, Math.ceil((recoverAtMs - now) / 3_600_000));
  return `（生病了：每小时掉 ${one(loss * 3600)}，不看医生约 ${hours} 小时后自己好）`;
}

/**
 * The status header (3–6 lines plus one per role, at most five roles): the full state, every wake.
 * `mood` is the resident's own mood slice when the town has one.
 */
function outworkLine(standing: ResidentStanding): string | undefined {
  const ow = 'outwork' in standing ? standing.outwork : undefined;
  if (ow === undefined) return undefined;
  const eta = ow.etaText ?? (ow.etaAt === undefined ? undefined : `simulationTime ${ow.etaAt}`);
  if (ow.phase === 'departing') {
    return `外出务工：正在去外地「${ow.destinationName}」的路上${eta === undefined ? '' : `，预计 ${eta} 到达`}（计划干 ${ow.stayDays} 天）；离镇期间不在镇上，请用 wait_until 等待到达，到达后方可提前回镇或探亲。`;
  }
  if (ow.phase === 'working') {
    const ways = [
      ...(ow.canPayReturn
        ? ['提前回镇可调 leave_town(action="return")（已干天数按比例结算）']
        : ['手上的钱加上已干的工钱，还不够提前回镇的路费']),
      ...(ow.canPayVisit ? ['临时回家探亲可调 leave_town(action="home_leave")'] : []),
      '或 wait_until 等打工期满',
    ];
    const how = `工钱按日自动结算；${ways.join('，')}`;
    return `外出务工：正在外地「${ow.destinationName}」打工（已结 ${ow.settledDays}/${ow.stayDays} 天工钱${eta === undefined ? '' : `，预计 ${eta} 返乡`}）；离镇期间不在镇上，${how}。`;
  }
  if (ow.phase === 'returning') {
    return `外出务工：正在从外地「${ow.destinationName}」坐车回镇途中${eta === undefined ? '' : `，预计 ${eta} 回到镇口`}；返程已经办好，用 wait_until 等到达就行。`;
  }
  if (ow.phase === 'homeward') {
    return `外出务工：正在从外地「${ow.destinationName}」坐车回镇探亲途中${eta === undefined ? '' : `，预计 ${eta} 到镇口`}（外地工位保留）；请用 wait_until 等待抵达。`;
  }
  if (ow.phase === 'returning-to-work') {
    return `外出务工：正在从镇上坐车回外地「${ow.destinationName}」继续打工途中${eta === undefined ? '' : `，预计 ${eta} 到岗`}；请用 wait_until 等待抵达。`;
  }
  const leaveHow = '可调 leave_town(action="return") 回去继续打工，或直接 wait_until 等待';
  return `外出务工：正在镇上临时探亲（外地「${ow.destinationName}」工位保留，已结 ${ow.settledDays}/${ow.stayDays} 天工钱）；${leaveHow}。`;
}

export function statusHeader(context: Readonly<Record<string, unknown>>): string | undefined {
  const standing = standingOf(context);
  if (standing === undefined) return undefined;
  const unit = unitOf(context);
  const self = isObject(context.self) ? context.self : {};
  const mood = isObject(self.mood) && isObject(self.mood.mood) ? self.mood.mood : undefined;
  const moodText =
    mood !== undefined && typeof mood.mood === 'number' && typeof mood.stress === 'number'
      ? `；心情 ${one(mood.mood)}、压力 ${one(mood.stress)}`
      : '';
  const illness = isObject(self.mood) ? illnessText(self.mood.illness, context.simulationTime) : '';
  const accounts = [
    `现金 ${money(standing.balance, unit)}`,
    ...('deposit' in standing && standing.deposit !== undefined
      ? [`存款 ${money(standing.deposit, unit)}`]
      : []),
    ...('debt' in standing && standing.debt !== undefined
      ? [`欠款 ${money(standing.debt, unit)}`]
      : []),
  ];
  const social = companyLine(self.social, context.simulationTime);
  const ow = 'outwork' in standing ? standing.outwork : undefined;
  const placeText =
    ow !== undefined && ow.phase !== 'on-leave'
      ? ow.phase === 'working'
        ? `外地·${ow.destinationName}`
        : `路上（外地务工·${ow.destinationName}）`
      : place(standing.place);
  const owLine = outworkLine(standing);
  return [
    `时间：${standing.now}；地点：${placeText}；住处：${residenceText(standing, '没有住处')}`,
    `身体：精力 ${one(standing.body.energy)}、饱腹 ${one(standing.body.satiety)}、健康 ${one(standing.body.health)}${illness}${moodText}；${accounts.join('，')}`,
    ...(owLine === undefined ? [] : [owLine]),
    ...(social === undefined ? [] : [social]),
    `工作：${jobText(standing)}${practisedText(standing)}`,
    // What the town has for somebody without a home or without work.
    ...(Array.isArray(context.without)
      ? context.without.filter((line): line is string => typeof line === 'string')
      : []),
    ...(standing.householdTotal === 0
      ? []
      : [
          `家人：${people(standing.household)}${standing.householdTotal > standing.household.length ? ` 等 ${standing.householdTotal} 人` : ''}`,
        ]),
    ...roleLines(standing),
    ...stakesLinesOf(context),
  ].join('\n');
}

/**
 * gen2 stakes-v1: the resident's own stakes ledger as the worker wrote it, in first person (what
 * they owe and are owed with due times, competitions, disputes, earnings against their own
 * reference month). Facts only; empty in a town without the clause.
 */
export function stakesLinesOf(context: Readonly<Record<string, unknown>>): readonly string[] {
  const stakes = context.stakes;
  if (
    !isObject(stakes) ||
    (stakes.version !== 'stakes-v1' && stakes.version !== 'stake-relations-v1') ||
    !Array.isArray(stakes.lines)
  )
    return [];
  return stakes.lines.flatMap((line: unknown) =>
    isObject(line) && typeof line.text === 'string' ? [line.text] : [],
  );
}

/**
 * social-need-v1: one line of fact about company, when the town has it: when the resident last had
 * company (two-way face-to-face talk or an attended appointment) and the level it leaves. No advice.
 */
export function companyLine(social: unknown, now: unknown): string | undefined {
  if (!isObject(social) || social.version !== 'social-need-v1') return undefined;
  const level = typeof social.company === 'number' ? one(social.company) : '?';
  if (typeof social.lastCompanyAt !== 'number' || typeof now !== 'number')
    return `与人来往：最近 ${String(social.windowHours)} 小时没有当面交谈或赴约；陪伴 ${level}/100`;
  const hours = Math.max(0, Math.round((now - social.lastCompanyAt) / 3_600_000));
  const when =
    typeof social.lastCompanyLabel === 'string'
      ? social.lastCompanyLabel
      : `simulationTime ${social.lastCompanyAt}`;
  return `与人来往：上次 ${when}（约 ${hours} 小时前）；陪伴 ${level}/100`;
}

/**
 * `resident-temperament-v1`: the founding tendencies as gentle words, beside objective identity.
 * Only strings from the town's seed-derived slice; never a score and never a rule. Old towns have
 * no `temperament` key and render the exact same brief bytes.
 */
export function temperamentOf(context: Readonly<Record<string, unknown>>):
  | {
      readonly risk: string;
      readonly curiosity: string;
      readonly material: string;
      readonly competition: string;
    }
  | undefined {
  const temperament = context.temperament;
  if (
    !isObject(temperament) ||
    temperament.version !== 'resident-temperament-v1' ||
    typeof temperament.risk !== 'string' ||
    typeof temperament.curiosity !== 'string' ||
    typeof temperament.material !== 'string' ||
    typeof temperament.competition !== 'string'
  )
    return undefined;
  return {
    risk: temperament.risk,
    curiosity: temperament.curiosity,
    material: temperament.material,
    competition: temperament.competition,
  };
}

/** One gentle line of founding tendencies; empty without the temperament slice. */
export function temperamentBrief(context: Readonly<Record<string, unknown>>): string | undefined {
  const temperament = temperamentOf(context);
  if (temperament === undefined) return undefined;
  return `先天气质（开镇时由镇子的种子给你的一点温和倾向，不是评分，也不是要你照做的命令；你可以在重大经历后按自己的感受慢慢调整）：风险——${temperament.risk} 好奇——${temperament.curiosity} 对钱物——${temperament.material} 与人相较——${temperament.competition}`;
}

/**
 * The identity brief that opens a conversation (about 600–1,000 characters): name and life stage,
 * home, work, roles, schooling, money, how long in town, household and acquaintances by name.
 */
export function identityBrief(context: Readonly<Record<string, unknown>>): string | undefined {
  const standing = standingOf(context);
  if (standing === undefined) return undefined;
  const unit = unitOf(context);
  const identity = isObject(context.identity) ? context.identity : {};
  const background =
    typeof identity.background === 'string' && identity.background !== ''
      ? `开镇记录写的背景：${identity.background}。`
      : '';
  const life = 'life' in standing ? standing.life : undefined;
  const stage =
    life !== undefined
      ? `，今年 ${life.ageYears} 岁（${LIFE_COURSE_STAGE[life.stage] ?? life.stage}）`
      : 'lifeStage' in standing && standing.lifeStage !== undefined
        ? `，${LIFE_STAGE[standing.lifeStage] ?? standing.lifeStage}`
        : '';
  const capacity = life === undefined ? undefined : CAPACITY_TEXT[life.capacity];
  const since = `你${sinceText(standing)}`;
  const roles =
    standing.rolesTotal === 0
      ? `你${noRolesText(standing)}`
      : `你现在的职权：${standing.roles.map((role) => role.title).join('；')}${standing.rolesTotal > standing.roles.length ? `，另有 ${standing.rolesTotal - standing.roles.length} 项` : ''}。`;
  const debt =
    'debt' in standing && standing.debt !== undefined ? `，欠款 ${money(standing.debt, unit)}` : '';
  const temperament = temperamentBrief(context);
  return [
    `你叫${standing.name}${stage}。${since}，今天是第 ${standing.day} 天。${background}`,
    ...('town' in standing && standing.town !== undefined ? [`${standing.town}。`] : []),
    ...(capacity === undefined ? [] : [capacity]),
    `住处：${residenceText(standing, '暂无')}。工作：${jobText(standing)}${practisedText(standing)}。`,
    roles,
    `${standing.schooling}。现金 ${money(standing.balance, unit)}${debt}。`,
    standing.householdTotal === 0
      ? '你没有登记的家人。'
      : `家里有：${people(standing.household)}。`,
    standing.acquaintancesTotal === 0
      ? '开镇记录里没有你认识的人。'
      : `你认识：${people(standing.acquaintances)}${standing.acquaintancesTotal > standing.acquaintances.length ? ` 等 ${standing.acquaintancesTotal} 人` : ''}。`,
    ...(temperament === undefined ? [] : [temperament]),
    '以上由镇上已提交的事实生成，不是性格描写；你是谁、想要什么，由你自己决定。',
  ].join('\n');
}

/**
 * Role, job and household changes between two standings, one line each, with the day they began:
 * they are not left to a path in the context diff.
 */
export function standingChanges(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): string[] {
  const old = standingOf(before);
  const now = standingOf(after);
  if (old === undefined || now === undefined) return [];
  const key = (role: StandingRole) => `${role.kind}|${role.subjectId ?? role.title}`;
  const oldRoles = new Map(old.roles.map((role) => [key(role), role]));
  const newRoles = new Map(now.roles.map((role) => [key(role), role]));
  const lines: string[] = [];
  // Out of town or home again: what they have there never changed.
  if (old.visiting?.homeTown !== now.visiting?.homeTown)
    return [
      now.visiting === undefined
        ? '= 回到了自己的镇，家、工作和名下的东西都在'
        : `= 人到了别的镇做客；家、工作和名下的东西都还在${now.visiting.homeTown}，照旧`,
    ];
  for (const [id, role] of newRoles)
    if (!oldRoles.has(id))
      lines.push(
        `+ 新职权${role.sinceDay === undefined ? '' : `（自第 ${role.sinceDay} 天起）`}：${roleLine(role)}`,
      );
  for (const [id, role] of oldRoles) if (!newRoles.has(id)) lines.push(`- 不再担任：${role.title}`);
  if (jobText(old) !== jobText(now))
    lines.push(`= 工作变为：${jobText(now)}（此前：${jobText(old)}）`);
  const members = (s: ResidentStanding) => new Map(s.household.map((m) => [m.id, m]));
  const oldMembers = members(old);
  const newMembers = members(now);
  for (const [id, member] of newMembers)
    if (!oldMembers.has(id)) lines.push(`+ 家里多了：${member.name}（${member.relation}，${id}）`);
  for (const [id, member] of oldMembers)
    if (!newMembers.has(id)) lines.push(`- 家里少了：${member.name}（${member.relation}，${id}）`);
  if (place(old.residence ?? null) !== place(now.residence ?? null))
    lines.push(`= 住处变为：${now.residence === null ? '没有住处' : place(now.residence)}`);
  return lines;
}

/** A person card as the worker sends it (person-cards-v1). */
type PersonCard = {
  readonly id: string;
  readonly name: string;
  readonly why: readonly string[];
  readonly page?: {
    readonly key: string;
    readonly text: string;
    readonly truncated: boolean;
    readonly revision: number;
  };
  readonly facts: readonly {
    readonly at: string | number;
    readonly kind: string;
    readonly fact: string;
    readonly truncated?: true;
  }[];
  readonly met?: {
    readonly count: number;
    readonly lastAt: string | number;
    readonly lastPlace?: string;
  };
  /** contact-book-v1: whether a private message reaches them now. */
  readonly reach?: 'message' | 'in-person';
};
export function personCardsOf(context: Readonly<Record<string, unknown>>): readonly PersonCard[] {
  return Array.isArray(context.personCards) ? (context.personCards as PersonCard[]) : [];
}
