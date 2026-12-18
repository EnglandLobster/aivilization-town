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
import { APPEAL_USAGE_TEXT } from '@aivilization/worker';
import { residentCliResult } from './cliResult';
import type { TownConnection } from './townConnection';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from './residentAgentTools';
import { menuHandleAddendum } from './menuHandleHints';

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
      'Look: menu here (or one app with app) — full lines with [handle], price, shortest example — plus pending answers. object/category/place filter; shown/total/nextCursor page. 广场: object=<board> category=最新帖子 reads its posts.',
    parameters: obj({
      app: {
        type: 'string',
        enum: ['市集', '银行', '职场', '政务', '外地', '组织', '广场', '网购'],
      },
      more: { type: 'boolean', description: 'Full first page (~20 lines)' },
      object: s('Kind: good, board, post, job, firm, person', 96),
      category: s('Kind: 买, 卖, 工作, 看帖, 最新帖子', 64),
      place: s('Place ID or name', 96),
      cursor: s('Previous nextCursor (plain digits)', 120),
      limit: { type: 'number', description: 'Per page (default 7, max 30)' },
    }),
  },
  {
    name: 'do',
    description:
      'Do one menu action by its [handle]; stable when price or shelf changes. A worse price than seen or short stock is refused with the current line and menuNow; use maxPrice to accept a rise. quantity=goods/hours, amount=元, to=resident ID, when=time, text=words, maxPrice=limit. Returns one receipt.',
    parameters: obj(
      {
        handle: s('Handle inside [ ] at the start of a menu line', 16),
        quantity: s('e.g. 2', 20),
        amount: s('e.g. 500 元', 20),
        maxPrice: s('e.g. 15 元', 20),
        to: s('Resident ID, when the line asks', 96),
        when: s('第 3 天 18:00, 3 天后, 08:00-16:00', 40),
        text: s('Words, when the line asks', 500),
        app: {
          type: 'string',
          enum: ['市集', '银行', '职场', '政务', '外地', '组织', '广场', '网购'],
        },
      },
      ['handle'],
    ),
  },
  {
    name: 'go',
    description:
      'Go somewhere: your body walks, rides an electric bike, waits for the bus or takes it. to is a place ID or name (or a resident name to go where they are); if several places match, the refusal lists them. how: walk, ebike (骑车; needs a 电动车 in use), transit or auto (auto rides your 电动车 first when you have one, else walks up to 30 minutes, else takes the bus). maxFare in 元 for a bus ride.',
    parameters: obj(
      {
        to: s('Place ID or place/resident name', 96),
        how: { type: 'string', enum: ['walk', 'ebike', 'transit', 'auto'] },
        maxFare: s('e.g. 3 元', 20),
      },
      ['to'],
    ),
  },
  {
    name: 'say',
    description:
      'Say words to someone. to one ID from your dossier: a private message, said in person automatically when they are here. to several IDs or here=true: face-to-face only, to people here now and not travelling (past 3 named; awake others may overhear). Without to: the people here (first 3 awake). 身边所见 or look shows who is here; do not set here=true for someone not shown as here.',
    parameters: obj(
      {
        text: s('What you say', 2000),
        to: s('Resident ID(s) from your dossier, comma-separated', 200),
        here: {
          type: 'boolean',
          description: 'Face-to-face to people here now; leave out for one ID (private message)',
        },
      },
      ['text'],
    ),
  },
  {
    name: 'propose',
    description:
      'Propose an agreement to one resident (accept/decline/counter). Use EITHER template+values OR legs; values are strings with units; yuan is TOTAL 元 unless 日薪/每份; times "第 3 天 18:00"/"3 天后". Templates: loan 借钱 {amount 借出总额元,repay 归还总额元,due} (you lend, they repay); secured-loan 押货借钱 +collateral 货名,collateralQuantity; mortgage 房产抵押借钱 +property 房产ID; sale 买卖 {commodity,quantity,price 总价元} (you deliver, they pay now); credit-sale 赊账 +due; hire 雇人干活 {task,wage 总额元,due} (they act, you pay); shift 排班 {occupation,place,leaveAt,workUntil}; employ 长期雇工 (you boss; place=your firm ID) +wage 日薪元,payEvery 天,until; apply-job 应聘 (ask their boss; place=their firm ID) same; meet 约见 {plan,at}; promise 承诺 {what,due}; iou 欠条 {amount,due}. Legs: [{kind:pay|deliver|deed|pledge|habit|employ,from:me|them,...}]. Never guess terms. Due later=obligation; default on record; appeal judge.',
    parameters: obj(
      {
        to: s('The resident ID', 96),
        text: s('The offer in your own words', 2000),
        template: s('Template id or Chinese name (with values, not legs)', 48),
        values: {
          type: 'object',
          description:
            'Chosen template fields, e.g. {"amount":"500 元","repay":"520 元","due":"第 33 天 18:00"}',
        },
        legs: {
          type: 'array',
          items: { type: 'object' },
          maxItems: 8,
          description:
            'Without template: {kind: pay|deliver|deed|pledge|habit|employ, from: me|them, amount, commodity, quantity, text, due,...}',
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
      'Send money (amount in 元) to a resident, an enterprise (enterprise:<id> or its id) or the town public account (public), from anywhere; or give goods (commodity+quantity, in person) to another resident. to is the exact ID from your dossier or 身边所见 (never a name or yourself). purpose classifies the payment: family|gift|debt|goods|wages|remittance|rent|medical|fee|other; ref optionally links an activity/agreement/order. Exactly the amount you owe them pays that debt; other money is a transfer. Due debts in 利害账 are paid automatically at due time.',
    parameters: obj(
      {
        to: s('Recipient: resident ID, enterprise:<id>, or public', 96),
        amount: s('e.g. 50 元', 20),
        purpose: s('family|gift|debt|goods|wages|remittance|rent|medical|fee|other', 24),
        ref: s('Optional linked activity/agreement/service-order ID', 160),
        asEnterpriseId: s('Pay from this enterprise’s account (you manage it)', 96),
        commodity: s('A good (goods are handed over in person)', 96),
        quantity: s('e.g. 2', 20),
        note: s('Why', 300),
      },
      ['to'],
    ),
  },
  {
    name: 'appeal',
    description:
      'Courts: action=file on an agreement/obligation you are party to (ref A12/A12.2) or against a resident (against, cite=[IDs/facts]); answer (ref C3); rule as judge (ref C3, remedies 1-6 objects: kind=transfer from,to,amount; fine from,amount; judgment-obligation debtor,creditor,amount,due; discharge obligation; dismiss; share-transfer property,from,to,amount); withdraw (ref). File/answer/rule need text; amounts in 元, due a town time.',
    parameters: obj(
      {
        action: { type: 'string', enum: ['file', 'answer', 'rule', 'withdraw'] },
        ref: s('A12 / A12.2 to file; C3 otherwise', 40),
        against: s('file without an agreement: the resident ID you sue', 96),
        cite: s('with against: an order/agreement record ID or a fact (not a stale ID)', 200),
        text: s('Your claim, answer or reasons', 2000),
        remedies: { type: 'array', items: { type: 'object' }, maxItems: 6 },
      },
      ['action'],
    ),
  },
  {
    name: 'habit',
    description:
      'Your own habits, run by your body every day until you change them. set: kind sleep (at bedtime, until wake time), eat (when hungry, which food), commute-work (leave at, work until, where) or buy (keep a good in stock at no more than maxPrice; supplier buys only from that supplier and stops and wakes you if they sell out, raise the price above maxPrice or you lack the money). To change a habit pass id and revision from list; list shows them with IDs; pause, resume or cancel one by id.',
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
        supplier: s('buy: supplier resident ID or name; buy only from them', 96),
        id: s('pause, resume, cancel or change: the habit ID from list', 96),
        revision: { type: 'number', description: 'change by id: the habit revision from list' },
      },
      ['action'],
    ),
  },
  {
    name: 'note',
    description:
      'Your notebook (one use): write/overwrite a page with text (key names it); key alone reads it; list=true lists pages; remind+text sets a reminder; search finds in memory. Fixed keys: self (自述页 maps here; never write "self/自述页") and goal (目标). Handoff is saved automatically; never write a note for it.',
    parameters: obj({
      list: { type: 'boolean', description: 'List every page' },
      key: s('Page name; without text, reads it', 96),
      text: s('Note text', 4000),
      remind: s('Reminder time, e.g. 明天 9:00', 40),
      search: s('Words to search in memory', 200),
    }),
  },
  {
    name: 'wait',
    description:
      'End this wake and choose when you are woken next (a town time like 明天 7:00, or leave it out to wait for something to happen). Open tasks can continue next wake; summary is your handoff.',
    parameters: obj(
      { until: s('e.g. 明天 7:00', 40), summary: s('What to remember next time', 2000) },
      ['summary'],
    ),
  },
  {
    name: 'org',
    description:
      'Act in an organisation or the town: collectives, governance (vote, propose, run for office), funds, enterprises. command is an English town-tree path (e.g. "governance vote"; "组织"/"政务" alone shows that app menu); without args it shows usage.',
    parameters: obj({ command: s('A path, e.g. governance vote', 200), args: { type: 'object' } }, [
      'command',
    ]),
  },
];

export const G2_TOOL_NAMES: ReadonlySet<string> = new Set(G2_RESIDENT_TOOLS.map((t) => t.name));

/**
 * resident-memory-v2's generation-2 tools: the same surface with `note` replaced by append-only
 * `remember` and read-only `recall`, and `wait`'s summary narrowed to one sentence saying where
 * the resident stopped (<=80 chars). No static page write/read/list exists in this table.
 */
/** resident-memory-v2.5 optional recall/remember fields; names and tool count never change. */
const REMEMBER_V25_FIELDS: Record<string, unknown> = {
  turningPoint: { type: 'boolean', description: 'Optional: first-person turning point' },
  stance: { type: 'string', enum: ['guess'], description: 'Optional: guess marks my own guess' },
  occurredAt: s('Optional: event time', 24),
  learnedAt: s('Optional: learned time', 24),
  validUntil: s('Optional: stale after this time', 24),
  supersedes: s('Optional: J#/E# or text corrected', 120),
};
const RECALL_V25_FIELDS: Record<string, unknown> = {
  fromDay: { type: 'number', description: 'Optional: earliest day (1-based)' },
  toDay: { type: 'number', description: 'Optional: day upper bound (exclusive)' },
  fromMs: { type: 'number', description: 'Optional: earliest sim time (ms)' },
  toMs: { type: 'number', description: 'Optional: sim time (ms) upper bound' },
  provenance: {
    type: 'string',
    enum: ['witnessed', 'told', 'hearsay', 'guess'],
    description: 'Optional: only this source grade',
  },
  includeLifeSpine: {
    type: 'boolean',
    description: 'Optional: include milestones (default true)',
  },
};
const G2_REMEMBER_TOOL: ChatTool = {
  name: 'remember',
  description:
    "Append one sentence (text, <=120 chars) to today's memory for yourself. about names a person, place or agreement (ID or name); unresolved words are kept as written. when marks it as a worry, and a time like 明天 8:00 also sets a reminder. Optional: turningPoint, stance=guess, occurredAt/learnedAt/validUntil, supersedes. Returns only that it was noted; it is not shown back in this wake and is sorted into your memory when you sleep.",
  parameters: obj(
    {
      text: s('One sentence to remember (<=120 chars)', 120),
      about: s('Optional: person/place/agreement ID or name', 96),
      when: s('Optional: a time like 明天 8:00, or a cue like 下次见到他', 60),
      ...REMEMBER_V25_FIELDS,
    },
    ['text'],
  ),
};
const G2_RECALL_TOOL: ChatTool = {
  name: 'recall',
  description:
    'Search your own memory: old experiences as you wrote them, your memory blocks, notes from today and life-spine milestones. Give query words, or person/place/about (ID or name); optional fromDay/toDay/fromMs/toMs, provenance, includeLifeSpine. Read-only; returns at most 5 matching entries with anchors, times and source labels.',
  parameters: obj({
    query: s('Words to search in your experiences and memory', 200),
    person: s('Person ID or name', 96),
    place: s('Place ID or name', 96),
    about: s('Agreement/record ID or words', 96),
    ...RECALL_V25_FIELDS,
  }),
};
/**
 * `resident-associative-recall-v1`: the extended read-only recall variant. Names and tool count
 * stay identical; only optional lookup fields for place/goods/time/activity are added. Base
 * `G2_RECALL_TOOL` and `G2_RESIDENT_TOOLS_V2` remain byte-identical when the switch is off.
 */
const G2_RECALL_TOOL_ASSOCIATIVE: ChatTool = {
  ...G2_RECALL_TOOL,
  description:
    'Search your own memory: old experiences as you wrote them, your memory blocks, notes from today and life-spine milestones. Give query words, or person/place/about, or goods/category/subcategory/experience/time/activity (ID or name); optional fromDay/toDay/fromMs/toMs, provenance, includeLifeSpine. Read-only; returns at most 5 matching entries with anchors, times and source labels.',
  parameters: obj({
    query: s('Words to search in your experiences and memory', 200),
    person: s('Person ID or name', 96),
    place: s('Place ID or name', 96),
    about: s('Agreement/record ID or words', 96),
    goods: s('Optional: goods/product or thing to look for', 96),
    category: s('Optional: goods category', 64),
    subcategory: s('Optional: goods subcategory', 64),
    experience: s('Optional: one particular experience with a thing or place', 96),
    time: s('Optional: season, festival, weather or date words', 96),
    activity: s('Optional: activity words, e.g. 走路、上班、吃饭', 64),
    ...RECALL_V25_FIELDS,
  }),
};
const G2_WAIT_V2_TOOL: ChatTool = {
  name: 'wait',
  description:
    'End this wake and choose when you are woken next (a town time like 明天 7:00, or leave it out to wait for something to happen). summary is one sentence saying where you stopped (<=80 chars), not a todo list; unfinished things can continue next wake.',
  parameters: obj(
    {
      until: s('e.g. 明天 7:00', 40),
      summary: s('One sentence: where you stopped (<=80 chars)', 80),
    },
    ['summary'],
  ),
};
export const G2_RESIDENT_TOOLS_V2: readonly ChatTool[] = G2_RESIDENT_TOOLS.flatMap((tool) => {
  if (tool.name === 'note') return [G2_REMEMBER_TOOL, G2_RECALL_TOOL];
  if (tool.name === 'wait') return [G2_WAIT_V2_TOOL];
  return [tool];
});

/**
 * resident-intentions-v1 / resident-temperament-v1 extend `remember` with optional fields only;
 * no tool is added and tool names stay the same. Old towns keep `G2_RESIDENT_TOOLS_V2` byte for
 * byte; a town that enabled either clause gets the variant with just its fields.
 */
function rememberToolWith(extensions: {
  readonly intentions?: boolean;
  readonly temperament?: boolean;
}): ChatTool {
  const intentions = extensions.intentions === true;
  const temperament = extensions.temperament === true;
  const properties: Record<string, unknown> = {
    text: s(
      `${intentions ? 'One sentence (<=120 chars): a jot, or a new intention. ' : 'One sentence to remember (<=120 chars). '}${intentions || temperament ? 'Omit when only updating an existing intention or revising a temperament line.' : ''}`.trim(),
      120,
    ),
    about: s('Optional: person/place/agreement ID or name', 96),
    when: s('Optional: a time like 明天 8:00, or a cue like 下次见到他', 60),
    ...REMEMBER_V25_FIELDS,
    ...(intentions
      ? {
          intentionId: s(
            'Existing intention ref (I1…) to update, shelve, resume, finish or drop',
            16,
          ),
          horizon: {
            type: 'string',
            enum: ['now', 'short', 'medium', 'long'],
            description:
              'Intention horizon: now 当下, short 短期, medium 中期 or long 长期 (required for a new intention)',
          },
          status: {
            type: 'string',
            enum: ['active', 'shelved', 'achieved', 'failed', 'abandoned'],
            description:
              'Intention state: active 进行中 (default), shelved 搁置, achieved 已实现, failed 未成, abandoned 放弃; use active with intentionId to resume',
          },
          cuePeople: s(
            'Optional: people IDs or names whose presence reminds you of this intention',
            160,
          ),
          cuePlace: s('Optional: a place ID or name that reminds you of this intention', 96),
          cueOpportunity: s(
            'Optional: words naming an opportunity (menu line or pending request) that reminds you',
            120,
          ),
          cueTime: s('Optional: a time like 明天 8:00 or a time cue for this intention', 60),
        }
      : {}),
    ...(temperament
      ? {
          temperamentDimension: {
            type: 'string',
            enum: ['risk', 'curiosity', 'material', 'competition'],
            description:
              'After a major experience only: which founding tendency you want to put in your own words (risk, curiosity, material, competition)',
          },
          temperamentWording: s(
            'Your own gentle sentence for that tendency (<=120 chars); no score or number',
            120,
          ),
        }
      : {}),
  };
  const parts = [
    "Append one sentence (text, <=120 chars) to today's memory for yourself.",
    'about names a person, place or agreement (ID or name); unresolved words are kept as written.',
    'when marks it as a worry, and a time like 明天 8:00 also sets a reminder.',
    'Optional: turningPoint, stance=guess, occurredAt/learnedAt/validUntil, supersedes.',
  ];
  if (intentions)
    parts.push(
      'To keep an intention (now/short/medium/long, several may conflict): give text + horizon (and optional cuePeople/cuePlace/cueOpportunity/cueTime). To shelf, resume, mark achieved/failed or abandon one, give intentionId (or exact text) + status; nothing is decided for you. A cued intention is only recalled when its cue appears.',
    );
  if (temperament)
    parts.push(
      'To revise one founding tendency after a major experience, give temperamentDimension + temperamentWording in your own words (no numbers); it stays a gentle phrase, never a score.',
    );
  parts.push(
    'Returns only that it was noted; it is not shown back in this wake and is sorted into your memory when you sleep.',
  );
  return {
    name: 'remember',
    description: parts.join(' '),
    parameters: obj(properties, []),
  };
}

export function g2ResidentToolsV2With(extensions: {
  readonly intentions?: boolean;
  readonly temperament?: boolean;
  readonly associativeRecall?: boolean;
}): readonly ChatTool[] {
  if (
    extensions.intentions !== true &&
    extensions.temperament !== true &&
    extensions.associativeRecall !== true
  )
    return G2_RESIDENT_TOOLS_V2;
  const remember =
    extensions.intentions === true || extensions.temperament === true
      ? rememberToolWith(extensions)
      : undefined;
  const recall =
    extensions.associativeRecall === true ? G2_RECALL_TOOL_ASSOCIATIVE : G2_RECALL_TOOL;
  return G2_RESIDENT_TOOLS_V2.map((tool) =>
    tool.name === 'remember' && remember !== undefined
      ? remember
      : tool.name === 'recall'
        ? recall
        : tool,
  );
}

export const G2_RESIDENT_TOOLS_V2_INTENTIONS = g2ResidentToolsV2With({ intentions: true });
export const G2_RESIDENT_TOOLS_V2_TEMPERAMENT = g2ResidentToolsV2With({ temperament: true });
export const G2_RESIDENT_TOOLS_V2_INTENTIONS_TEMPERAMENT = g2ResidentToolsV2With({
  intentions: true,
  temperament: true,
});
export const G2_RESIDENT_TOOLS_V2_ASSOCIATIVE = g2ResidentToolsV2With({
  associativeRecall: true,
});
export const G2_V2_TOOL_NAMES: ReadonlySet<string> = new Set(
  G2_RESIDENT_TOOLS_V2.map((t) => t.name),
);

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
  const revision = typeof args.revision === 'number' ? args.revision : args.expectedRevision;
  const common = {
    ...(id === undefined ? {} : { id }),
    ...(typeof revision === 'number' ? { expectedRevision: revision } : {}),
  };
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
      const supplier = str(args.supplier) ?? str(args.supplierId);
      return {
        name: 'habits.set',
        arguments: {
          ...common,
          kind: 'buy',
          commodity: food,
          // Changing a habit by id leaves unnamed thresholds to the town, which keeps the
          // written ones; a new habit defaults to "keep at least one, buy up to two".
          ...(below === undefined && id !== undefined ? {} : { whenBelow: below ?? 1 }),
          ...(typeof args.upTo === 'number'
            ? { upTo: args.upTo }
            : id === undefined
              ? { upTo: (below ?? 1) + 1 }
              : {}),
          maxUnitPrice: maxPrice,
          ...(str(args.place) === undefined ? {} : { placeId: str(args.place) }),
          ...(supplier === undefined ? {} : { supplierId: supplier }),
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
    case 'look': {
      const mapped: Record<string, unknown> = { ...args };
      const take = (canonical: string, aliases: readonly string[]) => {
        if (mapped[canonical] === undefined)
          for (const alias of aliases)
            if (mapped[alias] !== undefined) {
              mapped[canonical] = mapped[alias];
              break;
            }
        for (const alias of aliases) delete mapped[alias];
      };
      take('object', ['对象']);
      take('category', ['类别', '内容']);
      take('place', ['地点']);
      take('cursor', ['游标']);
      take('limit', ['每页']);
      if (typeof mapped.cursor === 'number' || typeof mapped.cursor === 'string')
        mapped.cursor = String(mapped.cursor).trim();
      return { name: 'affordances.look', arguments: mapped };
    }
    case 'do':
      return { name: 'affordances.do', arguments: args };
    case 'go': {
      const to = str(args.to);
      if (to === undefined) return { error: 'go: to is a place ID' };
      const rawHow = typeof args.how === 'string' ? args.how.trim().toLowerCase() : undefined;
      const how =
        rawHow === 'walk'
          ? 'walk'
          : rawHow === 'transit'
            ? 'transit'
            : rawHow === 'ebike' || rawHow === 'ride' || rawHow === 'bike' || rawHow === '骑'
              ? 'ebike'
              : 'auto';
      const maxFare = yuanNumber(args.maxFare) ?? 5;
      const travel =
        how === 'walk'
          ? { mode: 'walk' }
          : how === 'ebike'
            ? { mode: 'ebike' }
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
        return {
          name: 'payments.transfer',
          arguments: {
            targetId: to,
            amount,
            note,
            ...(str(args.purpose) === undefined ? {} : { purpose: str(args.purpose) }),
            ...(str(args.ref) === undefined ? {} : { ref: str(args.ref) }),
            ...(str(args.asEnterpriseId) === undefined
              ? {}
              : { asEnterpriseId: str(args.asEnterpriseId) }),
          },
        };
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
        case 'cancel': {
          if (str(args.id) === undefined)
            return { error: `habit: ${String(args.action)} needs id` };
          const revision =
            typeof args.revision === 'number'
              ? args.revision
              : typeof args.expectedRevision === 'number'
                ? args.expectedRevision
                : undefined;
          return {
            name: `routines.${String(args.action)}`,
            arguments: {
              id: str(args.id),
              ...(revision === undefined ? {} : { expectedRevision: revision }),
            },
          };
        }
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
      const truthy = (value: unknown) =>
        value === true ||
        (typeof value === 'string' && !/^(?:false|no|0|off|不是|不)$/iu.test(value.trim()));
      const action = str(args.action)?.toLowerCase();
      const wantsList =
        truthy(args.list) ||
        action === 'list' ||
        action === 'read' ||
        (args.list === undefined &&
          str(args.key) === undefined &&
          str(args.text) === undefined &&
          str(args.remind) === undefined &&
          str(args.search) === undefined &&
          str(args.query) === undefined &&
          action === undefined);
      if (wantsList) return { name: 'cognition.list', arguments: {} };
      const search = str(args.search) ?? str(args.query);
      if (search !== undefined) return { name: 'memory.search', arguments: { query: search } };
      const remind = str(args.remind);
      if (remind !== undefined)
        return {
          name: 'schedule.remind',
          arguments: {
            atTime: remind,
            text: str(args.text) ?? str(args.content) ?? str(args.statement) ?? '',
          },
        };
      const text = str(args.text) ?? str(args.content) ?? str(args.statement);
      const rawKey = str(args.key) ?? str(args.page) ?? str(args.title);
      // A key alone reads that page (round 3: 23 calls wrote only the key of a page to read it).
      if (text === undefined && rawKey !== undefined)
        return { name: 'cognition.list', arguments: { key: noteKey(noteAlias(rawKey)) } };
      if (text === undefined)
        return { error: 'note: text (with key to name the page), list=true, remind, or search' };
      // Without a key the note is a page of its own, named by its words.
      const key =
        rawKey === undefined
          ? `note-${createHash('sha256').update(text).digest('hex').slice(0, 12)}`
          : noteAlias(rawKey);
      // The handoff has its own reserved read key; a note under that key would be invisible.
      if (key === 'handoff')
        return {
          error:
            'handoff is saved automatically by wait or your final reply; write a different key (or no key) for a note',
        };
      // Write and read use the same page kind: the two fixed pages are self and goal, every
      // other key is an ordinary note. The notebook's schema asks for the evidence a note rests
      // on; a note of one's own cites none. Notebook keys are ASCII; a name in other words (计划)
      // keeps one stable key of its own and stays readable at the head of the note.
      const ascii = /^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/u.test(key);
      const kind = key === 'self' ? 'self' : key === 'goal' ? 'goal' : 'note';
      return {
        name: 'cognition.update',
        arguments: {
          key: noteKey(key),
          kind,
          statement: ascii ? text : `${key}：${text}`,
          evidenceIds: [],
        },
      };
    }
    default:
      return { error: `unknown-tool:${name}` };
  }
}

/** The common notebook pages have one key however a resident names them. */
function noteAlias(key: string): string {
  const trimmed = key.trim();
  const lower = trimmed.toLowerCase();
  const compact = trimmed.replace(/\s+/gu, '');
  if (
    [
      'self',
      'self-intro',
      'self/自述页',
      'self/自述',
      '自述',
      '自述页',
      '自我介绍',
      '我的自述',
    ].includes(lower) ||
    ['self/自述页', 'self/自述', '自述页', '我的自述页'].includes(compact)
  )
    return 'self';
  if (['goal', 'goals', 'goal/目标', '目标'].includes(lower) || compact === 'goal/目标')
    return 'goal';
  if (['handoff', '交接', '交接笔记'].includes(lower)) return 'handoff';
  return trimmed;
}

/** Notebook keys are ASCII; a name in other words (计划) keeps one stable key of its own. */
const noteKey = (key: string) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/u.test(key)
    ? key
    : `note-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;

/** A resident ID in the obsolete earlier-run format (`g2-r07`), only used to explain it on read. */
const LEGACY_RESIDENT_ID = /\bg2-r\d+\b/iu;

/**
 * A non-blocking note when a resident's own text or a note read still carries an obsolete
 * earlier-run ID, so it is not copied into another call. Never changes what is stored.
 */
function legacyIdHint(text: string): Record<string, unknown> {
  if (!LEGACY_RESIDENT_ID.test(text)) return {};
  return {
    hint: '这里出现的是旧版居民编号（g2-r 开头），本镇现在的居民 ID 见档案、【身边所见】或人物卡里的“姓名（ID）”，不要照抄旧编号；写人到 to 用当前完整 ID。',
  };
}

/** Runs one generation-2 tool call (all but `org`, which the caller routes through the tree). */
export async function executeG2Tool(
  name: string,
  args: Readonly<Record<string, unknown>>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  seenLines?: readonly string[],
  v2 = false,
): Promise<ResidentAgentToolOutcome> {
  const call = g2Call(name, args);
  if ('error' in call) {
    const content: Record<string, unknown> = { ok: false, error: call.error };
    if (name === 'appeal') {
      const addendum = menuHandleAddendum(seenLines, 'cases.file', args, APPEAL_USAGE);
      content.next = addendum.next ?? APPEAL_USAGE;
      if (Array.isArray(addendum.handles)) content.handles = addendum.handles;
    }
    return { ok: false, content: JSON.stringify(content) };
  }
  try {
    const result = await invoke(
      {
        ...call,
        requestId: randomUUID(),
        // The model's do consents to prices only on complete menu lines it was actually sent.
        ...(call.name === 'affordances.do' && seenLines !== undefined ? { seenLines } : {}),
      },
      connection,
    );
    const ok =
      result !== null && typeof result === 'object' && (result as { ok?: unknown }).ok === true;
    const shown = residentCliResult(call.name, result as never, 'function');
    const checkedText = [
      ...(call.name === 'cognition.update' || call.name === 'schedule.wait'
        ? Object.values(call.arguments).filter(
            (value): value is string => typeof value === 'string',
          )
        : []),
      ...(call.name === 'cognition.list' || call.name === 'cognition.update'
        ? [JSON.stringify(shown)]
        : []),
    ].join('\n');
    const argIds = Object.values(args).filter(
      (value): value is string => typeof value === 'string',
    );
    const legacyArg = argIds.find((value) => LEGACY_RESIDENT_ID.test(value)) !== undefined;
    return {
      capability: call.name,
      arguments: call.arguments,
      ok,
      content: JSON.stringify(
        withAddendum(
          withAddendum(
            shown,
            ok ? legacyIdHint(checkedText) : refusalNext(result, name, args, seenLines, v2),
          ),
          !ok && legacyArg
            ? {
                hint: '你写的 to/ID 是旧版居民编号（g2-r 开头），本镇没有这个人；请用档案、【身边所见】或人物卡里的当前“姓名（ID）”完整 ID（或直接写居民姓名去对方所在处）。',
              }
            : {},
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

/** The correct shapes of the appeal tool, for a refusal whose own words only show an error. */
const APPEAL_USAGE = APPEAL_USAGE_TEXT;

/** A next step for a refusal whose own words do not give one. */
function refusalNext(
  result: unknown,
  toolName?: string,
  toolArgs?: Readonly<Record<string, unknown>>,
  seenLines?: readonly string[],
  v2 = false,
): Record<string, unknown> {
  const raw = (result as { error?: unknown } | null)?.error;
  const error = typeof raw === 'string' ? raw : '';
  const data = (result as { data?: unknown } | null)?.data;
  if (error.startsWith('direct-message-no-contact'))
    return {
      next: '对方不在你身边，对方没给过你联系方式，也没给你发过消息，私信发不出去。去对方在的地方当面说（对方在身边时 say 就是当面说），见面时在此地菜单把你的联系方式给对方（对方来消息后你就能回），或请认识对方的人引荐。',
    };
  if (error.startsWith('recipient-not-here:'))
    return {
      next: `${error.slice('recipient-not-here:'.length)} 不在你身边（此刻不在同一处，或在路上）。当面说只对此刻在这里、没在路上的人；给一个人的私信不要写 here：say {"to": "对方ID", "text": "…"}（对方若在这里会自动当面说，不在会发私信）。想当面说，先看【身边所见】或 look 的在场名单，走到同一处再 say；多人一起说话只对都在场的人。`,
    };
  if (error.startsWith('recipient-in-transit:') || error === 'in-transit')
    return {
      next: '对方正在路上，听不到当面的话。给一个人发私信不要写 here：say {"to": "对方ID", "text": "…"}（对方不在身边会发私信，需要联系方式），或等对方到了地方再去当面说。',
    };
  if (error === 'no-one-nearby')
    return {
      next: '这里眼下没有醒着、能听见你的人。想找谁就去对方在的地方，或给有联系方式的人发私信（say 只写 to 一个 ID，不写 here）；看【身边所见】或 look 确认谁在这里。',
    };
  const busy = /^agent is busy with (\w+) until simulation time (\d+) \(now (\d+)\)$/u.exec(error);
  if (busy !== null) {
    const words: Readonly<Record<string, string>> = {
      travel: '赶路',
      labor: '上班',
      sleep: '睡觉',
      education: '学习',
      healthcare: '看病',
      production: '生产',
    };
    const minutes = Math.max(1, Math.ceil((Number(busy[2]) - Number(busy[3])) / 60_000));
    return {
      next: `你现在正忙（${words[busy[1]!] ?? busy[1]}），大约还要 ${minutes} 分钟才空；在那之前身体做不了别的动作，${v2 ? '可以说话、记下想到的事、等待' : '可以说话、记笔记、等待'}，或换 menuNow 里不受身体限制的事（如自家店进货卖货）。`,
    };
  }
  const balance = /^insufficient balance: required ([\d.]+), available ([\d.]+)/u.exec(error);
  if (balance !== null)
    return {
      next: `你账上此刻只有 ${balance[2]} 元，不够 ${balance[1]} 元。减少 quantity 或 amount，或先赚钱/取钱/卖东西；也可以换下面能买得起的项。`,
    };
  const goods = /^insufficient ([^:]+): required ([\d.]+), available ([\d.]+)/u.exec(error);
  if (goods !== null)
    return {
      next: `你手上的「${goods[1]}」只有 ${goods[3]}，不够 ${goods[2]}。quantity 改小或先去买/生产；菜单里会写你手上有多少。`,
    };
  if (/insufficient-labor-effort-budget/u.test(error))
    return { next: '你今天的体力活余量不够；少做几个小时（quantity 改小），或休息后再来。' };
  if (/employment-required|current-(?:operational|public)-employment-required/u.test(error))
    return {
      next: '你眼下没有这份工作（或不在上班的地方）。先到受雇单位/公岗地点，或看 此地 菜单里能应聘/能上的班；不要重复这个动作。',
    };
  if (error.startsWith('not-a-workplace:'))
    return { next: '那里不是工作场所。去你受雇的单位（或公岗地点）上班，而不是随便一个地点。' };
  if (error.startsWith('counter-buyer-must-be-at:'))
    return {
      next: '买柜台上的货要人已经在那家店。先 go 到那家店（或 市集 里点选走过去），到了此地菜单再买。',
    };
  if (error === 'wait-must-be-in-future') {
    const now =
      data !== null &&
      typeof data === 'object' &&
      typeof (data as { now?: unknown }).now === 'string'
        ? `现在是 ${(data as { now: string }).now}，`
        : '';
    return {
      next: `${now}wait 只能等将来：写一个还没到的镇内时间（如 明天 7:00、1 小时后），或只写 HH:MM 会取下一次到点；想现在就结束醒来可以直接写交接文字，不调用工具。`,
    };
  }
  if (error === 'reminder-must-be-in-future')
    return { next: '提醒时间要在将来；写 明天 8:00 或 1 小时后 这样的时间。' };
  if (error === 'outwork-away')
    return {
      next: '你正在外地打工，不在镇上，不能 go 到镇里的地点；打开「外地」可提前回镇，或等合同到期回镇；给他人转钱用普通转账（give）。',
    };
  if (error === 'amount-in-yuan-required')
    return {
      next: '这一行需要 amount（元数，如 "500 元"）；quantity 是数量。按 menuNow 的金额行再写一次。',
    };
  if (error === 'quantity-unreadable')
    return { next: 'quantity 写正数（如 2 或 1.5），不是文字/时间；不写就是 1。' };
  if (error === 'invalid-look-cursor')
    return {
      next: 'cursor 用上一页返回的 nextCursor 原样传回（纯数字那串）；第一页不传 cursor。',
    };
  if (error === 'missing-arguments')
    return {
      next: '这一行缺的参数见 data.missing；按 data.examples 一次补齐再 do，不必分几次试。',
    };
  const detailNext =
    data !== null &&
    typeof data === 'object' &&
    typeof (data as { next?: unknown }).next === 'string'
      ? (data as { next: string }).next
      : undefined;
  if (
    error === 'terms-changed' ||
    error === 'price-above-your-limit' ||
    error === 'quantity-not-enough' ||
    error === 'terms-not-seen'
  )
    return {
      next:
        detailNext ??
        '价格/库存变了，句柄没变：看清返回的现价和当前菜单项再决定；接受现价就按提示再 do，不接受就换别的。',
    };
  if (error === 'unknown-guide-page')
    return {
      next: '先 read_guide 不带 page 看页目录，再用目录里的页名（如 society/finances.md）读。',
    };
  if (error.startsWith('enterprise-insider-cannot-buy'))
    return { next: '你是这家店的内部人，不能在自己店里买；去别的店买，或用 组织/菜单处理自家货。' };
  if (error === 'invalid-transfer')
    return {
      next: `give 只能给另一位居民：to 写档案、【身边所见】或人物卡里“姓名（ID）”括号中的当前完整 ID（不是姓名，不是旧版编号，也不能写自己）；给自家店铺周转用 组织 app${v2 ? '' : '，不写 note 也可以'}。`,
    };
  if (error === 'unknown-place') {
    const people =
      data !== null &&
      typeof data === 'object' &&
      Array.isArray((data as { residents?: unknown }).residents)
        ? (data as { residents: readonly { id?: unknown; placeId?: unknown }[] }).residents
        : [];
    const note =
      data !== null &&
      typeof data === 'object' &&
      typeof (data as { note?: unknown }).note === 'string'
        ? (data as { note: string }).note
        : '';
    const first = people[0];
    const firstResidentId = typeof first?.id === 'string' ? first.id : undefined;
    const firstPlaceId = typeof first?.placeId === 'string' ? first.placeId : undefined;
    const target = firstResidentId ?? firstPlaceId;
    const targetText =
      target === undefined
        ? ''
        : `按你认识的住址/职业选一位后，go {"to": "${target}"}${firstPlaceId !== undefined && firstPlaceId !== target ? ` 或 go {"to": "${firstPlaceId}"}` : ''}；`;
    return {
      next: `${note === '' ? '没有唯一匹配的地点或人。' : `${note} `}${targetText}不要猜：写档案/【身边所见】里完整的地点 ID 或居民 ID，或写居民姓名去对方所在处。`,
    };
  }
  if (
    /^agreement:(?:not-addressed-to-you|already-accepted|already-declined|already-expired|unknown)\b/u.test(
      error,
    ) ||
    error === 'agreement-not-found'
  )
    return {
      next: `这份约定现在不在等你回应：可能已答过、过期、不是写给你的，${v2 ? '或沿用了旧记录里的旧 ref' : '或沿用了笔记/旧消息里的旧 ref'}。不要重复应答；看简报【待你回应】或 look 的待回应项，只对当前列出的 ref 用 respond。`,
    };
  if (
    /^obligation:(?:unknown|already-fulfilled|not-your-debt|not-your-claim|money-and-goods-are-settled-not-confirmed)\b/u.test(
      error,
    )
  )
    return {
      next: `这份欠条/债务当前不是这个状态或不是对你的（可能已结清/已确认/不是你的）。看简报【待你回应】/利害账或 look 的当前待回应项；${v2 ? '不要照抄旧记录里的 ref。' : '不要照抄旧笔记里的 ref。'}`,
    };
  if (error === 'goods-not-handed-over' || error === 'not-enough-money')
    return {
      next:
        error === 'not-enough-money'
          ? '你账上现金不够当场付这一笔；现在不要重复 accept，可以 respond decline/还价，或等有钱再走菜单答应。'
          : '当场钱货交接现在办不成（对方在睡觉/上班/在路上、不在同一处，或货不够）。先别重复 accept：看 brief/look 的【待你回应】说明；等双方同处且对方有空有货再答应，或先拒绝/还价。',
    };
  if (
    error === 'routine-overlap' ||
    error === 'routine-spec-incomplete' ||
    error === 'routine-limit'
  )
    return {
      next:
        error === 'routine-overlap'
          ? '接受这份排班后会和你的现有习惯时间重叠，现在接受不了；不要重复 accept，可拒绝或改约时间。'
          : error === 'routine-limit'
            ? '你的习惯数已到上限，先取消/暂停一条旧习惯再接受；不要重复 accept。'
            : '这份排班的钟点/字段不全，接受不了；提醒对方按 HH:MM 重提，或先拒绝。',
    };
  if (error === 'agreement:employ-at-a-firm-you-run')
    return {
      next: 'employ 是你当老板雇对方；你想去对方店里工作/应聘，请改用 apply-job，且 place 写对方店铺的地点 ID。',
    };
  if (error === 'agreement:apply-at-a-firm-they-run')
    return {
      next: 'apply-job 是请对方老板雇你；对方要雇你时由对方用 employ；请确认 place 是对方店铺的地点 ID。',
    };
  if (error.startsWith('agreement:counterparty-cannot-sign'))
    return {
      next: '对方现在不能签这类约定（见 data.note/why，例如未成年人只能做日常事项）；换日常来往或找能签的成年人，不要重复同一份。',
    };
  if (error === 'case:not-the-respondent' || error === 'case:not-a-party') {
    const addendum = menuHandleAddendum(seenLines, 'cases.file', toolArgs);
    const specific =
      error === 'case:not-a-party'
        ? '你不是这条约定/义务的当事人，不能对它起诉；只能对你是当事人的记录起诉，看【待你回应】或政务 App 菜单里列着的义务/案子。'
        : '你不是这个案子的被告，不能 answer；法官用 action=rule，原告用 file/withdraw，先看案件引用再行动。';
    return {
      next: `${specific}${toolName === 'appeal' ? ` ${APPEAL_USAGE}` : ''}`,
      ...(Array.isArray(addendum.handles) ? { handles: addendum.handles } : {}),
    };
  }
  if (toolName === 'appeal') {
    const addendum = menuHandleAddendum(seenLines, 'cases.file', toolArgs, APPEAL_USAGE);
    const specific =
      /^(?:array-too-short:remedies|invalid-array:remedies|remedy-\d+:|case:remed(?:y|ies)|case:(?:dismiss-stands-alone|transfer-parties|judgment-parties|discharge-subject|discharge-already|amount|share-))/u.test(
        error,
      )
        ? `remedies 写法不对：remedies 要 1-6 项，每项一个对象，按下面 APPEAL_USAGE 的字段写（dismiss 单独用；transfer 要 from/to/amount 元；discharge 要义务 ID；judgment-obligation 要 debtor/creditor/amount/due）。`
        : error === 'claim-required' ||
            error === 'text-required' ||
            error === 'case:answer' ||
            error === 'case:ruling-text'
          ? `file/answer/rule 都要写 text：file 写发生了什么、要法官怎么判；answer 写你的答辩；rule 写判决理由。`
          : error === 'case:not-the-judge'
            ? `只有当前在任法官能裁决，且不能审自己是当事人的案子；先看简报【待你回应】或 政务 App 里有没有标着「可以判了，请你裁决」的案子。`
            : error === 'case:already-ruled' ||
                error === 'case:already-withdrawn' ||
                error === 'case:unknown'
              ? `这个案号现在没有待你处理的未结案件（可能已裁决/撤回或案号写错）；案号从【待你回应】或 政务 App 菜单行取。`
              : error === 'case:unknown-agreement' ||
                  error === 'case:agreement-not-in-force' ||
                  error === 'case:already-open-on-this-subject'
                ? `这个约定/义务号现在不能这样起诉（可能不存在、未生效、已结束或已有未结案件）；看【待你回应】或 政务 App 的起诉项里当前列出的义务/案号。`
                : undefined;
    const next =
      detailNext ?? (specific === undefined ? APPEAL_USAGE : `${specific} ${APPEAL_USAGE}`);
    return {
      next,
      ...(Array.isArray(addendum.handles) ? { handles: addendum.handles } : {}),
    };
  }
  return {};
}
