/**
 * The generation-2 resident tools (owner decision 2026-12-12; `specs/SOCIETY_GEN2.md`): about ten
 * typed functions built for a fast small model. Everyday acts are picks from a menu (`look`, then
 * `do` with a handle); two-party matters are one `propose` and one `respond`; amounts are 元 and
 * times "第 N 天 HH:MM" or "3 天后". The `town` tree stays as the fallback for rare queries and the
 * public registers. The array is static, the same for every resident, so it stays in the provider's
 * cached prefix; what changes (the menu, what waits for an answer) is in the brief.
 *
 * Each tool is a thin adapter over the town's own capabilities (identity from the connection's
 * credential): look/do → affordances, propose/respond/appeal → agreements, obligations and cases,
 * go → body.plan, say → messages or face-to-face speech, give → payments or world.give, habit →
 * routines, note → cognition, reminders and memory, org → the organisation areas of the tree.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { ChatTool } from '@aivilization/llm';
import { residentCliResult } from './cliResult';
import type { TownConnection } from './townConnection';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from './residentAgentTools';

const obj = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const s = (description: string, maxLength = 200) => ({ type: 'string', description, maxLength });

export const G2_RESIDENT_TOOLS: readonly ChatTool[] = [
  {
    name: 'look',
    description:
      'Look around: where you are, what you can do here (each line has a handle like hk3x97q and today’s price), and what waits for your answer. app: one city app instead (市集 market, 银行 bank, 职场 jobs, 政务 town hall, 外地 outside market, 组织 your firms, 广场 boards and reviews).',
    parameters: obj({
      app: { type: 'string', enum: ['市集', '银行', '职场', '政务', '外地', '组织', '广场'] },
      more: { type: 'boolean' },
    }),
  },
  {
    name: 'do',
    description:
      'Do one action from your menu by its handle. quantity for goods or hours; amount in 元, to (a person), when (a time) and text (words) when the line asks; maxPrice: the most you accept per unit if the price changed since you looked.',
    parameters: obj(
      {
        handle: s('e.g. hk3x97q', 16),
        quantity: s('e.g. 2', 20),
        amount: s('e.g. 500 元', 20),
        maxPrice: s('e.g. 15 元', 20),
        to: s('Who, when the line asks: a resident ID', 96),
        when: s('When, when the line asks: 第 3 天 18:00, 3 天后, or hours 08:00-16:00', 40),
        text: s('Words, when the line asks (a notice)', 500),
        app: { type: 'string', enum: ['市集', '银行', '职场', '政务', '外地', '组织', '广场'] },
      },
      ['handle'],
    ),
  },
  {
    name: 'go',
    description:
      'Go somewhere: your body walks, waits and rides there. how: walk, transit or auto (walk up to 30 minutes, else ride). maxFare in 元 for a ride.',
    parameters: obj(
      {
        to: s('A place ID', 96),
        how: { type: 'string', enum: ['walk', 'transit', 'auto'] },
        maxFare: s('e.g. 3 元', 20),
      },
      ['to'],
    ),
  },
  {
    name: 'say',
    description:
      'Say something to someone. to: who (a resident ID, or several separated by commas; past 3, the rest overhear). If they are here with you, you say it to their face (others here who are awake may overhear); if not, it goes as a private message, which needs their contact (exchanged before). Without to: to the people here (the first 3 to arrive, awake ones first; the others here who are awake overhear).',
    parameters: obj(
      {
        text: s('What you say', 2000),
        to: s('Resident ID(s), e.g. g2-r07 or g2-r07,g2-r12', 200),
        here: { type: 'boolean', description: 'Only face to face: never a private message' },
      },
      ['text'],
    ),
  },
  {
    name: 'propose',
    description:
      'Propose an agreement to one resident: they see it in their brief and accept, decline or counter. Use a template by its id or Chinese name (loan 借钱, secured-loan 押货借钱, mortgage 房产抵押借钱, sale 买卖, credit-sale 赊账, hire 雇人干活, shift 排班, meet 约见, promise 承诺, iou 欠条) with its values, or write legs. Amounts in 元; a rate times a count is fine ("每小时 18 元 × 8 小时" = 144 元). Times like 第 33 天 18:00 or 3 天后. What is due later becomes an obligation; breaking it is on record and can be taken to a judge.',
    parameters: obj(
      {
        to: s('The resident ID', 96),
        text: s('The offer in your own words', 2000),
        template: s('A template id', 48),
        values: {
          type: 'object',
          description: 'e.g. {"amount": "500 元", "repay": "520 元", "due": "第 33 天 18:00"}',
        },
        legs: {
          type: 'array',
          items: { type: 'object' },
          maxItems: 8,
          description:
            'Without a template: {kind: pay|deliver|deed, from: me|them, amount, commodity, quantity, text, due}',
        },
        expires: s('When the offer lapses; default one day', 40),
        arbitrator: s('A resident both accept as judge of disputes', 96),
        counter: s('The agreement (A-id) this answers', 40),
      },
      ['to', 'text'],
    ),
  },
  {
    name: 'respond',
    description:
      "Answer something waiting for you, by its reference: an offer (A12): accept or decline; a debt you owe (A12.2): pay; a debt owed to you: confirm (the deed was done), forgive, extend (with due), assign (with to) or enforce (take a defaulted debt's pledge).",
    parameters: obj(
      {
        ref: s('A12, A12.2 …', 40),
        answer: {
          type: 'string',
          enum: ['accept', 'decline', 'pay', 'confirm', 'forgive', 'extend', 'assign', 'enforce'],
        },
        due: s('answer=extend: the new due time', 40),
        to: s('answer=assign: the new creditor', 96),
      },
      ['ref', 'answer'],
    ),
  },
  {
    name: 'give',
    description:
      'Give money (amount in 元) or goods (commodity and quantity, in person) to a resident. Money to someone you owe exactly that amount pays that debt (it is then settled); any other money is a gift that asks nothing back and settles nothing. A debt in your 利害账 is paid from your account at its due time by itself.',
    parameters: obj(
      {
        to: s('The resident ID', 96),
        amount: s('e.g. 50 元', 20),
        commodity: s('A good', 96),
        quantity: s('e.g. 2', 20),
        note: s('Why', 300),
      },
      ['to'],
    ),
  },
  {
    name: 'appeal',
    description:
      "Courts: file a case on an agreement or obligation you are party to (the arbitrator it names judges, else the town's elected judge; with the seat empty the case waits for one), or against a person over something with no agreement (against, and cite what it is about: an old account's ID, a fact); answer a case against you; as the judge, rule with remedies (transfer {from,to,amount}, fine {from,amount}, judgment-obligation {debtor,creditor,amount,due}, discharge {obligation}, dismiss); or withdraw your case.",
    parameters: obj(
      {
        action: { type: 'string', enum: ['file', 'answer', 'rule', 'withdraw'] },
        ref: s('A12 / A12.2 to file; C3 otherwise', 40),
        against: s('file without an agreement: the resident ID you sue', 96),
        cite: s('with against: what it is about, e.g. g2-dp-canteen-tables', 200),
        text: s('Your claim, answer or reasons', 2000),
        remedies: { type: 'array', items: { type: 'object' }, maxItems: 6 },
      },
      ['action'],
    ),
  },
  {
    name: 'habit',
    description:
      'Your own habits, run by your body every day until you change them. set: kind sleep (at bedtime, until wake time), eat (when hungry, which food), commute-work (leave at, work until, where) or buy (keep a good in stock at no more than maxPrice). list shows them with their IDs; pause, resume or cancel one by id.',
    parameters: obj(
      {
        action: { type: 'string', enum: ['set', 'list', 'pause', 'resume', 'cancel'] },
        kind: { type: 'string', enum: ['sleep', 'eat', 'commute-work', 'buy'] },
        at: s('sleep: bedtime; commute-work: when to leave. HH:MM, e.g. 22:00', 5),
        until: s('sleep: wake time; commute-work: work until. HH:MM, e.g. 06:30', 5),
        place: s('commute-work or buy: the place ID', 96),
        food: s('eat: the food to eat; buy: the good to keep', 96),
        below: {
          type: 'number',
          description:
            'eat: eat when satiety is below this (0–100, default 40); buy: buy when you hold fewer',
        },
        upTo: { type: 'number', description: 'buy: buy up to this many' },
        maxPrice: s('buy: the most you pay for one, e.g. 4 元', 20),
        id: s('pause, resume, cancel or change: the habit ID from list', 96),
      },
      ['action'],
    ),
  },
  {
    name: 'note',
    description:
      'Your own notebook and reminders: write a note (text; key names the page, and the same key later rewrites it), key alone reads that page, list=true shows every page in full, set a reminder (remind: when, with text), or search your memory (search words).',
    parameters: obj({
      list: { type: 'boolean', description: 'true: every page of your notebook, in full' },
      key: s('A short name for the page; left out, a new page', 96),
      text: s('The note', 4000),
      remind: s('When, e.g. 明天 9:00', 40),
      search: s('Words to find', 200),
    }),
  },
  {
    name: 'wait',
    description:
      'End this wake and choose when you are woken next (a town time like 明天 7:00, or leave it out to wait for something to happen). summary is your handoff to your next wake.',
    parameters: obj(
      { until: s('e.g. 明天 7:00', 40), summary: s('What to remember next time', 2000) },
      ['summary'],
    ),
  },
  {
    name: 'org',
    description:
      'Act in an organisation or the town: collectives, governance (vote, propose, run for office), funds, enterprises. command is a path in the town tree under those areas (e.g. "governance vote"); without args it shows the usage.',
    parameters: obj({ command: s('A path, e.g. governance vote', 200), args: { type: 'object' } }, [
      'command',
    ]),
  },
];

export const G2_TOOL_NAMES: ReadonlySet<string> = new Set(G2_RESIDENT_TOOLS.map((t) => t.name));

type Call = { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> };
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const yuanNumber = (v: unknown): number | undefined => {
  const n =
    typeof v === 'number'
      ? v
      : Number(/^\s*[¥￥]?\s*(\d+(?:\.\d+)?)/u.exec(typeof v === 'string' ? v : '')?.[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const HHMM = (v: unknown) => {
  const m = /(\d{1,2})[:：点](\d{2})?/u.exec(typeof v === 'string' ? v : '');
  return m === null ? undefined : `${m[1]!.padStart(2, '0')}:${m[2] ?? '00'}`;
};
/**
 * `habit set` in the town's routine terms. The tool's own fields are the words a resident uses
 * (bedtime, wake time, where, which food).
 */
function habitSet(args: Readonly<Record<string, unknown>>): Call | { readonly error: string } {
  const kind = str(args.kind);
  const id = str(args.id);
  const below = typeof args.below === 'number' ? args.below : undefined;
  const common = id === undefined ? {} : { id };
  switch (kind) {
    case 'sleep': {
      const at = HHMM(args.at);
      const until = HHMM(args.until);
      if (at === undefined && below === undefined)
        return { error: 'habit sleep: at (bedtime, e.g. 22:00) and until (wake time, e.g. 06:30)' };
      return {
        name: 'habits.set',
        arguments: {
          ...common,
          kind: 'sleep',
          ...(at === undefined ? {} : { triggerAt: at }),
          ...(below === undefined ? {} : { triggerEnergyBelow: below }),
          ...(until === undefined ? {} : { until }),
        },
      };
    }
    case 'eat': {
      const food = str(args.food);
      if (food === undefined) return { error: 'habit eat: food (what you eat, e.g. 大米)' };
      return {
        name: 'habits.set',
        arguments: {
          ...common,
          kind: 'eat',
          foods: [food],
          whenSatietyBelow: below ?? 40,
          quantityPerMeal: 1,
        },
      };
    }
    case 'commute-work': {
      const at = HHMM(args.at);
      const until = HHMM(args.until);
      if (at === undefined || until === undefined)
        return {
          error: 'habit commute-work: at (leave, e.g. 07:30) and until (work until, e.g. 16:00)',
        };
      return {
        name: 'habits.set',
        arguments: {
          ...common,
          kind: 'commute-work',
          leaveAt: at,
          workUntil: until,
          ...(str(args.place) === undefined ? {} : { placeId: str(args.place) }),
          returnHome: true,
        },
      };
    }
    case 'buy': {
      const food = str(args.food) ?? str(args.commodity);
      const maxPrice = yuanNumber(args.maxPrice);
      if (food === undefined || maxPrice === undefined)
        return { error: 'habit buy: food (the good), maxPrice (e.g. 4 元), below and upTo' };
      return {
        name: 'habits.set',
        arguments: {
          ...common,
          kind: 'buy',
          commodity: food,
          whenBelow: below ?? 1,
          upTo: typeof args.upTo === 'number' ? args.upTo : (below ?? 1) + 1,
          maxUnitPrice: maxPrice,
          ...(str(args.place) === undefined ? {} : { placeId: str(args.place) }),
          orSamePlace: true,
        },
      };
    }
    default:
      return { error: 'habit set: kind is sleep, eat, commute-work or buy' };
  }
}

/** The town capability call a generation-2 tool makes, or why it cannot be made. */
export function g2Call(
  name: string,
  args: Readonly<Record<string, unknown>>,
): Call | { readonly error: string } {
  switch (name) {
    case 'look':
      return { name: 'affordances.look', arguments: args };
    case 'do':
      return { name: 'affordances.do', arguments: args };
    case 'go': {
      const to = str(args.to);
      if (to === undefined) return { error: 'go: to is a place ID' };
      const how = args.how === 'walk' || args.how === 'transit' ? args.how : 'auto';
      const maxFare = yuanNumber(args.maxFare) ?? 5;
      const travel =
        how === 'walk'
          ? { mode: 'walk' }
          : how === 'transit'
            ? { mode: 'transit', maxFare, ifUnavailable: 'stop' }
            : { mode: 'auto', walkUpToMinutes: 30, maxFare, ifUnavailable: 'walk' };
      return {
        name: 'body.plan',
        arguments: {
          note: `go to ${to}`,
          validUntil: '6 小时后',
          legs: [{ kind: 'go', to, travel }],
          replace: true,
        },
      };
    }
    case 'say': {
      const text = str(args.text);
      if (text === undefined) return { error: 'say: text' };
      // To one person: the town says it to their face when they are here, else sends it as a
      // private message (gen2 routing). To several, or here=true: face to face only.
      const to = idsIn(args.to);
      if (args.here === true || to.length !== 1)
        return {
          name: 'nearby.speak',
          arguments: { content: text, ...(to.length === 0 ? {} : { recipientIds: to }) },
        };
      return { name: 'messages.send', arguments: { recipientId: to[0], content: text } };
    }
    case 'propose':
      return { name: 'agreements.propose', arguments: args };
    case 'respond': {
      const ref = str(args.ref);
      if (ref === undefined) return { error: 'respond: ref' };
      const answer = args.answer;
      if (answer === 'accept' || answer === 'decline')
        return { name: 'agreements.respond', arguments: { ref, answer } };
      if (answer === 'pay') return { name: 'obligations.settle', arguments: { ref } };
      return {
        name: 'obligations.release',
        arguments: {
          ref,
          act: answer,
          ...(str(args.due) === undefined ? {} : { due: str(args.due) }),
          ...(str(args.to) === undefined ? {} : { to: str(args.to) }),
        },
      };
    }
    case 'give': {
      const to = str(args.to);
      if (to === undefined) return { error: 'give: to' };
      const note = str(args.note) ?? 'a gift';
      const amount = yuanNumber(args.amount);
      if (amount !== undefined)
        return { name: 'payments.transfer', arguments: { targetId: to, amount, note } };
      const commodity = str(args.commodity);
      const quantity = yuanNumber(args.quantity);
      if (commodity === undefined || quantity === undefined)
        return { error: 'give: amount, or commodity and quantity' };
      return {
        name: 'world.give',
        arguments: { targetAgentId: to, commodityName: commodity, quantity, note },
      };
    }
    case 'appeal': {
      const against = str(args.against);
      if (args.action === 'file' && against !== undefined) {
        const cite = idsIn(args.cite);
        if (cite.length === 0)
          return { error: 'appeal file against: cite what it is about (an ID or a fact)' };
        return {
          name: 'cases.file',
          arguments: { against, cite, claim: str(args.text) ?? '' },
        };
      }
      const ref = str(args.ref);
      if (ref === undefined) return { error: 'appeal: ref (or against with cite, to file)' };
      switch (args.action) {
        case 'file':
          return { name: 'cases.file', arguments: { ref, claim: str(args.text) ?? '' } };
        case 'answer':
          return { name: 'cases.answer', arguments: { ref, text: str(args.text) ?? '' } };
        case 'rule':
          return {
            name: 'cases.rule',
            arguments: { ref, text: str(args.text) ?? '', remedies: args.remedies ?? [] },
          };
        case 'withdraw':
          return { name: 'cases.withdraw', arguments: { ref } };
        default:
          return { error: 'appeal: action is file, answer, rule or withdraw' };
      }
    }
    case 'habit':
      switch (args.action) {
        case 'set':
          return habitSet(args);
        case 'list':
          return { name: 'routines.list', arguments: {} };
        case 'pause':
        case 'resume':
        case 'cancel':
          return str(args.id) === undefined
            ? { error: `habit: ${String(args.action)} needs id` }
            : { name: `routines.${String(args.action)}`, arguments: { id: str(args.id) } };
        default:
          return { error: 'habit: action is set, list, pause, resume or cancel' };
      }
    case 'wait': {
      const until = str(args.until);
      return {
        name: 'schedule.wait',
        arguments: {
          summary: str(args.summary) ?? '',
          // Left out: wait for something to happen. Messages, replies and the paced wake still come
          // sooner; the town needs a time, so the latest is one town day from now.
          untilTime: until ?? '1 天后',
        },
      };
    }
    case 'note': {
      if (args.list === true) return { name: 'cognition.list', arguments: {} };
      const search = str(args.search);
      if (search !== undefined) return { name: 'memory.search', arguments: { query: search } };
      const remind = str(args.remind);
      if (remind !== undefined)
        return {
          name: 'schedule.remind',
          arguments: { atTime: remind, text: str(args.text) ?? '' },
        };
      const text = str(args.text);
      // A key alone reads that page (round 3: 23 calls wrote only the key of a page to read it).
      if (text === undefined && str(args.key) !== undefined)
        return { name: 'cognition.list', arguments: { key: noteKey(str(args.key)!) } };
      if (text === undefined)
        return { error: 'note: text (with key to name the page), list=true, remind, or search' };
      // Without a key the note is a page of its own, named by its words.
      const key =
        str(args.key) ?? `note-${createHash('sha256').update(text).digest('hex').slice(0, 12)}`;
      // The notebook's schema asks for the evidence a note rests on; a note of one's own cites none.
      // Notebook keys are ASCII; a name in other words (计划) keeps one stable key of its own and
      // stays readable at the head of the note.
      const ascii = /^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/u.test(key);
      return {
        name: 'cognition.update',
        arguments: {
          key: noteKey(key),
          kind: 'note',
          statement: ascii ? text : `${key}：${text}`,
          evidenceIds: [],
        },
      };
    }
    default:
      return { error: `unknown-tool:${name}` };
  }
}

/** Notebook keys are ASCII; a name in other words (计划) keeps one stable key of its own. */
const noteKey = (key: string) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/u.test(key)
    ? key
    : `note-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;

/** Runs one generation-2 tool call (all but `org`, which the caller routes through the tree). */
export async function executeG2Tool(
  name: string,
  args: Readonly<Record<string, unknown>>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
): Promise<ResidentAgentToolOutcome> {
  const call = g2Call(name, args);
  if ('error' in call)
    return { ok: false, content: JSON.stringify({ ok: false, error: call.error }) };
  try {
    const result = await invoke({ ...call, requestId: randomUUID() }, connection);
    const ok =
      result !== null && typeof result === 'object' && (result as { ok?: unknown }).ok === true;
    return {
      capability: call.name,
      arguments: call.arguments,
      ok,
      content: JSON.stringify(
        withAddendum(
          residentCliResult(call.name, result as never, 'function'),
          ok ? {} : refusalNext(result),
        ),
      ),
    };
  } catch (error) {
    return {
      capability: call.name,
      arguments: call.arguments,
      ok: false,
      content: JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : 'transport-error',
        outcome: 'unknown-check-before-retrying',
      }),
    };
  }
}

const withAddendum = (shown: unknown, extra: Readonly<Record<string, unknown>>) =>
  Object.keys(extra).length === 0 || shown === null || typeof shown !== 'object'
    ? shown
    : { ...(shown as Record<string, unknown>), ...extra };

const idsIn = (value: unknown): string[] =>
  (typeof value === 'string' ? value : '')
    .split(/[\s,，、;；]+/u)
    .map((id) => id.trim())
    .filter(Boolean);

/** A next step for a refusal whose own words do not give one. */
function refusalNext(result: unknown): Record<string, unknown> {
  const raw = (result as { error?: unknown } | null)?.error;
  const error = typeof raw === 'string' ? raw : '';
  if (error.startsWith('direct-message-no-contact'))
    return {
      next: '对方不在你身边，对方没给过你联系方式，也没给你发过消息，私信发不出去。去对方在的地方当面说（对方在身边时 say 就是当面说），见面时在此地菜单把你的联系方式给对方（对方来消息后你就能回），或请认识对方的人引荐。',
    };
  if (error.startsWith('recipient-not-here:'))
    return {
      next: `${error.slice('recipient-not-here:'.length)} 不在你身边。当面说只对在场的人；不在场的人一次给一个人发私信（say to 只写一个 ID）。`,
    };
  if (error.startsWith('recipient-in-transit:') || error === 'in-transit')
    return {
      next: '对方正在路上，听不到当面的话。有联系方式就发私信（say to 对方，不写 here），或等对方到了地方再去当面说。',
    };
  if (error === 'no-one-nearby')
    return {
      next: '这里眼下没有醒着、能听见你的人。想找谁就去对方在的地方，或给有联系方式的人发私信（say to）。',
    };
  return {};
}
