/**
 * Memory architecture phase 2 (`resident-experience-graph`): the one structured brief layout.
 *
 * Every dynamic message of the new strategy (a conversation's opening, a later wake, the opening
 * rebuilt after level-2 compaction, a reopened conversation after a failure) is produced here
 * from typed inputs only: the town context slice, the ordinary-wake necessary facts read from the
 * world, and the graph's structured scene result. Nothing is first rendered to text and then
 * filtered by headings, and no raw diary collection is in scope.
 *
 * Four visible columns, empty ones left out, in this order:
 *   【此刻有关的事实】 now, body and place, my stakes, every necessary item one line each;
 *   【我】             who I am (town facts) and, optionally, my own self page and intentions;
 *   【脑子里闪过】     the one spontaneous line, when one surfaced (only before the scene);
 *   【眼前的人和事】   why I woke, what awaits me, words, people here, menu, plus graph lines.
 *
 * Budgets (first-round trial, tokens, titles and separators counted): the whole message at most
 * `limitTokens` (2,400); optional memory (self + flash + scene lines) at most 450, of which the
 * self part at most 150 and flash + scene lines at most 300. Over the limit, optional memory gives
 * way first, then explanations, then whole necessary items move behind an explicit
 * "还有 N 条，用 recall 查〔about=…〕" whose route finds them; nothing is dropped silently.
 */
import {
  NECESSARY_DECISION_CATEGORIES,
  NECESSARY_DELIVERY_MARKS_VERSION,
  attachNecessaryDeliveryMarks,
  type MemoryGraphCandidate,
  type NecessaryDecisionType,
  type NecessaryDeliveryMark,
  type NecessaryDeliveryMarks,
  type NecessaryFactItem,
  type NecessaryFactsResult,
} from '@aivilization/memory';
import { ASSOCIATIVE_RECALL_SECTION_TITLE } from '../associativeRecallText';
import type { SpontaneousRecallBriefSlot } from '../memory/associativeRecall';
import { compactLifeSpine, lifeSpineLine } from '../memory/lifeSpine';
import { intentionLine, triggeredIntentions } from '../memory/intentions';
import { provenanceTag } from '../memory/provenance';
import { memorySourceKeyId, type StructuredDossierMemory } from '../memory/structuredScene';
import {
  CAPACITY_TEXT,
  LIFE_COURSE_STAGE,
  LIFE_STAGE,
  personCardsOf,
  stakesLinesOf,
  standingOf,
  temperamentOf,
} from '../residentAgentBrief';
import {
  feedLines,
  heardLines,
  hereLines,
  inboxLines,
  isCritical,
  lineText,
  namesIn,
  nowLines,
  pendingLines,
  signpostLines,
  slotLines,
} from './dossier';
import { wakeReasonText } from './plainText';
import { cutToTokens, estimateTokens } from './tokens';

export const RESIDENT_BRIEF_VERSION = 'resident-brief-four-column-v1';
export const RESIDENT_BATCH_CUE_ENV = 'AIVILIZATION_RESIDENT_BATCH_CUE';
/** Strong batching rule and one full few-shot call chain optionally appended to the AI-Native brief tail (default off; opt in via `AIVILIZATION_RESIDENT_BATCH_CUE=on|1|true` or `batchCue: true`). */
export const AI_NATIVE_BATCH_CUE_LINE =
  '〖多工具并列铁律〗严禁每轮只调 1 个工具（尤其严禁单独一轮只调 remember 或 wait）！除必须先看 query 结果才能定下一步外，每步必须把所有无依赖连续动作与收尾 wait 放在同一轮回复里并列发出（≥2 个 tool_calls，引擎会按顺序依次执行）。并列示例：查信息同轮发 [query(market), query(jobs)]；行动收尾同轮一次发 [go(目的地), trade(buy)/say/pay, live(eat), live(work或sleep), remember(记事), wait(结束本轮)]，一轮直接办完！';

export function resolveResidentBatchCueEnabled(
  override?: boolean,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (override !== undefined) return override;
  const raw = env[RESIDENT_BATCH_CUE_ENV]?.trim().toLowerCase();
  return raw === 'on' || raw === '1' || raw === 'true';
}

export const RESIDENT_BRIEF_TITLES = {
  facts: '【此刻有关的事实】',
  self: '【我】',
  flash: ASSOCIATIVE_RECALL_SECTION_TITLE,
  scene: '【眼前的人和事】',
} as const;
export type ResidentBriefColumnId = keyof typeof RESIDENT_BRIEF_TITLES;
const COLUMN_ORDER: readonly ResidentBriefColumnId[] = ['facts', 'self', 'flash', 'scene'];

/** First-round trial budgets (tokens by `estimateTokens`); parameters, not rules of the world. */
export const RESIDENT_BRIEF_BUDGET = {
  totalTokens: 2_400,
  factsTarget: 800,
  identityTokens: 150,
  selfOptionalTokens: 150,
  flashTokens: 60,
  sceneTarget: 1_000,
  sceneOptionalTokens: 300,
  optionalTokens: 450,
} as const;

/**
 * opening: a new conversation; wake: a later wake of a continuing one; compacted: the opening
 * rebuilt after level-2 compaction (recent turns kept verbatim); recovery: a conversation
 * reopened after an overflow or an unreadable file. Only `opening` and `recovery` lack the
 * conversation's tail, so only they carry the one "上次停在" sentence.
 */
export type ResidentBriefMode = 'opening' | 'wake' | 'compacted' | 'recovery';

/**
 * What the layout rendered in full for lane B's pre-commit check: `deliveryMarks` uses the one
 * shared `necessary-delivery-marks-v1` contract (`@aivilization/memory`), and is attached to the
 * exact user message sent to the model via `attachBriefDeliveryMarks`. A name, a directory line,
 * a cut line, or an item moved behind "还有 N 条，用 recall 查…" never counts.
 */
export type ResidentBriefRenderedMarks = {
  /** The world commit the necessary items were read at; absent when none were read. */
  readonly commitSequence?: number;
  readonly necessaryItemIds: readonly string[];
  readonly deliveryMarks: NecessaryDeliveryMarks;
};

/** Bind this layout's delivery marks to the exact user message object carrying `brief.text`. */
export function attachBriefDeliveryMarks(
  message: { readonly content?: unknown },
  layout: Pick<ResidentBriefLayout, 'rendered'>,
): void {
  attachNecessaryDeliveryMarks(message, layout.rendered.deliveryMarks);
}

export type ResidentBriefInput = {
  readonly context: Readonly<Record<string, unknown>>;
  readonly mode: ResidentBriefMode;
  /** The graph's structured result for this wake; absent: no optional memory at all. */
  readonly structured?: StructuredDossierMemory;
  /** Phase-3 typed spontaneous recall slot from the shared graph; absent or undefined: empty. */
  readonly spontaneousRecall?: SpontaneousRecallBriefSlot;
  /** Ordinary-wake necessary facts of this wake's committed state; absent: the read failed. */
  readonly necessary?: NecessaryFactsResult;
  /** Role, job and household changes since the last wake (`standingChanges`), one line each. */
  readonly standingChanges?: readonly string[];
  /** Notes about this conversation (cut off, reopened); shown once in the scene column. */
  readonly notes?: readonly string[];
  /** A verification task, or the free-activity text of a new conversation. */
  readonly task?: string;
  /** The whole message limit (default `RESIDENT_BRIEF_BUDGET.totalTokens`). */
  readonly limitTokens?: number;
  /** Override the AI-Native tail batching cue (default off; opt in via `AIVILIZATION_RESIDENT_BATCH_CUE=on|1|true`). */
  readonly batchCue?: boolean;
};

/** Why a line is not in the message. */
export type ResidentBriefCutReason =
  | 'optional-budget'
  | 'duplicate-source'
  | 'identity-budget'
  | 'over-limit';

export type ResidentBriefCut = {
  readonly column: ResidentBriefColumnId;
  readonly kind: BriefLineKind;
  readonly reason: ResidentBriefCutReason;
  /** The first characters of what was left out (diagnostics only). */
  readonly text: string;
  readonly itemId?: string;
  readonly sourceKey?: string;
  /** Where it can still be read: a recall/look/messages route; absent for optional memory. */
  readonly route?: string;
};

export type ResidentBriefColumn = {
  readonly id: ResidentBriefColumnId;
  readonly title: string;
  readonly lines: number;
  /** Title, lines and overflow notices of the column. */
  readonly tokens: number;
  readonly optionalTokens: number;
};

export type ResidentBriefLayout = {
  readonly version: typeof RESIDENT_BRIEF_VERSION;
  readonly mode: ResidentBriefMode;
  /** The serialized dynamic message. */
  readonly text: string;
  readonly tokens: number;
  readonly limitTokens: number;
  readonly columns: readonly ResidentBriefColumn[];
  readonly optionalTokens: number;
  readonly cut: readonly ResidentBriefCut[];
  /** Necessary items moved behind an explicit recall route (rendered as a notice, not in full). */
  readonly necessaryOverflow: number;
  readonly necessaryTotal: number;
  readonly rendered: ResidentBriefRenderedMarks;
};

/**
 * critical: life-or-death, never cut. action: what can be answered or done now (menu handles,
 * pending requests, unread messages, notes, task); moved behind a route only as a last resort.
 * necessary: one necessary item; moved whole behind recall. identity: who I am (town facts).
 * context: explanations and scenery. optional: graph memory, self page, intentions, flash.
 */
export type BriefLineKind =
  | 'critical'
  | 'action'
  | 'necessary'
  | 'identity'
  | 'context'
  | 'optional';

type BriefLine = {
  readonly column: ResidentBriefColumnId;
  readonly kind: BriefLineKind;
  readonly text: string;
  /** Source key of an optional line: one evidence shows once among optional lines. */
  readonly key?: string;
  readonly item?: NecessaryFactItem;
  /** Route of an action line, for its overflow notice. */
  readonly route?: string;
  /** Optional per-line token cap override (e.g. for the AI-Native tail batching cue). */
  readonly maxTokens?: number;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;
const oneLine = (text: string) => text.replace(/\s*\n+\s*/gu, ' / ').trim();

/**
 * Column boundaries cannot be forged by quoted words: a 【 or 】 inside a line becomes 〖 〗, so
 * only the four titles this module writes start a column.
 */
export const escapeColumnBounds = (text: string): string =>
  text.replace(/【/gu, '〖').replace(/】/gu, '〗');

// A necessary item is one whole line: only an extreme one is cut (with its recall route); one
// that does not fit moves whole behind the facts column's notice instead.
const LINE_TOKENS = {
  necessary: 400,
  action: 110,
  batchCue: 220,
  context: 90,
  optional: 60,
} as const;
const cutLine = (text: string, tokens: number) => cutToTokens(oneLine(text), tokens);

const ROUTES = {
  menu: 'look 带 more=true 看全',
  pending: 'town {"command": "mine"} 可查',
  messages: 'town {"command": "messages list"} 读全文',
} as const;
const AI_NATIVE_ROUTES = {
  menu: 'query_table(topic="market", scope="mine") 可查',
  pending: 'query_table(topic="agreements", scope="open") 可查',
  messages: 'query_table(topic="messages", scope="mine") 读全文',
} as const;
const isAiNative = (context: Readonly<Record<string, unknown>>): boolean =>
  context.toolSet === 'ai-native';
const routesFor = (context: Readonly<Record<string, unknown>>) =>
  isAiNative(context) ? AI_NATIVE_ROUTES : ROUTES;

// ---------------------------------------------------------------------------------------------
// Column 1: 此刻有关的事实

const PERCEPTION_FACT_KINDS = new Set(['weather', 'family', 'business', 'appointment']);

function factLines(input: ResidentBriefInput, scenePeople: ReadonlySet<string>): BriefLine[] {
  const { context } = input;
  const lines: BriefLine[] = [];
  const seen = new Set<string>();
  const push = (kind: BriefLineKind, text: string, item?: NecessaryFactItem) => {
    const body = oneLine(text);
    // The same town line is said once (a status line the perception repeats, say).
    if (body === '' || (item === undefined && seen.has(body))) return;
    seen.add(body);
    lines.push({ column: 'facts', kind, text: body, ...(item === undefined ? {} : { item }) });
  };
  // The status lines (time, place, body, money, work, household, roles) are never cut; the
  // stakes ledger the status header appends is context the necessary items restate in full.
  const stakes = new Set(stakesLinesOf(context).map(oneLine));
  for (const entry of nowLines(context)) {
    const text = lineText(entry).replace(/（simulationTime \d+）/u, '');
    push(isCritical(entry) || !stakes.has(oneLine(text)) ? 'critical' : 'context', text);
  }
  // Body and place are in the status lines above; the perception adds weather, family and
  // business facts the town put in view (critical ones kept), never a ranking.
  const perception = isObject(context.perception) ? context.perception : undefined;
  const attention =
    perception !== undefined && isObject(perception.attention) ? perception.attention : undefined;
  for (const item of list(attention?.items)) {
    const kind = typeof item.kind === 'string' ? item.kind : 'other';
    if (item.critical === true) push('critical', str(item.text) ?? '');
    else if (PERCEPTION_FACT_KINDS.has(kind)) push('context', str(item.text) ?? '');
  }
  for (const change of input.standingChanges ?? []) push('critical', `变化：${change}`);
  const items = orderedNecessary(input.necessary, scenePeople);
  const nameOf = namesIn(context);
  for (const item of items) {
    // A line that does not name its counterparty says who it is with.
    const name =
      item.peerId === undefined ? undefined : nameOf(item.peerId).replace(/（[^）]*）$/u, '');
    const named =
      name === undefined || item.line.includes(name) || item.line.includes(item.peerId!)
        ? item.line
        : `${item.line}（对方：${nameOf(item.peerId!)}）`;
    push('necessary', named, item);
  }
  if (input.necessary === undefined) {
    // The world read failed this wake: the context's own commitments stay in view instead.
    for (const appointment of list(
      isObject(context.appointments) ? context.appointments.items : [],
    ))
      push('necessary', `约见：${str(appointment.summary) ?? ''}`);
  }
  return lines;
}

function orderedNecessary(
  necessary: NecessaryFactsResult | undefined,
  scenePeople: ReadonlySet<string>,
): readonly NecessaryFactItem[] {
  if (necessary === undefined) return [];
  const order = NECESSARY_DECISION_CATEGORIES['普通醒来'];
  const inScene = (item: NecessaryFactItem) =>
    (item.peerId !== undefined && scenePeople.has(item.peerId)) ||
    item.participantIds.some((id) => scenePeople.has(id));
  return necessary.items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        Number(inScene(b.item)) - Number(inScene(a.item)) ||
        order.indexOf(a.item.category) - order.indexOf(b.item.category) ||
        a.index - b.index,
    )
    .map((entry) => entry.item);
}

// ---------------------------------------------------------------------------------------------
// Column 2: 我

function identityLines(context: Readonly<Record<string, unknown>>): BriefLine[] {
  const standing = standingOf(context);
  const push = (text: string): BriefLine => ({ column: 'self', kind: 'identity', text });
  if (standing === undefined) {
    const identity = isObject(context.identity) ? context.identity : undefined;
    return identity === undefined ? [] : [push(`开镇记录：${oneLine(JSON.stringify(identity))}`)];
  }
  const identity = isObject(context.identity) ? context.identity : {};
  const life = 'life' in standing ? standing.life : undefined;
  const stage =
    life !== undefined
      ? `，今年 ${life.ageYears} 岁（${LIFE_COURSE_STAGE[life.stage] ?? life.stage}）`
      : 'lifeStage' in standing && standing.lifeStage !== undefined
        ? `，${LIFE_STAGE[standing.lifeStage] ?? standing.lifeStage}`
        : '';
  const since = standing.inTownSince === 'founding' ? '从开镇起住在这里' : '开镇后迁来这里';
  const background = str(identity.background);
  const capacity = life === undefined ? undefined : CAPACITY_TEXT[life.capacity];
  const level =
    'educationLevel' in standing && standing.educationLevel !== undefined
      ? `，学历档 ${standing.educationLevel}`
      : '';
  const temperament = temperamentOf(context);
  return [
    push(
      `我叫${standing.name}${stage}，${since}，今天是第 ${standing.day} 天。${background === undefined ? '' : `开镇记录写的背景：${background}。`}`,
    ),
    ...(capacity === undefined ? [] : [push(capacity.replace(/^你/u, '我'))]),
    push(
      standing.rolesTotal === 0
        ? '我没有公职、银行席位、章程授权，名下也没有企业。'
        : `我现在的职权：${standing.roles.map((role) => role.title).join('；')}${standing.rolesTotal > standing.roles.length ? `，另有 ${standing.rolesTotal - standing.roles.length} 项` : ''}。`,
    ),
    push(`教育分 ${Math.round(standing.educationScore)}${level}。`),
    ...(temperament === undefined
      ? []
      : [
          push(
            `先天倾向：风险——${temperament.risk} 好奇——${temperament.curiosity} 对钱物——${temperament.material} 与人相较——${temperament.competition}`,
          ),
        ]),
  ];
}

function selfOptionalLines(input: ResidentBriefInput): BriefLine[] {
  const { context, structured } = input;
  const lines: BriefLine[] = [];
  const handoff = str(context.previousHandoff);
  // Only a conversation without its tail (a new or reopened one) gets where I last stopped.
  if (handoff !== undefined && (input.mode === 'opening' || input.mode === 'recovery'))
    lines.push({
      column: 'self',
      kind: 'optional',
      text: `上次停在：${cutLine(handoff, 50)}`,
      key: 'handoff',
    });
  const self = structured?.self;
  const selfText = self === undefined ? selfPageOf(context) : self.summary;
  if (selfText !== undefined && selfText.trim() !== '')
    lines.push({
      column: 'self',
      kind: 'optional',
      text: `我写的自述：${cutLine(stripCitations(selfText), 70)}`,
      ...(self === undefined ? {} : { key: memorySourceKeyId(self.sourceKey) }),
    });
  if (structured !== undefined && context.intentionsVersion === 'resident-intentions-v1') {
    const byId = new Map(
      structured.intentions.flatMap((candidate) =>
        candidate.intention === undefined || candidate.intention.status !== 'active'
          ? []
          : [[candidate.intention.id, candidate] as const],
      ),
    );
    const active = [...byId.values()].map((candidate) => candidate.intention!);
    for (const entry of triggeredIntentions(active, context)) {
      const candidate = byId.get(entry.intention.id);
      lines.push({
        column: 'self',
        kind: 'optional',
        text: `此刻想起 [${entry.intention.id}] ${cutLine(intentionLine(entry), 40)}`,
        ...(candidate === undefined ? {} : { key: memorySourceKeyId(candidate.sourceKey) }),
      });
    }
  }
  return lines;
}

function selfPageOf(context: Readonly<Record<string, unknown>>): string | undefined {
  const notebook = isObject(context.notebook) ? context.notebook : undefined;
  const page =
    notebook !== undefined && isObject(notebook.selfPage) ? notebook.selfPage : undefined;
  return page === undefined ? undefined : str(page.statement);
}

const stripCitations = (text: string): string =>
  text
    .replace(/\s*\[[EJLA]\d+(?:\]\s*\[[EJLA]\d+)*\]/gu, '')
    .replace(/〔来源：[^〕]+〕/gu, '')
    .trim();

// ---------------------------------------------------------------------------------------------
// Column 4: 眼前的人和事 (and the graph's optional scene lines)

const URGENT_REASONS = [
  'interrupt:household-care:',
  'interrupt:body-threshold:',
  'interrupt:food-out:',
  'interrupt:illness:',
];
const URGENT_INTERRUPTS = new Set(['household-care', 'body-threshold', 'food-out', 'illness']);
const MENU_ACTION_LINE = /^\[h[0-9a-z]{6,}\]\s/u;

function sceneLines(input: ResidentBriefInput): BriefLine[] {
  const { context } = input;
  const nameOf = namesIn(context);
  const lines: BriefLine[] = [];
  const push = (kind: BriefLineKind, text: string, route?: string) => {
    const body = oneLine(text);
    if (body === '') return;
    lines.push({ column: 'scene', kind, text: body, ...(route === undefined ? {} : { route }) });
  };
  const reason = typeof context.wakeReason === 'string' ? context.wakeReason : '';
  const scheduler = isObject(context.lifeScheduler) ? context.lifeScheduler : undefined;
  const nearbyPeopleObj = isObject(context.nearbyPeople) ? context.nearbyPeople : undefined;
  const nearbyItems = nearbyPeopleObj === undefined ? [] : list(nearbyPeopleObj.items);
  const nearbyTotal = nearbyPeopleObj === undefined ? 0 : Number(nearbyPeopleObj.total ?? 0);
  const presentComplete = nearbyPeopleObj !== undefined && nearbyTotal === nearbyItems.length;
  const presentIds = new Set(
    nearbyItems.map((p) => (typeof p.id === 'string' ? p.id : '')).filter((id) => id !== ''),
  );
  const isDefinitelyAbsent = (id: string | undefined) =>
    id !== undefined && id !== '' && presentComplete && !presentIds.has(id);
  const inPersonSpeakerId = reason.startsWith('interrupt:in-person:speaker:')
    ? reason.slice('interrupt:in-person:speaker:'.length).replace(/:spk-[0-9a-f]+$/u, '') ||
      undefined
    : undefined;
  const speakerAbsent = isDefinitelyAbsent(inPersonSpeakerId);
  const hasInboxFromSpeaker =
    inPersonSpeakerId !== undefined &&
    isObject(context.inbox) &&
    list(context.inbox.items).some(
      (m) => (typeof m.senderId === 'string' ? m.senderId : '') === inPersonSpeakerId,
    );
  const baseWakeText = wakeReasonText(
    context.wakeReason,
    nameOf,
    scheduler?.version === 'life-scheduler-v1',
  );
  const annotatedWakeText = speakerAbsent
    ? `${baseWakeText}${hasInboxFromSpeaker ? '（已离开，另发有私信）' : '（已离开）'}`
    : baseWakeText;
  push(
    URGENT_REASONS.some((prefix) => reason.startsWith(prefix)) ? 'critical' : 'action',
    `为什么醒：${annotatedWakeText}`,
  );
  const previousWakeNote = str(context.previousWakeNote);
  if (previousWakeNote !== undefined) push('critical', `上次醒来：${previousWakeNote}`);
  for (const item of list(isObject(context.interrupts) ? context.interrupts.pending : []))
    if (typeof item.type === 'string' && URGENT_INTERRUPTS.has(item.type))
      push('critical', str(item.summary) ?? '');
  if (isObject(context.replyWake)) {
    const replySpeakerId =
      typeof context.replyWake.speakerId === 'string' ? context.replyWake.speakerId : undefined;
    push(
      'action',
      isDefinitelyAbsent(replySpeakerId)
        ? `这是一次回话醒来（对方已离开，此刻不在你身边；如需联系请发私信 say({to:"${replySpeakerId}"}) 或先 go 去找对方），也可以记一笔或不回。`
        : '这是一次回话醒来：可以当面回话（say），可以记一笔，也可以不回；不回时对方只看到我没说话。',
    );
  }
  for (const note of input.notes ?? []) push('action', `说明：${note}`);
  const aiNative = isAiNative(context);
  const activeRoutes = routesFor(context);
  const pending = slotLines(context.pendingRequests);
  const pendingNow = aiNative
    ? pendingLines(context)
        .filter((line) => !MENU_ACTION_LINE.test(line))
        .map((line) => line.replace(/\[h[0-9a-z]{6,}\]\s*/gu, '').trim())
        .filter((line) => line !== '')
    : pendingLines(context);
  if (pendingNow.length > 0) push('action', '待我回应：');
  for (const line of pendingNow) push('action', line, activeRoutes.pending);
  if (pending.total > pending.lines.length)
    push(
      'action',
      `（待回应共 ${pending.total} 条，另有 ${pending.total - pending.lines.length} 条，${activeRoutes.pending}）`,
    );
  for (const line of heardLines(context)) push('context', `听到：${line}`);
  for (const line of inboxLines(context, nameOf))
    push('action', `私信：${line}`, activeRoutes.messages);
  for (const line of hereLines(context, nameOf)) push('context', line);
  for (const line of feedLines(context)) push('context', `新近：${line}`);
  if (!aiNative) {
    const menu = slotLines(context.placeMenu);
    const actions = menu.lines.filter((line) => MENU_ACTION_LINE.test(line));
    const notes = menu.lines.filter((line) => !MENU_ACTION_LINE.test(line));
    if (actions.length > 0) push('action', '此处可做（句柄直接 do，不必先 look）：');
    for (const line of actions) push('action', line, activeRoutes.menu);
    if (menu.total > menu.lines.length)
      push(
        'action',
        `（菜单共 ${menu.total} 条，另有 ${menu.total - menu.lines.length} 条，${activeRoutes.menu}）`,
      );
    for (const line of notes) push('context', `说明：${line}`);
  }
  for (const line of signpostLines(context))
    push(line.startsWith('利害提醒：') ? 'action' : 'context', line);
  if (input.task !== undefined && input.task.trim() !== '') push('action', input.task);
  if (aiNative && resolveResidentBatchCueEnabled(input.batchCue))
    lines.push({
      column: 'scene',
      kind: 'action',
      text: `<system-reminder>${oneLine(AI_NATIVE_BATCH_CUE_LINE)}</system-reminder>`,
      maxTokens: LINE_TOKENS.batchCue,
    });
  return lines;
}

const candidateTag = (candidate: MemoryGraphCandidate): string =>
  candidate.provenance === undefined || candidate.provenance === 'witnessed'
    ? ''
    : provenanceTag(candidate.provenance);
const candidateRef = (candidate: MemoryGraphCandidate): string => {
  const id = candidate.sourceKey.sourceId;
  return /^[EJL]\d+$/u.test(id) ? `〔${id}〕` : '';
};
const fragment = (candidate: MemoryGraphCandidate, tokens: number): string =>
  `${cutLine(stripCitations(candidate.summary), tokens)}${candidateRef(candidate)}${candidateTag(candidate)}`;

/** Graph lines for the scene: people here, life nodes, this place, worries due, older events. */
function sceneOptionalLines(input: ResidentBriefInput): BriefLine[] {
  const { context, structured } = input;
  if (structured === undefined) return [];
  const lines: BriefLine[] = [];
  const add = (text: string, key: string) =>
    lines.push({ column: 'scene', kind: 'optional', text: oneLine(text), key });
  const nearbyPeopleObj = isObject(context.nearbyPeople) ? context.nearbyPeople : undefined;
  const nearbyItems = nearbyPeopleObj === undefined ? [] : list(nearbyPeopleObj.items);
  const nearbyTotal = nearbyPeopleObj === undefined ? 0 : Number(nearbyPeopleObj.total ?? 0);
  const presentComplete = nearbyPeopleObj !== undefined && nearbyTotal === nearbyItems.length;
  const presentIds = new Set(
    nearbyItems.map((p) => (typeof p.id === 'string' ? p.id : '')).filter((id) => id !== ''),
  );
  for (const person of structured.people) {
    const parts: { text: string; key: string }[] = [];
    if (person.card !== undefined)
      parts.push({
        text: `我对${person.name}的看法：${fragment(person.card, 34)}`,
        key: memorySourceKeyId(person.card.sourceKey),
      });
    const recent = person.recent[0];
    if (recent !== undefined) {
      const recentAbsent =
        presentComplete && !presentIds.has(person.id) && recent.summary.includes('当面对你说');
      parts.push({
        text: `和${person.name}最近一次${recentAbsent ? '（已离开）' : ''}：${fragment(recent, 30)}`,
        key: memorySourceKeyId(recent.sourceKey),
      });
    }
    if (person.townRecords > 0)
      parts.push({
        text: `镇上记着我和${person.name}的往来 ${person.townRecords} 笔（recall person=${person.name} 可逐笔翻）`,
        key: `town-records:${person.id}`,
      });
    for (const part of parts) add(part.text, part.key);
  }
  const now = typeof context.simulationTime === 'number' ? context.simulationTime : 0;
  const clock = isObject(context.clock) ? context.clock : undefined;
  const dayLength =
    typeof clock?.dayLengthMs === 'number' && clock.dayLengthMs > 0
      ? clock.dayLengthMs
      : 86_400_000;
  const nameOf = namesIn(context);
  const lifeByEvent = new Map<number, MemoryGraphCandidate>();
  const milestones = structured.life.flatMap((candidate) => {
    const node = candidate.lifeNode;
    if (node === undefined) return [];
    lifeByEvent.set(node.seq, candidate);
    return [
      {
        seq: node.seq,
        category: node.category ?? 'contract',
        occurredAt: node.occurredAt,
        text: node.text,
        peerIds: node.peerIds,
        ...(node.learnedAt === undefined ? {} : { learnedAt: node.learnedAt }),
        ...(node.invalidatedAt === undefined ? {} : { invalidatedAt: node.invalidatedAt }),
        ...(node.eventId === undefined ? {} : { eventId: node.eventId }),
      },
    ];
  });
  for (const milestone of compactLifeSpine(milestones as Parameters<typeof compactLifeSpine>[0], {
    now,
    limit: 3,
  })) {
    const candidate = lifeByEvent.get(milestone.seq);
    add(
      `人生节点：${cutLine(lifeSpineLine(milestone, { dayLengthMs: dayLength, nameOf: (id) => nameOf(id) }), 40)}`,
      candidate === undefined ? `life:${milestone.seq}` : memorySourceKeyId(candidate.sourceKey),
    );
  }
  let older = 0;
  for (const candidate of structured.scene) {
    if (older >= 3) break;
    if (candidate.recordKind === 'person-card' || candidate.recordKind === 'life-node') continue;
    const key = memorySourceKeyId(candidate.sourceKey);
    const label =
      candidate.recordKind === 'door'
        ? '门道'
        : candidate.recordKind === 'worry'
          ? '心事'
          : candidate.cue?.kind === 'place'
            ? '上次在这里'
            : '想起';
    add(`${label}：${fragment(candidate, 32)}`, key);
    older++;
  }
  return lines;
}

function isUrgentBriefScene(context: Readonly<Record<string, unknown>>): boolean {
  const reason = typeof context.wakeReason === 'string' ? context.wakeReason : '';
  if (URGENT_REASONS.some((prefix) => reason.startsWith(prefix))) return true;
  if (
    list(isObject(context.interrupts) ? context.interrupts.pending : []).some(
      (item) => typeof item.type === 'string' && URGENT_INTERRUPTS.has(item.type),
    )
  )
    return true;
  const perception = isObject(context.perception) ? context.perception : undefined;
  const attention =
    perception !== undefined && isObject(perception.attention) ? perception.attention : undefined;
  if (attention?.critical === true) return true;
  return list(attention?.items).some((item) => item.critical === true);
}

function flashLines(input: ResidentBriefInput): BriefLine[] {
  const { context, spontaneousRecall } = input;
  const slice = isObject(context.associativeRecall) ? context.associativeRecall : undefined;
  if (slice?.spontaneousRecall === false) return [];
  if (isUrgentBriefScene(context)) return [];
  const shown =
    spontaneousRecall !== undefined
      ? str(spontaneousRecall.text)
      : slice === undefined
        ? undefined
        : str(slice.shown);
  return shown === undefined
    ? []
    : [
        {
          column: 'flash',
          kind: 'optional',
          text: cutLine(shown, RESIDENT_BRIEF_BUDGET.flashTokens - 8),
          key: spontaneousRecall?.evidenceId ?? spontaneousRecall?.entryId ?? 'flash',
        },
      ];
}

// ---------------------------------------------------------------------------------------------
// Layout

/**
 * Necessary items moved out of the facts column, behind routes that find each one: the exact
 * record (`recall about=<ref>`) for up to eight, then one `person=` route per counterparty and
 * the exact record of any item without one.
 */
function necessaryNotice(
  moved: readonly NecessaryFactItem[],
  nameOf: (id: string) => string,
): string {
  const refs = [...new Set(moved.map((item) => item.details.ref))];
  const routes = refs.slice(0, 8).map((ref) => `〔about=${ref}〕`);
  if (refs.length > 8) {
    const rest = moved.filter((item) => !refs.slice(0, 8).includes(item.details.ref));
    const peers = [
      ...new Set(rest.flatMap((item) => (item.peerId === undefined ? [] : [item.peerId]))),
    ];
    for (const id of peers) routes.push(`〔person=${nameOf(id).replace(/（[^）]*）$/u, '')}〕`);
    for (const item of rest)
      if (item.peerId === undefined && !routes.includes(`〔about=${item.details.ref}〕`))
        routes.push(`〔about=${item.details.ref}〕`);
  }
  return `（还有 ${moved.length} 条必要事项没列全，用 recall 查${routes.join('')}）`;
}

function routeNotice(count: number, route: string): string {
  return `（另有 ${count} 条，${route}）`;
}

/**
 * What gives way, in order, while the message is over its limit. A step with `columnOver` runs
 * only while that column is over its target: the menu, pending requests and messages beyond the
 * scene's 1,000 move behind their routes before the status, identity or necessary items do.
 */
const DROP_ORDER: readonly {
  readonly kind: BriefLineKind;
  readonly columns: readonly ResidentBriefColumnId[];
  readonly columnOver?: number;
}[] = [
  { kind: 'optional', columns: ['flash'] },
  { kind: 'optional', columns: ['scene'] },
  { kind: 'optional', columns: ['self'] },
  { kind: 'context', columns: ['scene'] },
  { kind: 'action', columns: ['scene'], columnOver: RESIDENT_BRIEF_BUDGET.sceneTarget },
  { kind: 'context', columns: ['facts'] },
  { kind: 'identity', columns: ['self'] },
  { kind: 'necessary', columns: ['facts'] },
  { kind: 'action', columns: ['scene'] },
];

/** Lay out one dynamic message: the four columns, the cuts and the marks lane B reads. */
export function layoutResidentBrief(input: ResidentBriefInput): ResidentBriefLayout {
  const limit = input.limitTokens ?? RESIDENT_BRIEF_BUDGET.totalTokens;
  const { context } = input;
  const nameOf = namesIn(context);
  const cut: ResidentBriefCut[] = [];
  const scenePeople = new Set((input.structured?.people ?? []).map((person) => person.id));
  for (const card of personCardsOf(context)) scenePeople.add(card.id);

  // Whole lines, each capped; content is escaped so no quoted word opens a column.
  const activeRoutes = routesFor(context);
  const capped = (line: BriefLine): BriefLine => {
    const tokens =
      line.maxTokens ??
      (line.kind === 'necessary'
        ? LINE_TOKENS.necessary
        : line.kind === 'optional'
          ? LINE_TOKENS.optional
          : line.kind === 'context'
            ? LINE_TOKENS.context
            : LINE_TOKENS.action);
    const escaped = escapeColumnBounds(line.text);
    if (estimateTokens(escaped) <= tokens) return { ...line, text: escaped };
    const head = cutToTokens(escaped, tokens);
    const suffix =
      line.item !== undefined
        ? `（全文用 recall 查〔about=${line.item.details.ref}〕）`
        : line.route === activeRoutes.messages
          ? `（未完，${activeRoutes.messages}）`
          : '';
    return { ...line, text: `${head}${suffix}` };
  };
  const facts = factLines(input, scenePeople).map(capped);
  const identity = identityLines(context).map(capped);
  const scene = sceneLines(input).map(capped);

  // Optional memory: one evidence once, the self part <= 150, flash + scene lines <= 300, all
  // <= 450; what does not fit stays for recall and is counted in `cut`.
  const seenKeys = new Set<string>();
  const seenText = new Set<string>();
  const takeOptional = (candidates: readonly BriefLine[], budget: number): BriefLine[] => {
    const kept: BriefLine[] = [];
    let used = 0;
    for (const line of candidates.map(capped)) {
      if ((line.key !== undefined && seenKeys.has(line.key)) || seenText.has(line.text)) {
        cut.push(cutOf(line, 'duplicate-source'));
        continue;
      }
      const cost = estimateTokens(line.text) + 1;
      if (used + cost > budget) {
        cut.push(cutOf(line, 'optional-budget'));
        continue;
      }
      kept.push(line);
      used += cost;
      if (line.key !== undefined) seenKeys.add(line.key);
      seenText.add(line.text);
    }
    return kept;
  };
  const budget = RESIDENT_BRIEF_BUDGET;
  const selfTitle = estimateTokens(RESIDENT_BRIEF_TITLES.self) + 1;
  const identityKept: BriefLine[] = [];
  {
    let used = selfTitle;
    for (const line of identity) {
      const cost = estimateTokens(line.text) + 1;
      if (used + cost > budget.identityTokens) {
        const room = budget.identityTokens - used - 1;
        const short = room >= 12 ? cutToTokens(line.text, room) : '';
        if (short !== '' && short !== '…') {
          identityKept.push({ ...line, text: short });
          used += estimateTokens(short) + 1;
        }
        cut.push(cutOf(line, 'identity-budget'));
        continue;
      }
      identityKept.push(line);
      used += cost;
    }
  }
  const selfOptional = takeOptional(selfOptionalLines(input), budget.selfOptionalTokens);
  const selfUsed = sumTokens(selfOptional);
  const flash = takeOptional(flashLines(input), budget.flashTokens);
  const flashUsed =
    sumTokens(flash) + (flash.length > 0 ? estimateTokens(RESIDENT_BRIEF_TITLES.flash) + 2 : 0);
  const sceneOptional = takeOptional(
    sceneOptionalLines(input),
    Math.max(
      0,
      Math.min(
        budget.sceneOptionalTokens - flashUsed,
        budget.optionalTokens - selfUsed - flashUsed,
      ),
    ),
  );

  // The scene lines from the graph sit after the people here, before the feed and the menu.
  const hereAt = scene.findIndex((line) => line.text.startsWith('在这里的人'));
  const sceneAll = [
    ...scene.slice(0, hereAt < 0 ? scene.length : hereAt + 1),
    ...sceneOptional,
    ...scene.slice(hereAt < 0 ? scene.length : hereAt + 1),
  ];
  const columns: Record<ResidentBriefColumnId, BriefLine[]> = {
    facts,
    self: [...identityKept, ...selfOptional],
    flash,
    scene: sceneAll,
  };
  const moved: NecessaryFactItem[] = [];
  const movedActions = new Map<string, number>();

  const columnText = (id: ResidentBriefColumnId): string => {
    const body = columns[id].map((line) => line.text);
    if (id === 'facts' && moved.length > 0) body.push(necessaryNotice(moved, nameOf));
    if (id === 'scene')
      for (const [route, count] of movedActions) body.push(routeNotice(count, route));
    return body.length === 0 ? '' : [RESIDENT_BRIEF_TITLES[id], ...body].join('\n');
  };
  const render = () => {
    // The flash column shows only before a scene column.
    const scenePresent = columnText('scene') !== '';
    return COLUMN_ORDER.filter((id) => id !== 'flash' || scenePresent)
      .map(columnText)
      .filter((text) => text !== '')
      .join('\n\n');
  };

  let text = render();
  for (const step of DROP_ORDER) {
    for (const column of step.columns) {
      while (
        estimateTokens(text) > limit &&
        (step.columnOver === undefined || estimateTokens(columnText(column)) > step.columnOver)
      ) {
        const lines = columns[column];
        let at = -1;
        for (let index = lines.length - 1; index >= 0; index--)
          if (
            lines[index]!.kind === step.kind &&
            // An action line leaves only behind its route; one without a route stays.
            (step.kind !== 'action' || lines[index]!.route !== undefined)
          ) {
            at = index;
            break;
          }
        if (at < 0) break;
        const [line] = lines.splice(at, 1);
        if (line!.item !== undefined) moved.unshift(line!.item);
        else if (line!.route !== undefined)
          movedActions.set(line!.route, (movedActions.get(line!.route) ?? 0) + 1);
        cut.push(cutOf(line!, 'over-limit'));
        text = render();
      }
    }
  }

  const tokens = estimateTokens(text);
  const optionalTokensOf = (id: ResidentBriefColumnId) =>
    sumTokens(columns[id].filter((line) => line.kind === 'optional'));
  const renderedColumns: ResidentBriefColumn[] = COLUMN_ORDER.flatMap((id) => {
    const body = columnText(id);
    if (body === '' || (id === 'flash' && columnText('scene') === '')) return [];
    return [
      {
        id,
        title: RESIDENT_BRIEF_TITLES[id],
        lines: columns[id].length,
        tokens: estimateTokens(body),
        optionalTokens: optionalTokensOf(id),
      },
    ];
  });
  const shownItems = columns.facts.flatMap((line) =>
    line.item === undefined || line.text.includes('（全文用 recall 查') ? [] : [line.item],
  );
  return {
    version: RESIDENT_BRIEF_VERSION,
    mode: input.mode,
    text,
    tokens,
    limitTokens: limit,
    columns: renderedColumns,
    optionalTokens:
      optionalTokensOf('self') + optionalTokensOf('flash') + optionalTokensOf('scene'),
    cut,
    necessaryOverflow: moved.length,
    necessaryTotal: input.necessary?.items.length ?? 0,
    rendered: renderedMarks(input.necessary, shownItems),
  };
}

const sumTokens = (lines: readonly BriefLine[]) =>
  lines.reduce((sum, line) => sum + estimateTokens(line.text) + 1, 0);

function cutOf(line: BriefLine, reason: ResidentBriefCutReason): ResidentBriefCut {
  return {
    column: line.column,
    kind: line.kind,
    reason,
    text: line.text.slice(0, 60),
    ...(line.item === undefined
      ? {}
      : { itemId: line.item.itemId, route: `recall about=${line.item.details.ref}` }),
    ...(line.key === undefined ? {} : { sourceKey: line.key }),
    ...(line.route === undefined ? {} : { route: line.route }),
  };
}

/**
 * Per counterparty, the decision types for which every relevant necessary item was rendered in
 * full: the counterparty's own items and the resident's reminders and permissions, which the
 * world query returns for any named counterparty.
 */
function renderedMarks(
  necessary: NecessaryFactsResult | undefined,
  shown: readonly NecessaryFactItem[],
): ResidentBriefRenderedMarks {
  if (necessary === undefined)
    return {
      necessaryItemIds: [],
      deliveryMarks: { version: NECESSARY_DELIVERY_MARKS_VERSION, marks: [] },
    };
  const shownIds = new Set(shown.map((item) => item.itemId));
  const peers = new Set<string>();
  for (const item of necessary.items) {
    if (item.peerId !== undefined) peers.add(item.peerId);
    for (const id of item.participantIds) if (id !== necessary.viewerId) peers.add(id);
  }
  const marks: NecessaryDeliveryMark[] = [...peers]
    .sort()
    .map((peerId) => {
      const decisionTypes = (Object.keys(NECESSARY_DECISION_CATEGORIES) as NecessaryDecisionType[])
        .filter((type) => type !== '普通醒来')
        .filter((type) => {
          const categories = new Set(NECESSARY_DECISION_CATEGORIES[type]);
          return necessary.items.every((item) => {
            if (!categories.has(item.category)) return true;
            const related =
              item.peerId === peerId ||
              item.participantIds.includes(peerId) ||
              item.category === 'reminder' ||
              item.category === 'authority-permission';
            return !related || shownIds.has(item.itemId);
          });
        });
      return { counterpartyId: peerId, decisionTypes };
    })
    .filter((entry) => entry.decisionTypes.length > 0);
  return {
    commitSequence: necessary.commitSequence,
    necessaryItemIds: [...shownIds].sort(),
    deliveryMarks: { version: NECESSARY_DELIVERY_MARKS_VERSION, marks },
  };
}
