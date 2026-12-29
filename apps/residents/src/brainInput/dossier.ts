import { personCardsOf, standingOf, statusHeader } from '../residentAgentBrief';
import { cutCleanly } from './tokens';

export type LineItem =
  | string
  | { readonly text: string; readonly priority?: 'critical' | 'normal' };
const criticalLine = (text: string): LineItem => ({ text, priority: 'critical' });
export const lineText = (item: LineItem): string => (typeof item === 'string' ? item : item.text);
export const isCritical = (item: LineItem): boolean =>
  typeof item !== 'string' && item.priority === 'critical';

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
/** A context value as text: strings and numbers as they are, anything else empty. */
const txt = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? `${value}` : '';
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
const oneLine = (text: string) => text.replace(/\s*\n+\s*/gu, ' / ').trim();

/** Names of the people a context mentions, for plain wake reasons and lists. */
export function namesIn(context: Readonly<Record<string, unknown>>): (id: string) => string {
  const names = new Map<string, string>();
  const add = (id: unknown, name: unknown) => {
    if (typeof id === 'string' && typeof name === 'string' && name !== '') names.set(id, name);
  };
  const standing = standingOf(context);
  for (const person of [...(standing?.household ?? []), ...(standing?.acquaintances ?? [])])
    add(person.id, person.name);
  for (const card of personCardsOf(context)) add(card.id, card.name);
  const nearby = isObject(context.nearbyPeople) ? list(context.nearbyPeople.items) : [];
  for (const person of nearby) add(person.id, person.name);
  return (id) => {
    const name = names.get(id);
    return name === undefined || name === id ? id : `${name}（${id}）`;
  };
}

export type Label = (value: unknown, label: unknown) => string;
/**
 * Times as the town clock says them (第 N 天 HH:MM, day 1 first): the label the town sent, else
 * one from the town's day length; raw milliseconds only in a town without readable time.
 */
export function clockLabel(context: Readonly<Record<string, unknown>>): Label {
  const clock = isObject(context.clock) ? context.clock : undefined;
  const dayLengthMs = typeof clock?.dayLengthMs === 'number' ? clock.dayLengthMs : undefined;
  const pad = (n: number) => txt(n).padStart(2, '0');
  return (value, label) => {
    const given = str(label);
    if (given !== undefined) return given;
    if (typeof value !== 'number') return '';
    if (dayLengthMs === undefined) return `模拟时刻 ${value}`;
    const day = Math.floor(value / dayLengthMs);
    const minutes = Math.floor(((value - day * dayLengthMs) / dayLengthMs) * 24 * 60);
    return `第 ${day + 1} 天 ${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  };
}

/** The status header in plain words: the clock label only, never raw milliseconds beside it. */
export function nowLines(context: Readonly<Record<string, unknown>>): LineItem[] {
  const timeLabel = clockLabel(context);
  const header = statusHeader(context);
  const rawLines =
    header === undefined
      ? []
      : header.split('\n').map((line) => line.replace(/（simulationTime \d+）/u, ''));
  const standing = standingOf(context);
  const self = isObject(context.self) ? context.self : {};
  const selfCritical =
    standing !== undefined && (standing.body.satiety <= 20 || standing.body.health <= 40);
  const lines: LineItem[] = rawLines.map((line) =>
    line.startsWith('身体：') || line.includes('饿得直哭') ? criticalLine(line) : line,
  );
  if (selfCritical && standing !== undefined) {
    const parts: string[] = [];
    if (standing.body.satiety <= 20) parts.push(`饱腹仅 ${Math.round(standing.body.satiety)}`);
    if (standing.body.health <= 40) parts.push(`健康仅 ${Math.round(standing.body.health)}`);
    lines.unshift(criticalLine(`危急：你自身${parts.join('、')}。`));
  }
  const action = isObject(context.action) ? context.action : {};
  const activity = isObject(action.activity) ? action.activity : undefined;
  const now = typeof context.simulationTime === 'number' ? context.simulationTime : 0;
  if (
    activity !== undefined &&
    typeof activity.activity === 'string' &&
    typeof activity.availableAt === 'number' &&
    activity.availableAt > now
  )
    lines.push(
      `正在做：${ACTIVITY_NOW[activity.activity] ?? '手上的事'}，到 ${timeLabel(activity.availableAt, activity.availableAtLabel)} 结束`,
    );
  const travel = isObject(action.travel) ? action.travel : undefined;
  if (travel !== undefined)
    lines.push(
      `在路上：去 ${txt(travel.toLocationId ?? travel.destinationId ?? '?')}，${timeLabel(travel.arrivesAt, travel.arrivesAtLabel)} 到`,
    );
  const body = isObject(context.body) ? context.body : undefined;
  const intent = body !== undefined && isObject(body.intent) ? body.intent : undefined;
  if (intent !== undefined && intent.status !== 'completed' && intent.status !== 'cancelled')
    lines.push(
      `身体在照你的意图做：${oneLine(str(intent.note) ?? txt(intent.id ?? ''))}${BODY_PLAN_STATUS[str(intent.status) ?? ''] ?? ''}`,
    );
  if (isObject(self.inventory)) {
    const goods = Object.entries(self.inventory)
      .filter(([, amount]) => typeof amount === 'number' && amount > 0)
      .map(([good, amount]) => `${good} ${txt(amount)}`);
    if (goods.length > 0) lines.push(`随身货物：${goods.join('、')}`);
  }
  return lines;
}

/**
 * resident-intentions-v1: only the active intentions whose person/place/opportunity/time cue
 * matches this wake's own facts. The full set is never listed as a todo list; a resident who
 * wants another looks it up with recall, and decides alone to continue, shelve or drop it.
 */
/** A slot another context provides as ready lines (`{ lines, total }`); empty when absent. */
export function slotLines(value: unknown): { readonly lines: string[]; readonly total: number } {
  if (!isObject(value) || !Array.isArray(value.lines)) return { lines: [], total: 0 };
  const lines = value.lines.filter((line): line is string => typeof line === 'string');
  return { lines, total: typeof value.total === 'number' ? value.total : lines.length };
}

/** What awaits my answer: the requests port's lines. */
export const pendingLines = (context: Readonly<Record<string, unknown>>): readonly string[] =>
  slotLines(context.pendingRequests).lines;

const spokenLines = (context: Readonly<Record<string, unknown>>, slice: unknown) => {
  const timeLabel = clockLabel(context);
  return (isObject(slice) ? list(slice.items) : []).map((item) => ({
    text: `${timeLabel(item.at, item.atLabel)} ${oneLine(txt(item.text ?? ''))}`,
    speakerId: txt(item.speakerId ?? ''),
  }));
};
/** What came of what I set going, told once (the town's `toldResults.ts`). */
export const resultLines = (context: Readonly<Record<string, unknown>>): string[] =>
  Array.isArray(context.results) ? context.results.map(txt) : [];
/** What was said to my face since my last wake, word for word, and where to read it again. */
export function spokenToLines(
  context: Readonly<Record<string, unknown>>,
): { readonly text: string; readonly route: string }[] {
  const slice = isObject(context.spokenTo) ? context.spokenTo : {};
  const route = (id: string) => `recall_memory(person="${id}") 读全文`;
  const earlier = Array.isArray(slice.earlierFrom) ? slice.earlierFrom.map(txt) : [];
  return [
    ...earlier.map((id) => ({ text: `${id} 更早还对你说过话，${route(id)}`, route: route(id) })),
    ...spokenLines(context, slice).map(({ text, speakerId }) => ({
      text,
      route: route(speakerId),
    })),
  ];
}
/** What others said to each other beside me. */
export const overheardLines = (context: Readonly<Record<string, unknown>>): string[] =>
  spokenLines(context, context.overheard).map(({ text }) => text);

/** How far the body is with a plan (`BodyIntentStatus`). */
const BODY_PLAN_STATUS: Readonly<Record<string, string>> = {
  stopped: '（中途停下了）',
  exited: '（提前离开了）',
  completed: '（做完了）',
  cancelled: '（取消了）',
};
/** What somebody is doing now (`AgentActivityKind`). */
const ACTIVITY_NOW: Readonly<Record<string, string>> = {
  travel: '赶路',
  sleep: '睡觉',
  labor: '上工',
  education: '上课',
  production: '做工',
  healthcare: '看病',
};

/** Who somebody is in the shop one stands in. */
const HERE_AS: Readonly<Record<string, string>> = {
  owner: '这家店的老板',
  manager: '这家店的店长',
  staff: '这里的店员',
};

export function hereLines(
  context: Readonly<Record<string, unknown>>,
  nameOf: (id: string) => string,
): string[] {
  const nearby = isObject(context.nearby) ? context.nearby : undefined;
  const people = isObject(context.nearbyPeople) ? list(context.nearbyPeople.items) : [];
  const total = isObject(context.nearbyPeople) ? Number(context.nearbyPeople.total ?? 0) : 0;
  const stage = new Map(
    (nearby === undefined ? [] : list(nearby.people)).map((person) => [
      txt(person.residentId),
      str(person.activityStage),
    ]),
  );
  // Not-listed people are not beside you (except when the context cap showed only the first
  // names, in which case say so and point to look for the complete list): say to someone here
  // works to their face, say to someone absent goes as a private message.
  let lines: string[];
  if (people.length === 0)
    lines =
      total === 0
        ? [
            '在这里的人：0 人（此刻身边没有别人；要当面说话得走到对方所在处，否则给有联系方式的人发私信）',
          ]
        : [`在这里的人：共 ${total} 人（名单未显示，用 query_table(topic="people") 看在场名单）`];
  else {
    const shown = people
      .map((person) => {
        const id = txt(person.id);
        const doing = stage.get(id);
        const role = HERE_AS[txt(person.here ?? '')];
        const seenAs = str(person.seenAs);
        const tags = [
          ...(seenAs === undefined ? [] : [seenAs]),
          ...(role === undefined ? [] : [role]),
          ...(doing !== undefined && doing !== '空闲' ? [doing] : []),
          ...(person.crying === 'hungry' ? ['饿得直哭'] : []),
        ];
        return `${nameOf(id)}${tags.length === 0 ? '' : `[${tags.join('，')}]`}`;
      })
      .join('、');
    lines = [
      `${total > people.length ? `在这里的人（按到场先后，共 ${total} 人，名单只列前 ${people.length} 位；全部在场名单用 query_table(topic="people")）` : `在这里的人（按到场先后，共 ${total} 人；不在名单上的此刻不在你身边）`}：${shown}`,
    ];
  }
  if (nearby !== undefined) {
    const posts = list(nearby.publicPosts).map((item) => oneLine(txt(item.summary ?? '')));
    if (posts.length > 0) lines.push(`这里贴着：${posts.join('；')}`);
  }
  return lines;
}

export function feedLines(context: Readonly<Record<string, unknown>>): string[] {
  const timeLabel = clockLabel(context);
  const feed = isObject(context.stakesFeed) ? list(context.stakesFeed.items) : [];
  return feed.map((item) => `${timeLabel(item.at, item.atLabel)} ${oneLine(txt(item.text ?? ''))}`);
}

export function inboxLines(
  context: Readonly<Record<string, unknown>>,
  nameOf: (id: string) => string,
): string[] {
  // A message is unread until a wake has opened with it, so none of these was shown before.
  const inbox = isObject(context.inbox) ? list(context.inbox.items) : [];
  const more = isObject(context.inbox) ? Number(context.inbox.total ?? 0) - inbox.length : 0;
  const readHint = 'query_table(topic="messages") 读全文';
  const from = (message: Readonly<Record<string, unknown>>) => {
    const group = isObject(message.group) ? message.group : undefined;
    const name = nameOf(txt(message.senderId));
    return group === undefined
      ? `${name} 写来`
      : `${name} 在群「${txt(group.title)}」里说，回话用 talk(group_id="${txt(group.id)}", text="<要说的话>")`;
  };
  const lines = inbox.map(
    (message) =>
      `${from(message)}（${txt(message.id)}${message.truncated ? `，未完，${readHint}` : ''}）：「${oneLine(txt(message.preview ?? ''))}」`,
  );
  if (more > 0) lines.push(`（还有 ${more} 条没看的私信，用 ${readHint}）`);
  return lines;
}

function stakeSignpostLines(context: Readonly<Record<string, unknown>>): string[] {
  const stakes = isObject(context.stakes) ? context.stakes : undefined;
  if (stakes === undefined) return [];
  const items = list(stakes.lines);
  const votes = items.filter((line) => line.relation === 'governance-vote');
  const stockouts = items.filter((line) => line.relation === 'firm-stock');
  // What it is about and how to do it, not how many there are: a count sends them looking.
  const said = (title: string, lines: typeof items, where: string) =>
    lines.length === 0
      ? []
      : [
          `${title}：${lines
            .slice(0, 2)
            .map((line) => cutCleanly(txt(line.text), 130))
            .join('；')}${lines.length > 2 ? `；共 ${lines.length} 项，见 ${where}` : ''}`,
        ];
  return [
    ...said('等你家投票', votes, 'query_table(topic="gov")'),
    ...said('你的店缺货', stockouts, 'query_table(topic="business")'),
  ];
}

export function signpostLines(context: Readonly<Record<string, unknown>>): string[] {
  return stakeSignpostLines(context);
}
