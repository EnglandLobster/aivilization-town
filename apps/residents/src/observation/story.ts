/**
 * The town's days as something to read: `residents story` writes one page a resident, one a
 * matter (an agreement, a firm, a plot, a case, a group) and one for every two people who had
 * dealings, from committed events and the residents' own words. For people only: nothing here is
 * scored, ranked or judged, and nothing goes back to a resident.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  civilizationPaths,
  readCivilizationManifest,
  residentIdentity,
  timeText,
  agreementStatusText,
} from '@aivilization/worker';
import { createTownObserver, observerDayLengthMs, sayings } from '@aivilization/worker/observation';
import { crossingsIn, type Crossing } from './betweenTowns';

type Commit = ReturnType<ReturnType<typeof createTownObserver>['history']['commitOf']>;
type AgreementEvent = NonNullable<Commit['agreementEvents']>[number];
type Agreement = Extract<AgreementEvent, { type: 'AgreementChanged' }>['agreement'];
type Obligation = Extract<AgreementEvent, { type: 'ObligationChanged' }>['obligation'];

type Call = {
  readonly tool: string;
  readonly args: string;
  readonly ok: boolean;
  readonly answer: string;
  readonly mentions: ReadonlySet<string>;
};
/** One answer of the resident's: what they thought, what they said to themselves, what they did. */
type Step = { readonly thought: string; readonly said: string; readonly calls: readonly Call[] };
type Item = {
  readonly at: number;
  /** Whose day it belongs to. */
  readonly people: readonly string[];
  readonly mentions: ReadonlySet<string>;
} & (
  | {
      readonly kind: 'wake';
      readonly head: string;
      readonly steps: readonly Step[];
      readonly left: string;
    }
  | { readonly kind: 'fact' | 'words'; readonly text: string }
);

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};
const words = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown) => (Array.isArray(value) ? value.map(fields) : []);
const oneLine = (text: string, most = 400) => {
  const flat = text.replace(/\s*\n\s*/gu, ' / ');
  return flat.length > most ? `${flat.slice(0, most)}…` : flat;
};
const quoted = (text: string) => text.split('\n').join('\n> ');
const yuan = (cents: number) => `${Math.round(cents) / 100} 元`;

/** Looking something up is told in a few words; the rest is told with its answer. */
const LOOKING = new Set(['query_table', 'recall_memory']);
const AGREEMENT_CHANGES: Record<string, string> = {
  proposed: '提出',
  signed: '有人签了，还没签齐',
  accepted: '谈成，生效',
  declined: '被拒',
  countered: '对方另提了一份',
  withdrawn: '收回',
  expired: '过期没成',
  passed: '房子换了主人，租约跟着过去',
  shortened: '两边说好换成新的，办到新的开始为止',
  ended: '结束',
};
const OBLIGATION_CHANGES: Record<string, string> = {
  created: '欠下',
  fulfilled: '办到了',
  defaulted: '到期没办到',
  forgiven: '被免了',
  extended: '宽限',
  settled: '工钱结清',
  assigned: '债转给别人',
  passed: '跟着房子转给新房东',
  reduced: '还了一部分',
  'brought-forward': '提前到期',
  discharged: '了结',
};
const CASE_CHANGES: Record<string, string> = {
  filed: '告状',
  referred: '改由别人审',
  passed: '跟着房子转给新房东',
  answered: '答辩',
  ruled: '判了',
  withdrawn: '撤诉',
};
const MATTER_ARGUMENTS = ['parcel_id', 'property_id', 'group_id', 'case_id'] as const;
/** Dealings below this are a passing word, not a page of their own. */
const DEALINGS_FOR_A_PAGE = 3;

export type StoryResult = {
  readonly people: number;
  readonly matters: number;
  readonly pairs: number;
  readonly days: number;
};

const CROSSINGS: readonly (readonly [Crossing['kind'], string])[] = [
  ['trade', '买卖'],
  ['letter', '信'],
  ['money', '汇款'],
  ['move', '来往和搬家'],
];

/** One town, or every town of a civilization and a page on what passed between them. */
export function writeStory(input: {
  readonly root: string;
  readonly out: string;
}): StoryResult | Readonly<Record<string, StoryResult>> {
  const { root, out } = input;
  const { manifest } = civilizationPaths(root);
  if (!existsSync(manifest)) return writeTownStory(input).result;
  const results: Record<string, StoryResult> = {};
  const crossings: (Crossing & { readonly time: string })[] = [];
  const towns: string[] = [];
  for (const townId of Object.keys(readCivilizationManifest(root).towns).sort()) {
    const { result, name, passed } = writeTownStory({
      root: civilizationPaths(root).town(townId),
      out: join(out, townId),
    });
    results[townId] = result;
    towns.push(
      `- [${name}](${townId}/目录.md)：${result.people} 人的页，${result.matters} 件事，${result.pairs} 对来往`,
    );
    crossings.push(...passed.filter(({ told }) => told));
  }
  crossings.sort((a, b) => a.at - b.at);
  writeFileSync(
    join(out, '目录.md'),
    [
      `# ${towns.length} 个镇`,
      towns.join('\n'),
      '## 镇与镇之间',
      ...CROSSINGS.map(([kind, title]) => {
        const own = crossings.filter((one) => one.kind === kind);
        return `### ${title}\n\n${own.map(({ time, text }) => `- ${time} ${text}`).join('\n') || '没有。'}`;
      }),
    ].join('\n\n') + '\n',
    { mode: 0o600 },
  );
  return results;
}

function writeTownStory(input: { readonly root: string; readonly out: string }) {
  const { root, out } = input;
  const observer = createTownObserver({ root });
  observer.refresh();
  const { history } = observer;
  const state = history.currentState;
  const { manifest } = history;
  const dayMs = observerDayLengthMs(manifest);
  const residents = Object.keys(state.residents);
  const nameOf = (id: string) => residentIdentity(state, manifest, id)?.displayName ?? id;
  const shared = new Set(residents.map(nameOf).filter((name, at, all) => all.indexOf(name) !== at));
  /** A name alone, with the ID where two people share it. */
  const who = (id: string) => {
    const firm = state.world.enterprises[id.replace(/^enterprise:/u, '')];
    if (firm !== undefined) return `「${firm.name}」`;
    const name = nameOf(id);
    return shared.has(name) ? `${name}（${id}）` : name;
  };
  const place = (id: string | undefined) =>
    id === undefined ? '' : (state.world.locations[id]?.name ?? id);
  const time = (at: number) => timeText(at, dayMs);
  const clock = (at: number) => time(at).replace(/^第 \d+ 天 /u, '');
  const dayOf = (at: number) => Math.floor(at / dayMs) + 1;

  const agreements = new Map<string, Agreement>();
  const matters = new Map<string, string>();
  const known = new Set([...residents, ...Object.keys(state.world.enterprises)]);
  const mentionsIn = (...texts: string[]): Set<string> => {
    const found = new Set<string>();
    for (const text of texts)
      for (const [token] of text.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}_.:-]*/gu)) {
        const id = token.replace(/^enterprise:/u, '').replace(/[.:-]+$/u, '');
        if (known.has(id) || matters.has(id)) found.add(id);
        const whole = id.replace(/\.\d+$/u, '');
        if (matters.has(whole)) found.add(whole);
      }
    return found;
  };

  const items: Item[] = [];
  const fact = (
    at: number,
    people: readonly string[],
    text: string,
    about: readonly string[] = [],
  ) =>
    items.push({
      kind: 'fact',
      at,
      people: [...new Set(people)].filter((id) => id in state.residents),
      mentions: new Set([...people, ...about]),
      text,
    });
  const spoke = (at: number, from: string, to: readonly string[], how: string, content: string) =>
    items.push({
      kind: 'words',
      at,
      people: [from, ...to],
      mentions: new Set([from, ...to]),
      text: `**${who(from)}** ${how}${to.length === 0 ? '' : `${to.map(who).join('、')}`}：“${content.trim()}”`,
    });

  const owed = (one: Obligation) =>
    `${who(one.debtorId)} 欠 ${who(one.creditorId)}：${
      one.content.kind === 'money'
        ? yuan(one.content.amountCents)
        : one.content.kind === 'goods'
          ? `${one.content.commodity} ×${one.content.quantity}`
          : one.content.kind === 'deed'
            ? one.content.text
            : '工资'
    }，${time(one.dueAt)} 到期`;

  // The committed events: what is a fact whoever tells it.
  const turns = new Map<string, { actorId: string; at: number; summary: string }>();
  const nthOf = new Map<string, number>();
  const proposals: string[] = [];
  const groupTitles = new Map<string, string>();
  for (const commit of history.commits(1, history.revision)) {
    for (const turn of commit.turns ?? [])
      if (turn.status !== 'running' && turn.requeued !== true)
        turns.set(turn.id, { actorId: turn.actorId, at: turn.startedAt, summary: turn.summary });
    for (const said of commit.inPersonStatements ?? [])
      spoke(said.at, said.speakerId, said.recipientIds, '当面对', said.content);
    for (const event of commit.informationEvents ?? []) {
      if (event.type === 'DocumentCreated' && event.document.authorId in state.residents)
        spoke(
          commit.at,
          event.document.authorId,
          [],
          `发帖${event.document.title ? `《${event.document.title}》` : ''}`,
          event.document.content,
        );
    }
    for (const event of commit.groupEvents ?? [])
      groupTitles.set(event.group.id, event.group.title);
    for (const said of sayings(
      (commit.informationEvents ?? []).flatMap((event) =>
        event.type === 'MessageSent' ? [event.message] : [],
      ),
    ))
      spoke(
        said.sentAt,
        said.senderId,
        said.heardBy,
        said.groupId === undefined
          ? '发私信给'
          : `在群「${groupTitles.get(said.groupId) ?? said.groupId}」里说，在群里的有`,
        said.content,
      );
    for (const event of commit.agreementEvents ?? []) {
      if (event.type === 'AgreementChanged') {
        const { agreement: one, change } = event;
        const parties = [one.proposerId, ...one.counterpartyIds];
        agreements.set(one.id, one);
        matters.set(one.id, `约定 ${one.id}：${oneLine(one.text, 30)}`);
        if (change === 'proposed') {
          const form = one.templateId ?? one.legs.map((leg) => leg.kind).join('+');
          const nth = (nthOf.get(`${one.proposerId} ${form}`) ?? 0) + 1;
          nthOf.set(`${one.proposerId} ${form}`, nth);
          proposals.push(one.id, form, String(nth));
        }
        const by = change === 'declined' && one.declinedBy ? `（${who(one.declinedBy)}）` : '';
        fact(
          commit.at,
          parties,
          `约定 ${one.id} ${change === 'ended' ? agreementStatusText(one) : (AGREEMENT_CHANGES[change] ?? change)}${by}｜${who(one.proposerId)} 提给 ${one.counterpartyIds.map(who).join('、')}：“${oneLine(one.text, 600)}”`,
          [one.id],
        );
      } else if (event.type === 'ObligationChanged') {
        const { obligation: one, change } = event;
        const how =
          event.by === 'auto' ? '（到点自动办的）' : event.by === 'judge' ? '（判的）' : '';
        fact(
          commit.at,
          [one.debtorId, one.creditorId],
          `${one.id} ${OBLIGATION_CHANGES[change] ?? change}${how}｜${owed(one)}`,
          [one.source.id],
        );
      } else if (event.type === 'CaseChanged') {
        const { case: one, change } = event;
        matters.set(one.id, `案子 ${one.id}：${oneLine(one.claim, 30)}`);
        const text =
          change === 'answered' ? one.answer : change === 'ruled' ? one.ruling?.text : one.claim;
        fact(
          commit.at,
          [one.filerId, one.respondentId],
          `案子 ${one.id} ${CASE_CHANGES[change] ?? change}｜${who(one.filerId)} 告 ${who(one.respondentId)}：“${oneLine(text ?? '', 600)}”`,
          [one.id, one.subject.kind === 'wrong' ? '' : one.subject.id.replace(/\.\d+$/u, '')],
        );
      } else if (event.type === 'CertificateChanged') {
        const c = event.certificate;
        if (event.change === 'issued' || event.change === 'bought' || event.change === 'resold')
          fact(
            commit.at,
            [c.issuerId],
            `凭证 ${c.id}（${c.kind}）${event.change}：${c.text}，每份 ${yuan(c.priceCents)}，已发 ${c.unitsSold}/${c.unitsTotal} 份`,
            [c.id],
          );
      } else if (event.type === 'SecurityChanged')
        fact(
          commit.at,
          [event.security.grantorId, event.security.holderId],
          `担保 ${event.security.id}：${event.change}`,
          [event.security.agreementId],
        );
    }
    for (const event of commit.worldEvents ?? [])
      if (event.type === 'ResidentCommerceCommitted')
        for (const one of event.payload.events)
          if (one.type === 'PaymentReceiptRecorded')
            fact(
              one.receipt.at,
              [one.receipt.fromId, one.receipt.toId],
              `${who(one.receipt.fromId)} 付给 ${who(one.receipt.toId)} ${yuan(one.receipt.amount)}${one.receipt.note ? `（${oneLine(one.receipt.note, 80)}）` : ''}`,
            );
  }
  const federation = manifest.townDefinition?.civ?.trade?.federation;
  const town = (id: string) => federation?.townNames[id] ?? id;
  function* events() {
    for (const { at, worldEvents = [] } of history.commits(1, history.revision))
      for (const event of worldEvents) yield { at, event };
  }
  const passed = crossingsIn(events(), { who, town }).map((one) => ({
    ...one,
    time: time(one.at),
  }));
  // Letters are told where they were written, like any other message.
  for (const one of passed) if (one.kind !== 'letter') fact(one.at, one.people, one.text);
  const milestones = [...history.incidents.recent(history.revision, Number.MAX_SAFE_INTEGER)]
    .reverse()
    .filter((one) => !['买卖', '驿站', '案件'].includes(one.topic));
  for (const one of milestones)
    fact(one.at, one.people, `${one.title}${one.location ? `（${place(one.location)}）` : ''}`);
  const today = new Map<number, string[]>();
  for (const one of milestones) {
    const day = dayOf(one.at);
    const people = one.people
      .filter((id) => id in state.residents)
      .map(who)
      .join('、');
    today.set(day, [...(today.get(day) ?? []), `${clock(one.at)} ${people} ${one.title}`]);
  }

  // The wakes: what each resident saw, thought, said and did, in their own words.
  const agentDirectory = join(root, 'agent');
  const traces = residents.flatMap((id) => {
    const directory = join(agentDirectory, id);
    return existsSync(directory)
      ? readdirSync(directory)
          .filter((file) => /^turn-.*\.json$/u.test(file))
          .map((file) => ({
            id,
            trace: fields(JSON.parse(readFileSync(join(directory, file), 'utf8'))),
          }))
      : [];
  });
  for (const { trace } of traces)
    for (const message of list(trace.messages))
      if (message.role === 'tool')
        for (const name of MATTER_ARGUMENTS) {
          const id = words(fields(parsed(words(message.arguments)))[name]);
          if (id !== '' && !matters.has(id))
            matters.set(
              id,
              `${name === 'group_id' ? '群' : name === 'case_id' ? '案子' : '地和房'} ${id}`,
            );
        }
  for (const firm of Object.values(state.world.enterprises))
    matters.set(firm.enterpriseId, `店 ${firm.name}`);
  const traced = new Set<string>();
  for (const { id, trace } of traces) {
    const messages = list(trace.messages);
    traced.add(words(trace.turnId));
    const answers = new Map(
      messages.filter((one) => one.role === 'tool').map((one) => [words(one.callId), one]),
    );
    const brief = messages.filter((one) => one.role === 'user').map((one) => words(one.content));
    const said = (pattern: RegExp) =>
      brief.map((one) => pattern.exec(one)?.[1]).find(Boolean) ?? '';
    const steps = messages
      .filter((one) => one.role === 'assistant')
      .map(
        (one): Step => ({
          thought: words(one.reasoningContent),
          said: words(one.content),
          calls: list(one.toolCalls).map((call): Call => {
            const answer = answers.get(words(call.id)) ?? {};
            const text = words(answer.output) || words(answer.error);
            return {
              tool: words(call.name),
              args: words(call.arguments),
              ok: answer.ok === true,
              answer: text,
              mentions: LOOKING.has(words(call.name))
                ? new Set()
                : mentionsIn(words(call.arguments), text),
            };
          }),
        }),
      );
    const at = Number(trace.simulationTime ?? 0);
    items.push({
      kind: 'wake',
      at,
      people: [id],
      mentions: new Set(steps.flatMap((step) => step.calls.flatMap((call) => [...call.mentions]))),
      head: `在${said(/地点：([^；\n]+)/u).replace(/（[^）]*）$/u, '') || '？'}｜${said(/为什么醒：([^\n]+)/u) || '醒来'}｜${said(/身体：([^\n]+)/u)}`,
      steps,
      left: turns.get(words(trace.turnId))?.summary ?? '',
    });
  }
  for (const [turnId, turn] of turns)
    if (!traced.has(turnId) && turn.summary !== '')
      fact(turn.at, [turn.actorId], `照习惯做的，没有细想：${oneLine(turn.summary)}`);
  // Stable: what happened at one instant keeps the order it was recorded in.
  items.sort((a, b) => a.at - b.at);

  const callText = (call: Call) => {
    if (LOOKING.has(call.tool)) {
      const args = fields(parsed(call.args));
      return `- 查了 ${[args.topic, args.scope, args.filter, args.query].map(words).filter(Boolean).join(' / ')}`;
    }
    const { text, to_person: to } = fields(parsed(call.args));
    if (call.tool === 'talk' && call.ok)
      return `- 说${words(to) === '' ? '' : `（对 ${who(words(to))}）`}：“${words(text)}”`;
    return `- ${call.ok ? '✓' : '✗ 没办成'} ${call.tool} ${oneLine(call.args, 500)}\n  → ${oneLine(call.answer)}`;
  };
  const stepText = (step: Step) =>
    [
      step.thought && `> 想：${quoted(step.thought)}`,
      step.said && `说给自己：${step.said}`,
      step.calls.map(callText).join('\n'),
    ]
      .filter(Boolean)
      .join('\n\n');
  /** The whole wake, or of it only the steps `about` picks. */
  const render = (item: Item, about?: (step: Step) => boolean): string => {
    if (item.kind !== 'wake') return `- ${clock(item.at)} ${item.text}`;
    const steps = about === undefined ? item.steps : item.steps.filter(about);
    return [
      `### ${clock(item.at)} ${who(item.people[0]!)} ${item.head}`,
      ...steps.map(stepText),
      about === undefined && item.left ? `留给下次的自己：${item.left}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  };
  const byDay = (
    title: string,
    own: readonly Item[],
    about: (item: Item) => ((step: Step) => boolean) | undefined = () => undefined,
  ) => {
    const pages = [`# ${title}`];
    let day = 0;
    for (const item of own) {
      if (dayOf(item.at) !== day) pages.push(`## 第 ${(day = dayOf(item.at))} 天`);
      pages.push(render(item, about(item)));
    }
    return `${pages.join('\n\n')}\n`;
  };
  const save = (folder: string, name: string, text: string) => {
    mkdirSync(join(out, folder), { recursive: true, mode: 0o700 });
    const file = `${name.replace(/[^\p{L}\p{N}_.-]+/gu, '-').slice(0, 80)}.md`;
    writeFileSync(join(out, folder, file), text, { mode: 0o600 });
    return `${folder}/${file}`;
  };

  const index = { people: [] as string[], matters: [] as string[], pairs: [] as string[] };
  for (const id of residents) {
    const own = items.filter((item) => item.people.includes(id));
    if (own.length === 0) continue;
    const file = save('人', `${nameOf(id)}-${id}`, byDay(`${nameOf(id)}（${id}）`, own));
    const count = (kind: Item['kind']) => own.filter((item) => item.kind === kind).length;
    index.people.push(
      `- [${nameOf(id)}（${id}）](${file})：醒来 ${count('wake')} 次，说话和听人说话 ${count('words')} 回`,
    );
  }
  for (const [id, title] of matters) {
    const own = items.filter((item) => item.mentions.has(id));
    const people = new Set(own.flatMap((item) => item.people));
    if (own.length < 2 || (!agreements.has(id) && people.size < 2)) continue;
    const about = (step: Step) => step.calls.some((call) => call.mentions.has(id));
    const file = save(
      '事',
      id,
      byDay(title, own, () => about),
    );
    index.matters.push(
      `- ${time(own[0]!.at)} 起 [${title}](${file})：${[...people].map(who).join('、')}`,
    );
  }
  const pairs = new Map<string, Item[]>();
  for (const item of items) {
    const from = item.people[0];
    if (from === undefined) continue;
    for (const to of new Set([...item.mentions, ...item.people])) {
      if (to === from || !(to in state.residents)) continue;
      const pair = [from, to].sort().join(' ');
      pairs.set(pair, [...(pairs.get(pair) ?? []), item]);
    }
  }
  for (const [pair, dealings] of pairs) {
    if (dealings.length < DEALINGS_FOR_A_PAGE) continue;
    const [a, b] = pair.split(' ') as [string, string];
    // Beside the dealings, what either thought of the other, in the steps that name them.
    const names = (step: Step, id: string) =>
      step.calls.some((call) => call.mentions.has(id)) ||
      `${step.thought}\n${step.said}`.includes(nameOf(id));
    const about = (item: Item) => (step: Step) => names(step, item.people[0] === a ? b : a);
    const own = items.filter((item) =>
      item.kind === 'wake'
        ? (item.people[0] === a || item.people[0] === b) && item.steps.some(about(item))
        : dealings.includes(item),
    );
    const file = save(
      '两个人',
      `${nameOf(a)}-${nameOf(b)}-${a}-${b}`,
      byDay(`${who(a)} 和 ${who(b)}`, own, about),
    );
    index.pairs.push(`- [${who(a)} 和 ${who(b)}](${file})：${dealings.length} 次来往`);
  }

  const days = dayOf(Math.max(0, history.simulationTime - 1));
  const rows: string[] = [];
  for (let at = 0; at < proposals.length; at += 3) {
    const one = agreements.get(proposals[at]!)!;
    rows.push(
      `| ${time(one.proposedAt)} | [${one.id}](事/${one.id}.md) | ${who(one.proposerId)} | ${one.counterpartyIds.map(who).join('、')} | ${proposals[at + 1]} | ${proposals[at + 2]} | ${one.ended === undefined ? (AGREEMENT_CHANGES[one.status] ?? (one.status === 'open' ? '还没答复' : one.status)) : agreementStatusText(one)} | ${oneLine(one.text, 60).replaceAll('|', '／')} |`,
    );
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(out, '目录.md'),
    [
      `# 镇上的 ${days} 天`,
      '只写已经发生的事和居民自己的话，不打分，也不给居民看。日常买卖和身体变化不单列，在各人的页里。',
      '## 每天的大事',
      ...Array.from({ length: days }, (_, at) => {
        const own = items.filter((item) => dayOf(item.at) === at + 1);
        const count = (kind: Item['kind']) => own.filter((item) => item.kind === kind).length;
        return `### 第 ${at + 1} 天\n\n醒来 ${count('wake')} 次，说话发帖 ${count('words')} 句。\n\n${(today.get(at + 1) ?? ['没有记到大事']).map((line) => `- ${line}`).join('\n')}`;
      }),
      '## 约定',
      '“第几次”是同一个人第几次提出同一种约定。',
      rows.length === 0
        ? '没有人提过约定。'
        : `| 时间 | 编号 | 谁提的 | 提给谁 | 哪一种 | 第几次 | 结果 | 原话 |\n|---|---|---|---|---|---|---|---|\n${rows.join('\n')}`,
      '## 一件一件的事',
      index.matters.join('\n') || '没有。',
      '## 两个人之间',
      index.pairs.join('\n') || '没有。',
      '## 每个人',
      index.people.join('\n'),
    ].join('\n\n') + '\n',
    { mode: 0o600 },
  );
  return {
    name: federation === undefined ? '镇' : town(federation.townId),
    passed,
    result: {
      people: index.people.length,
      matters: index.matters.length,
      pairs: index.pairs.length,
      days,
    } satisfies StoryResult,
  };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
