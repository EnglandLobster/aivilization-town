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
const money = (value: number, unit: string) =>
  `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/u, '')} ${unit}`;
const unitOf = (context: Readonly<Record<string, unknown>>) =>
  isObject(context.units) && typeof context.units.money === 'string' ? context.units.money : '元';
const place = (value: { readonly id: string; readonly name: string } | null) =>
  value === null ? '路上' : value.name === value.id ? value.id : `${value.name}（${value.id}）`;
const LIFE_STAGE: Readonly<Record<string, string>> = {
  child: '儿童',
  teen: '少年',
  adult: '成年人',
  elderly: '老年人',
};

/** One role as a line: what you are, since when, what you govern, where its operations are. */
export function roleLine(role: StandingRole): string {
  const since = role.sinceDay === undefined ? '' : `（第 ${role.sinceDay} 天起）`;
  const powers = role.powers.length === 0 ? '' : `你管：${role.powers.join('、')}。`;
  const entries =
    role.entries.length === 0
      ? '入口：town mine'
      : `入口：${role.entries.map((entry) => `town ${entry}`).join('、')}`;
  return `你是${role.title}${since}。${powers}${entries}`;
}

function roleLines(standing: ResidentStanding): string[] {
  if (standing.rolesTotal === 0) return ['职权：普通居民，没有额外职权（town mine 可查）'];
  const more = standing.rolesTotal - standing.roles.length;
  return [...standing.roles.map(roleLine), ...(more > 0 ? [`另有 ${more} 项职权：town mine`] : [])];
}

function jobText(standing: ResidentStanding): string {
  const job = standing.job;
  if (job === null) return '无受雇岗位';
  const employer =
    job.employer === undefined ? '' : `，受雇于${job.employer.name}（${job.employer.id}）`;
  return `${job.occupation ?? '受雇'}${employer}`;
}

const people = (
  list: readonly { readonly id: string; readonly name: string; readonly relation: string }[],
) => list.map((person) => `${person.name}（${person.relation}，${person.id}）`).join('、');

/**
 * The status header (3–6 lines plus one per role, at most five roles): the full state, every wake.
 * `mood` is the resident's own mood slice when the town has one.
 */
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
  const time =
    typeof standing.now === 'string'
      ? `${standing.now}（simulationTime ${String(context.simulationTime)}）`
      : `simulationTime ${standing.now}`;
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
  return [
    `时间：${time}；地点：${place(standing.place)}；住处：${standing.residence === null ? '没有住处' : place(standing.residence)}`,
    `身体：精力 ${one(standing.body.energy)}、饱腹 ${one(standing.body.satiety)}、健康 ${one(standing.body.health)}${moodText}；${accounts.join('，')}`,
    ...(social === undefined ? [] : [social]),
    `工作：${jobText(standing)}`,
    ...(standing.householdTotal === 0
      ? []
      : [
          `家人：${people(standing.household)}${standing.householdTotal > standing.household.length ? ` 等 ${standing.householdTotal} 人` : ''}`,
        ]),
    ...roleLines(standing),
  ].join('\n');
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
 * Small-model mode, a later wake of the same simulated day: the first two lines of the status
 * header (time and place; body, mood and money), company, and one line saying the rest is as
 * this conversation showed it earlier that day.
 */
export function compactStatusHeader(
  context: Readonly<Record<string, unknown>>,
): string | undefined {
  const full = statusHeader(context);
  if (full === undefined) return undefined;
  const lines = full.split('\n');
  const social = lines.find((line) => line.startsWith('与人来往：'));
  return [
    ...lines.slice(0, 2),
    ...(social === undefined ? [] : [social]),
    '工作、家人与职权：与今天早些时候本对话里写的相同（未变）',
  ].join('\n');
}

/** Both contexts fall on the same simulated day of the town's calendar (24 h without one). */
export function sameSimulatedDay(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): boolean {
  const clock = isObject(after.clock) ? after.clock : {};
  const dayLengthMs = typeof clock.dayLengthMs === 'number' ? clock.dayLengthMs : 86_400_000;
  const a = before.simulationTime;
  const b = after.simulationTime;
  return (
    typeof a === 'number' &&
    typeof b === 'number' &&
    Math.floor(a / dayLengthMs) === Math.floor(b / dayLengthMs)
  );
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
  const stage =
    'lifeStage' in standing && standing.lifeStage !== undefined
      ? `，${LIFE_STAGE[standing.lifeStage] ?? standing.lifeStage}`
      : '';
  const since =
    standing.inTownSince === 'founding' ? '你从开镇起就住在这个镇上' : '你是开镇后迁入这个镇的';
  const roles =
    standing.rolesTotal === 0
      ? '你没有公职、银行席位、章程授权，名下也没有企业。'
      : `你现在的职权：${standing.roles.map((role) => role.title).join('；')}${standing.rolesTotal > standing.roles.length ? `，另有 ${standing.rolesTotal - standing.roles.length} 项` : ''}。`;
  const level =
    'educationLevel' in standing && standing.educationLevel !== undefined
      ? `，学历档 ${standing.educationLevel}`
      : '';
  const debt =
    'debt' in standing && standing.debt !== undefined ? `，欠款 ${money(standing.debt, unit)}` : '';
  return [
    `你叫${standing.name}${stage}。${since}，今天是第 ${standing.day} 天。${background}`,
    `住处：${standing.residence === null ? '暂无' : place(standing.residence)}。工作：${jobText(standing)}。`,
    roles,
    `教育分 ${one(standing.educationScore)}${level}。现金 ${money(standing.balance, unit)}${debt}。`,
    standing.householdTotal === 0
      ? '你没有登记的家人。'
      : `家里有：${people(standing.household)}。`,
    standing.acquaintancesTotal === 0
      ? '开镇记录里没有你认识的人。'
      : `你认识：${people(standing.acquaintances)}${standing.acquaintancesTotal > standing.acquaintances.length ? ` 等 ${standing.acquaintancesTotal} 人` : ''}。`,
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
};
export function personCardsOf(context: Readonly<Record<string, unknown>>): readonly PersonCard[] {
  return Array.isArray(context.personCards) ? (context.personCards as PersonCard[]) : [];
}
/** What a card says, for telling a card already shown in this conversation from a changed one. */
export const cardDigest = (card: PersonCard) =>
  JSON.stringify({ page: card.page ?? null, facts: card.facts, met: card.met ?? null });

const WHY: Readonly<Record<string, string>> = {
  'woke-you': '引起这次醒来',
  'unread-message': '给你发了未读消息',
  'pending-decision': '你待决事项的对方',
  here: '此刻在你身边',
};

/**
 * The cards as plain lines: the resident's own page (their words, cut and marked so), then the
 * town's facts between the two, newest first. `held` counts the people whose card this
 * conversation already shows unchanged.
 */
export function personCardsText(cards: readonly PersonCard[], held = 0): string | undefined {
  if (cards.length === 0 && held === 0) return undefined;
  const lines = cards.flatMap((card) => [
    `- ${card.name}（${card.id}）：${card.why.map((reason) => WHY[reason] ?? reason).join('、')}`,
    card.page === undefined
      ? `  你写的页：没有（键 person-${card.id}）`
      : `  你写的页（${card.page.key}，第 ${card.page.revision} 版）：${card.page.text}${card.page.truncated ? ` […已截断；全文 cognition_list {"key": "${card.page.key}"}]` : ''}`,
    ...(card.facts.length === 0
      ? ['  交往事实：镇上近期没有记录']
      : [
          `  交往事实（新→旧）：${card.facts
            .map(
              (fact, index) =>
                `${index + 1}) ${fact.at} ${fact.kind}：${fact.fact}${fact.truncated ? '…' : ''}`,
            )
            .join('；')}`,
        ]),
    ...(card.met === undefined
      ? []
      : [
          `  见过 ${card.met.count} 次，上次 ${card.met.lastAt}${card.met.lastPlace === undefined ? '' : ` 在 ${card.met.lastPlace}`}`,
        ]),
  ]);
  return [
    'PEOPLE IN THIS WAKE (your own page about each, as you wrote it; then facts the town recorded between you; nothing here is a judgement):',
    ...lines,
    ...(held > 0
      ? [
          `(${held} more people involved; their pages and facts are as shown earlier in this conversation)`,
        ]
      : []),
  ].join('\n');
}

/** A reply wake's facts from the context (reply-wake-v1), or undefined for any other wake. */
export function replyWakeOf(
  context: Readonly<Record<string, unknown>>,
): { readonly speakerId: string; readonly maxSteps: number } | undefined {
  const reply = context.replyWake;
  return isObject(reply) &&
    typeof reply.speakerId === 'string' &&
    typeof reply.maxSteps === 'number'
    ? { speakerId: reply.speakerId, maxSteps: reply.maxSteps }
    : undefined;
}
