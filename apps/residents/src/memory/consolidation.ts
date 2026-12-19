import {
  CONSOLIDATION_DOORS_MAX,
  CONSOLIDATION_PERSON_CHARS,
  CONSOLIDATION_SELF_CHARS,
  CONSOLIDATION_WORRIES_MAX,
  episodeLine,
  nameIdMismatches,
  nextConsolidationEntryId,
  normalizeConsolidationEntryStamps,
  recordLearnedAt,
  recordVisibleAt,
  type ConsolidationBlockKind,
  type ConsolidationBlocks,
  type ConsolidationEntryStamp,
  type ConsolidationEntryStamps,
  type ConsolidationPersonCard,
  type Episode,
  type Jot,
  type WorkingMemory,
} from './workingMemory';
import {
  detectProvenance,
  isExplicitCorrection,
  isTurningPointLine,
  isUncertain,
  provenanceTag,
  wouldUpgradeProvenance,
  wouldWidenScope,
} from './provenance';

/**
 * resident-memory-v2 sleep consolidation: one request a night (shared prefix with the wake, so the
 * provider's prefix cache still holds), a line-oriented diff of the four blocks, and deterministic
 * validation before the answer is accepted into the memory log. Nothing here calls a model or
 * writes the log; the driver schedules the request with background priority and appends the event.
 *
 * The format is deliberately plain:
 *
 *   ## 我
 *   保留：<old text> | 改写：<old> => <new> | 新增：<new> | 淡忘：<old> — <reason>
 *   ## 人
 *   ### 王二（r2）
 *   改写：<old card> => <new card> [E3]
 *   ## 门道
 *   新增：茶馆下午茶便宜 [E2]
 *   ## 心事
 *   新增：答应高雪梅一起玩｜线索：见到高雪梅 [E3]
 *   淡忘：<old worry> — 已兑现 [E5]
 */

const HEADINGS = {
  self: '## 我',
  people: '## 人',
  doors: '## 门道',
  worries: '## 心事',
} as const;

type ActionKind = 'keep' | 'rewrite' | 'add' | 'forget';
const ACTION_LABEL: Readonly<Record<string, ActionKind>> = {
  保留: 'keep',
  改写: 'rewrite',
  新增: 'add',
  淡忘: 'forget',
};
const ACTION_LINE = /^(保留|改写|新增|淡忘)(?:\s*[：:]\s*|\s+(?=(?:我|人|门|心)\d+))(.*)$/u;
const SHORT_ENTRY_ID = /^((?:我|人|门|心))(\d+)\s*(.*)$/u;
const PERSON_HEADER = /^###\s+(.+)$/u;
const NAMED_PAIR =
  /^([\p{Script=Han}\p{L} ·]{1,20})\s*[（(]\s*([a-z][a-z0-9:]*(?:-[a-z0-9]+)*-r\d+)\s*[）)]\s*$/u;
const RECORD_ID = /\b[a-z][a-z0-9]*(?:-[a-z0-9]+)*-[0-9a-f]{6,}\b/gu;
const CITATION =
  /\[E\d+\]|\[J\d+\]|〔(?:随手记|经历)\d+〕|\[[^\]]*\b[a-z][a-z0-9]*(?:-[a-z0-9]+)*-[0-9a-f]{6,}\b[^\]]*\]/u;
const ENTRY_KIND_OF_PREFIX: Readonly<Record<string, ConsolidationBlockKind>> = {
  我: 'self',
  人: 'people',
  门: 'doors',
  心: 'worries',
};
const PROMISE_CARD = /(答应|承诺|约定|说好|保证|欠|托我|托付)/u;
const CORRECTION_WORDS =
  /(?:原以为|之前以为|以前以为|后来得知|后来才知|才知道|后来证实|其实已经|其实不是|早就不是|其实并非|并不是|更正|纠正|修正|核实|推翻|新证据|确认不是|确认并非|其实是误传|已经?不再|已离职|已辞职|已辞退|已停业|已破产|已关闭|已搬走|已迁走|已去世|已过世|已还清|已取消|已卸任|已撤职|已解除|已失效|已到期|辞了工|辞职了|不做了|不干了)/u;

/** A deterministic "Day N" label for a correction, preserving the gap from what I used to think. */
function correctionDayPrefix(at: number | undefined, dayLengthMs: number | undefined): string {
  if (
    at === undefined ||
    dayLengthMs === undefined ||
    !Number.isFinite(at) ||
    !Number.isFinite(dayLengthMs) ||
    dayLengthMs <= 0
  )
    return '后来得知';
  return `Day ${Math.floor(at / dayLengthMs) + 1} 得知`;
}

/**
 * Gap 2 (append-only cognitive correction): when a rewrite corrects an invalidated belief, keep the
 * old record and the time gap instead of erasing it: "原以为…，Day N 得知：…". Repeated corrections
 * keep the earlier record once and only append the new revision.
 */
function preserveCorrection(
  oldText: string,
  newText: string,
  input: { readonly at?: number | undefined; readonly dayLengthMs?: number | undefined },
): { readonly text: string; readonly corrected: boolean } {
  const old = oldText.trim();
  const next = newText.trim();
  if (old === '' || next === '' || old === next || !CORRECTION_WORDS.test(next))
    return { text: next, corrected: false };
  if (next.includes(old)) return { text: next, corrected: true };
  const oldCore = old.replace(/[。！？!?.]+$/u, '');
  const oldBelief = /^(?:原以为|之前以为|以前以为)/u.test(oldCore) ? oldCore : `原以为${oldCore}`;
  if (/^(?:原以为|之前以为|以前以为)/u.test(next) && /Day\s*\d+/u.test(next))
    return { text: next, corrected: true };
  return {
    text: `${oldBelief}，${correctionDayPrefix(input.at, input.dayLengthMs)}：${next}`,
    corrected: true,
  };
}
const AFFECTION_SCORE = /(好感度|好感值|亲密度|好感分|好感)[^\n。；;]{0,6}[+-]?\d+/u;
const FAVOR_ACTS = '(?:帮忙|帮过|帮了|帮助|照顾|请客|送礼|随礼|礼物|人情)';
const FAVOR_DEBT = new RegExp(
  `${FAVOR_ACTS}[^。；\n]{0,16}(?:(?:欠|该给|应给)[^。；\n]{0,10}(?:元|块|钱|款|债)|欠款|欠债|债务|债权|欠条|借条|折合|折成|折算|算作|当作|当成|记为|转为|变成|结算)|(?:欠款|欠债|债务|债权|欠条|借条|折合|折成|折算|算作|当作|当成|记为|转为|变成|结算)[^。；\n]{0,16}${FAVOR_ACTS}`,
  'u',
);

function forbiddenTextReason(text: string): string | undefined {
  if (AFFECTION_SCORE.test(text)) return `不写好感度/好感值/亲密度数字：「${text.slice(0, 60)}」`;
  if (FAVOR_DEBT.test(text))
    return `人情、帮助、随礼不能自动折成欠款或债权：「${text.slice(0, 60)}」`;
  return undefined;
}

type ParsedLine = {
  readonly action: ActionKind;
  /** For 改写: the old text left of =>; for 保留/淡忘: the old text. */
  readonly oldText?: string;
  /** For 保留/改写/新增: the resulting text. */
  readonly text?: string;
  /** The raw content after the action label (used for citations on 淡忘). */
  readonly raw: string;
  /** New-style short entry id (e.g. 人7) the operation addresses, when given. */
  readonly targetId?: string;
  /** Block the short id prefix names; checked against the section it appears in. */
  readonly targetKind?: ConsolidationBlockKind;
};

function parseActionLine(line: string): ParsedLine | undefined {
  const match = ACTION_LINE.exec(line.trim());
  if (match === null) return undefined;
  const action = ACTION_LABEL[match[1]!]!;
  let raw = match[2]!.trim();
  let targetId: string | undefined;
  let targetKind: ConsolidationBlockKind | undefined;
  const bracketed = /^\[([我人门心])(\d+)\s+v\d+\]\s*/u.exec(raw);
  if (bracketed !== null) {
    targetId = `${bracketed[1]!}${bracketed[2]!}`;
    targetKind = ENTRY_KIND_OF_PREFIX[bracketed[1]!];
    raw = raw.slice(bracketed[0].length).trim();
  }
  const short = SHORT_ENTRY_ID.exec(raw);
  if (short !== null) {
    targetId = `${short[1]!}${short[2]!}`;
    targetKind = ENTRY_KIND_OF_PREFIX[short[1]!];
    raw = short[3]!.trim();
  }
  const withTarget = (parsed: Omit<ParsedLine, 'targetId' | 'targetKind'>): ParsedLine => ({
    ...parsed,
    ...(targetId === undefined ? {} : { targetId }),
    ...(targetKind === undefined ? {} : { targetKind }),
  });
  if (action === 'keep') return withTarget({ action, text: raw, raw });
  if (action === 'add') return withTarget({ action, text: raw, raw });
  if (action === 'rewrite') {
    const arrow = /^(.*?)\s*(?:=>|→)\s*(.*)$/u.exec(raw);
    if (arrow !== null)
      return withTarget({ action, oldText: arrow[1]!.trim(), text: arrow[2]!.trim(), raw });
    return withTarget({ action, text: raw, raw });
  }
  // 淡忘：<old> — <reason>. The old text is everything before the dash; the reason keeps citations.
  const dash = /^(.*?)\s*(?:—|--|｜|\|)\s*(.*)$/u.exec(raw);
  if (dash !== null)
    return withTarget({ action, oldText: dash[1]!.trim(), text: dash[2]!.trim(), raw });
  return withTarget({ action, oldText: raw, raw });
}

const normalize = (text: string) =>
  text
    .replace(/\s+/gu, '')
    .replace(/[。；，、,.;!?！？]/gu, '')
    .trim();

function findPrevious(entries: readonly string[], oldText: string | undefined): number {
  if (oldText === undefined || oldText === '') return -1;
  const norm = normalize(oldText);
  if (norm === '') return -1;
  for (const [index, entry] of entries.entries()) {
    const candidate = normalize(entry);
    if (candidate === norm) return index;
    if (norm.length >= 4 && candidate.length >= 4) {
      if (candidate.includes(norm) || norm.includes(candidate)) return index;
    }
  }
  return -1;
}

function applyList(
  previous: readonly string[],
  lines: readonly ParsedLine[],
  options: {
    readonly protectForget?: boolean;
    readonly protectTurningPoints?: boolean;
    readonly at?: number;
    readonly dayLengthMs?: number;
    readonly kind?: ConsolidationBlockKind;
    readonly previousStamps?: readonly ConsolidationEntryStamp[];
    readonly upgradeCheck?: (oldText: string, newText: string) => boolean;
    readonly scopeCheck?: (oldText: string, newText: string) => boolean;
  } = {},
): {
  readonly result: string[];
  readonly stamps: ConsolidationEntryStamp[];
  readonly deleted: number;
  readonly uncitedDeleted: number;
  readonly retainedProtected: number;
  readonly upgraded?: string;
  readonly widened?: string;
} {
  let upgraded: string | undefined;
  let widened: string | undefined;
  let uncitedDeleted = 0;
  const covered = new Set<number>();
  const deleted = new Set<number>();
  const result: string[] = [];
  const stamps: ConsolidationEntryStamp[] = [];
  const usedIds = new Set<string>((options.previousStamps ?? []).map((stamp) => stamp.id));
  let retainedProtected = 0;
  const kind = options.kind ?? 'doors';
  const baseStamps = options.previousStamps ?? [];
  const oldStamp = (index: number): ConsolidationEntryStamp =>
    baseStamps[index] ?? {
      id: nextConsolidationEntryId(kind, [...baseStamps, ...stamps]),
      version: 1,
    };
  const newStamp = (): ConsolidationEntryStamp => {
    let stamp = { id: nextConsolidationEntryId(kind, [...baseStamps, ...stamps]), version: 1 };
    while (usedIds.has(stamp.id))
      stamp = {
        id: nextConsolidationEntryId(kind, [...baseStamps, ...stamps, stamp]),
        version: 1,
      };
    usedIds.add(stamp.id);
    return stamp;
  };
  const push = (text: string, stamp?: ConsolidationEntryStamp) => {
    const cleaned = text.trim();
    if (cleaned === '' || result.includes(cleaned)) return;
    result.push(cleaned);
    stamps.push(stamp ?? newStamp());
  };
  const matchIndex = (line: ParsedLine): number => {
    if (line.targetId !== undefined) {
      if (line.targetKind !== undefined && line.targetKind !== kind) return -1;
      return baseStamps.findIndex((stamp) => stamp.id === line.targetId);
    }
    return findPrevious(previous, line.oldText);
  };
  for (const line of lines) {
    if (line.action === 'add') {
      if (line.text !== undefined && line.text !== '') push(line.text);
      continue;
    }
    const matched = matchIndex(line);
    if (line.action === 'keep') {
      if (matched >= 0) {
        covered.add(matched);
        push(previous[matched]!, oldStamp(matched));
      } else if (line.text !== undefined && line.text !== '') push(line.text);
      continue;
    }
    if (line.action === 'rewrite') {
      if (matched >= 0) covered.add(matched);
      if (line.text !== undefined && line.text !== '') {
        if (matched >= 0) {
          const old = previous[matched]!;
          const isWidened =
            options.scopeCheck !== undefined
              ? options.scopeCheck(old, line.text)
              : wouldWidenScope(old, line.text);
          const isUpgraded =
            options.upgradeCheck !== undefined
              ? options.upgradeCheck(old, line.text)
              : wouldUpgradeProvenance(old, line.text);
          if (isWidened) widened = old;
          if (isUpgraded) upgraded = old;
          if (
            options.protectTurningPoints === true &&
            isTurningPointLine(old) &&
            !isTurningPointLine(line.text)
          ) {
            retainedProtected++;
            push(old, oldStamp(matched));
            continue;
          }
          const oldId = oldStamp(matched);
          push(
            preserveCorrection(old, line.text, {
              ...(options.at === undefined ? {} : { at: options.at }),
              ...(options.dayLengthMs === undefined ? {} : { dayLengthMs: options.dayLengthMs }),
            }).text,
            { id: oldId.id, version: oldId.version + 1 },
          );
          continue;
        }
        push(line.text);
      }
      continue;
    }
    // 淡忘: a worry (or a promise in a person's card) may only be deleted with a cited source.
    if (matched >= 0) {
      covered.add(matched);
      const old = previous[matched]!;
      if (options.protectTurningPoints === true && isTurningPointLine(old)) {
        retainedProtected++;
        push(old, oldStamp(matched));
        continue;
      }
      if (options.protectForget === true && !CITATION.test(line.raw)) {
        // Without a cited source a worry cannot be forgotten: keep the old line as it was.
        retainedProtected++;
        push(old, oldStamp(matched));
        continue;
      }
      if (!CITATION.test(line.raw)) uncitedDeleted++;
      deleted.add(matched);
    }
  }
  for (const [index, entry] of previous.entries()) {
    if (covered.has(index)) continue;
    push(entry, oldStamp(index));
  }
  return {
    result,
    stamps,
    deleted: deleted.size,
    uncitedDeleted,
    retainedProtected,
    ...(upgraded === undefined ? {} : { upgraded }),
    ...(widened === undefined ? {} : { widened }),
  };
}

type RawPersonSection = {
  readonly header: string;
  readonly lines: readonly ParsedLine[];
};

function parseSections(reply: string):
  | {
      readonly ok: true;
      readonly self: readonly ParsedLine[];
      readonly people: readonly RawPersonSection[];
      readonly doors: readonly ParsedLine[];
      readonly worries: readonly ParsedLine[];
    }
  | { readonly ok: false; readonly missing: readonly string[]; readonly bad?: string } {
  const lines = reply.replace(/\r\n/gu, '\n').split('\n');
  const positions: Partial<Record<keyof typeof HEADINGS, number>> = {};
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    for (const key of Object.keys(HEADINGS) as (keyof typeof HEADINGS)[]) {
      if (line === HEADINGS[key] && positions[key] === undefined) positions[key] = index;
    }
  }
  const missing = (Object.keys(HEADINGS) as (keyof typeof HEADINGS)[])
    .filter((key) => positions[key] === undefined)
    .map((key) => HEADINGS[key]);
  if (missing.length > 0) {
    // Models occasionally emit all four headings in order without the `## ` prefix.
    // Accept that only when every missing heading appears as a bare standalone line in strict
    // order (`我 < 人 < 门道 < 心事`) so a genuinely dropped section is still rejected.
    const bareLabel: Readonly<Record<keyof typeof HEADINGS, string>> = {
      self: '我',
      people: '人',
      doors: '门道',
      worries: '心事',
    };
    const fallback: Partial<Record<keyof typeof HEADINGS, number>> = { ...positions };
    const orderedKeys: (keyof typeof HEADINGS)[] = ['self', 'people', 'doors', 'worries'];
    for (const key of orderedKeys) {
      if (fallback[key] !== undefined) continue;
      for (const [index, raw] of lines.entries()) {
        if (raw.trim() === bareLabel[key]) {
          fallback[key] = index;
          break;
        }
      }
    }
    const allPresent = orderedKeys.every((key) => typeof fallback[key] === 'number');
    const inOrder =
      allPresent &&
      fallback.self! < fallback.people! &&
      fallback.people! < fallback.doors! &&
      fallback.doors! < fallback.worries!;
    if (!inOrder) return { ok: false, missing };
    for (const key of orderedKeys) positions[key] = fallback[key]!;
  }
  const sectionLines = (key: keyof typeof HEADINGS): string[] => {
    const start = positions[key]!;
    const later = Object.values(positions).filter(
      (at): at is number => typeof at === 'number' && at > start,
    );
    const end = later.length === 0 ? lines.length : Math.min(...later);
    return lines.slice(start + 1, end).map((line) => line.trim());
  };
  const parseActions = (list: readonly string[]) => {
    const out: ParsedLine[] = [];
    for (const line of list) {
      if (line === '' || line === '（无）' || line === '无') continue;
      if (!ACTION_LINE.test(line)) continue;
      const parsed = parseActionLine(line);
      if (parsed !== undefined) out.push(parsed);
    }
    return out;
  };
  const self = parseActions(sectionLines('self'));
  const doors = parseActions(sectionLines('doors'));
  const worries = parseActions(sectionLines('worries'));
  const people: RawPersonSection[] = [];
  let current: { header: string; lines: string[] } | undefined;
  const flush = () => {
    if (current !== undefined)
      people.push({ header: current.header, lines: parseActions(current.lines) });
    current = undefined;
  };
  for (const line of sectionLines('people')) {
    if (line === '' || line === '（无）' || line === '无') continue;
    const header = PERSON_HEADER.exec(line);
    if (header !== null) {
      flush();
      current = { header: header[1]!.trim(), lines: [] };
      continue;
    }
    if (current === undefined) {
      // An action line without a person header is a format error.
      if (ACTION_LINE.test(line))
        return { ok: false, missing: [], bad: '人块条目必须在 ### 名字（ID） 之下' };
      continue;
    }
    // resident-memory-v2.5 gap 4: a person card may carry a separate 猜测/猜 line.
    if (/^(?:猜测|猜)[：:]/u.test(line)) {
      current.lines.push(`新增：${line}`);
      continue;
    }
    current.lines.push(line);
  }
  flush();
  return { ok: true, self, people, doors, worries };
}

export type ConsolidationParseResult =
  | {
      readonly ok: true;
      readonly blocks: ConsolidationBlocks;
      readonly entryStamps: ConsolidationEntryStamps;
      readonly unknownRefs: readonly string[];
      readonly wrongNames: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'missing'
        | 'format'
        | 'over-limit'
        | 'loss-limit'
        | 'source-upgrade'
        | 'scope-widening'
        | 'forbidden'
        | 'citation';
      readonly message: string;
      readonly missing?: readonly string[];
      readonly over?: readonly string[];
      readonly unknownRefs?: readonly string[];
    };

function checkLimits(blocks: ConsolidationBlocks): string[] {
  const over: string[] = [];
  if ([...blocks.self].length > CONSOLIDATION_SELF_CHARS)
    over.push(`我：${[...blocks.self].length} 字（上限 ${CONSOLIDATION_SELF_CHARS} 字）`);
  for (const person of blocks.people) {
    if ([...person.text].length > CONSOLIDATION_PERSON_CHARS)
      over.push(
        `人卡 ${person.name}：${[...person.text].length} 字（上限 ${CONSOLIDATION_PERSON_CHARS} 字）`,
      );
  }
  if (blocks.doors.length > CONSOLIDATION_DOORS_MAX)
    over.push(`门道：${blocks.doors.length} 条（上限 ${CONSOLIDATION_DOORS_MAX} 条）`);
  if (blocks.worries.length > CONSOLIDATION_WORRIES_MAX)
    over.push(`心事：${blocks.worries.length} 条（上限 ${CONSOLIDATION_WORRIES_MAX} 条）`);
  return over;
}

function parsePersonHeader(
  header: string,
  roster: ReadonlyMap<string, string>,
  previousPeople: readonly ConsolidationPersonCard[],
): { readonly id?: string; readonly name: string } {
  const cleanHeader = header
    .replace(/\s*(?:〔[我人门心]\d+\s+v\d+〕|\[[我人门心]\d+\s+v\d+\])\s*/gu, ' ')
    .trim();
  const pair = NAMED_PAIR.exec(cleanHeader);
  if (pair !== null) {
    const id = pair[2]!;
    return { id, name: roster.get(id) ?? pair[1]!.trim() };
  }
  const name = cleanHeader;
  for (const [id, known] of roster) if (known === name) return { id, name: known };
  const old = previousPeople.find((person) => person.name === name);
  return old?.id === undefined ? { name } : { id: old.id, name: old.name };
}

function findPreviousPerson(
  previous: readonly ConsolidationPersonCard[],
  header: { readonly id?: string; readonly name: string },
  rawHeader: string,
): number {
  for (const [index, card] of previous.entries()) {
    if (header.id !== undefined && card.id === header.id) return index;
    if (card.name !== '' && header.name === card.name) return index;
    if (header.id !== undefined && card.id === undefined && card.name === header.name) return index;
    if (header.name !== '' && rawHeader.includes(header.name) && card.name === header.name)
      return index;
    if (card.id !== undefined && rawHeader.includes(card.id)) return index;
  }
  return -1;
}

export type ConsolidationCitationScope = {
  readonly lastSeq: number;
  readonly lastJotSeq: number;
  readonly material: string;
  /** Full own log when available, so learnedAt and ownership can be checked precisely. */
  readonly episodes?: readonly Episode[];
  readonly jots?: readonly Jot[];
  readonly now?: number;
  readonly at?: number;
  /** Own record ids seen in receipts/sources (beyond the rendered material). */
  readonly ownRefs?: readonly string[];
  readonly previousBlocks?: ConsolidationBlocks;
};

/** Every citation token in a reply: [E#], [J#], 〔随手记#〕, 〔经历#〕 and bracketed record ids. */
function citedEpisodeSeqs(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(/\[E(\d+)\]|〔经历(\d+)〕/gu)) {
    const value = Number(match[1] ?? match[2]);
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}

function citedJotSeqs(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(/\[J(\d+)\]|〔随手记(\d+)〕/gu)) {
    const value = Number(match[1] ?? match[2]);
    if (Number.isFinite(value)) out.push(value);
  }
  return out;
}

function citedRecordIds(text: string): string[] {
  const out = new Set<string>();
  for (const bracket of text.matchAll(/[\u005B〔]([^\u005D〕]*)[\u005D〕]/gu))
    for (const id of bracket[1]!.matchAll(RECORD_ID)) out.add(id[0]);
  return [...out];
}

function ownRecordRefs(input: {
  readonly episodes?: readonly Episode[];
  readonly jots?: readonly Jot[];
}): Set<string> {
  const refs = new Set<string>();
  for (const episode of input.episodes ?? []) {
    refs.add(`E${episode.seq}`);
    for (const source of episode.sources) refs.add(source);
    for (const id of citedRecordIds(`${episode.text}\n${episode.acts.join('\n')}`)) refs.add(id);
  }
  for (const jot of input.jots ?? []) {
    refs.add(`J${jot.seq}`);
    for (const id of citedRecordIds(jot.text)) refs.add(id);
  }
  return refs;
}

function citationProblems(reply: string, input: ConsolidationCitationScope): string[] {
  const problems = new Set<string>();
  const cutoff = input.now ?? input.at;
  const own = ownRecordRefs(input);
  const existingRefs = new Set<string>([
    ...own,
    ...(input.episodes === undefined ? [] : input.episodes.map((episode) => `E${episode.seq}`)),
    ...(input.jots === undefined ? [] : input.jots.map((jot) => `J${jot.seq}`)),
  ]);
  const episodeBySeq = new Map((input.episodes ?? []).map((episode) => [episode.seq, episode]));
  const jotBySeq = new Map((input.jots ?? []).map((jot) => [jot.seq, jot]));
  for (const seq of citedEpisodeSeqs(reply)) {
    if (seq < 1 || seq > input.lastSeq) {
      problems.add(`E${seq} 越过了整理读到的材料`);
      continue;
    }
    if (input.episodes !== undefined) {
      const episode = episodeBySeq.get(seq);
      if (episode === undefined) {
        problems.add(`E${seq} 不是本人的经历`);
        continue;
      }
      const learnedAt = recordLearnedAt(episode);
      if (cutoff !== undefined && learnedAt !== undefined && learnedAt > cutoff)
        problems.add(`E${seq} 获知于 ${learnedAt}，晚于整理时刻 ${cutoff}`);
      continue;
    }
    if (!input.material.includes(`E${seq}`) && !existingRefs.has(`E${seq}`))
      problems.add(`E${seq} 不在本次材料里`);
  }
  for (const seq of citedJotSeqs(reply)) {
    if (seq < 1 || seq > input.lastJotSeq) {
      problems.add(`J${seq} 越过了整理读到的材料`);
      continue;
    }
    if (input.jots !== undefined) {
      const jot = jotBySeq.get(seq);
      if (jot === undefined) {
        problems.add(`J${seq} 不是本人的随手记`);
        continue;
      }
      const learnedAt = recordLearnedAt(jot);
      if (cutoff !== undefined && learnedAt !== undefined && learnedAt > cutoff)
        problems.add(`J${seq} 获知于 ${learnedAt}，晚于整理时刻 ${cutoff}`);
      continue;
    }
    if (!input.material.includes(`J${seq}`) && !existingRefs.has(`J${seq}`))
      problems.add(`J${seq} 不在本次材料里`);
  }
  const recorded = ownRecordRefs({
    ...(input.episodes === undefined ? {} : { episodes: input.episodes }),
    ...(input.jots === undefined ? {} : { jots: input.jots }),
  });
  for (const id of citedRecordIds(reply)) {
    if (!input.material.includes(id) && !recorded.has(id) && !(input.ownRefs ?? []).includes(id))
      problems.add(`${id} 不是本人的记录`);
  }
  return [...problems].sort();
}

export function consolidationUnknownRefs(
  reply: string,
  input: { readonly lastSeq: number; readonly lastJotSeq: number; readonly material: string },
): string[] {
  const unknown = new Set<string>();
  for (const match of reply.matchAll(/\[E(\d+)\]|〔经历(\d+)〕/gu)) {
    const seq = Number(match[1] ?? match[2]);
    if (seq < 1 || seq > input.lastSeq) unknown.add(`E${seq}`);
  }
  for (const match of reply.matchAll(/\[J(\d+)\]|〔随手记(\d+)〕/gu)) {
    const seq = Number(match[1] ?? match[2]);
    if (seq < 1 || seq > input.lastJotSeq) unknown.add(`J${seq}`);
  }
  for (const bracket of reply.matchAll(/[\u005B〔]([^\u005D〕]*)[\u005D〕]/gu))
    for (const id of bracket[1]!.matchAll(RECORD_ID))
      if (!input.material.includes(id[0])) unknown.add(id[0]);
  return [...unknown].sort();
}

export const CONSOLIDATION_BATCH_EPISODES = 40;
export const CONSOLIDATION_BATCH_JOTS = 60;

export type ConsolidationBatch = {
  readonly episodes: readonly Episode[];
  readonly jots: readonly Jot[];
  /** Watermark through which this batch actually processed (never past skipped material). */
  readonly through: number;
  readonly throughJot: number;
  /** Earlier unprocessed records that remain for the next batches. */
  readonly remainingEpisodes: number;
  readonly remainingJots: number;
};

/**
 * Pick the earliest contiguous unprocessed batch and report the watermark it actually reaches.
 * Earlier material is never skipped in favor of a later slice, and an invisible earlier record
 * stops the batch instead of letting later material jump over it.
 */
export function selectConsolidationBatch(memory: WorkingMemory, now: number): ConsolidationBatch {
  const previousThrough =
    memory.consolidation?.accepted === true ? memory.consolidation.through : 0;
  const previousThroughJot =
    memory.consolidation?.accepted === true ? memory.consolidation.throughJot : 0;
  const pendingEpisodes = memory.episodes
    .filter((episode) => episode.seq > previousThrough)
    .sort((a, b) => a.seq - b.seq);
  const pendingJots = memory.jots
    .filter((jot) => jot.seq > previousThroughJot)
    .sort((a, b) => a.seq - b.seq);
  const episodes: Episode[] = [];
  for (const episode of pendingEpisodes) {
    if (episodes.length >= CONSOLIDATION_BATCH_EPISODES) break;
    if (!recordVisibleAt(episode, now)) break;
    episodes.push(episode);
  }
  const jots: Jot[] = [];
  for (const jot of pendingJots) {
    if (jots.length >= CONSOLIDATION_BATCH_JOTS) break;
    if (!recordVisibleAt(jot, now)) break;
    jots.push(jot);
  }
  const through = episodes.at(-1)?.seq ?? previousThrough;
  const throughJot = jots.at(-1)?.seq ?? previousThroughJot;
  return {
    episodes,
    jots,
    through,
    throughJot,
    remainingEpisodes: pendingEpisodes.filter((episode) => episode.seq > through).length,
    remainingJots: pendingJots.filter((jot) => jot.seq > throughJot).length,
  };
}

/** Short alias used by callers/tests. */
export const consolidationBatch = selectConsolidationBatch;

const GROUNDING_STOPWORDS = new Set([
  '自己',
  '可以',
  '目前',
  '已经',
  '现在',
  '明天',
  '今天',
  '昨天',
  '以后',
  '后续',
  '继续',
  '需要',
  '来源',
  '亲眼',
  '亲口',
  '转述',
  '猜测',
  '听说',
  '据说',
  '传闻',
  '可能',
  '大概',
  '暂时',
  '应该',
  '镇上',
  '这里',
  '那边',
  '时候',
  '东西',
  '事情',
  '问题',
  '地方',
  '线索',
]);

function hasTopicalGrounding(newText: string, recordText: string): boolean {
  const hay = recordText.toLowerCase();
  for (const match of newText.matchAll(/[a-z][a-z0-9:_-]{3,}/giu)) {
    const token = match[0].toLowerCase();
    if (token.startsWith('day')) continue;
    if (hay.includes(token)) return true;
  }
  const hanRuns = [...newText.matchAll(/[\p{Script=Han}]{2,}/gu)].map((match) => match[0]);
  for (const run of hanRuns) {
    for (let i = 0; i <= run.length - 2; i++) {
      const gram = run.slice(i, i + 2);
      if (GROUNDING_STOPWORDS.has(gram)) continue;
      if (recordText.includes(gram)) return true;
    }
  }
  return false;
}

function citedRecordsOf(
  text: string,
  input: {
    readonly episodes?: readonly Episode[];
    readonly jots?: readonly Jot[];
    readonly lastSeq: number;
    readonly lastJotSeq: number;
  },
): {
  readonly episodes: Episode[];
  readonly jots: Jot[];
  readonly hasValidCitation: boolean;
} {
  const episodeBySeq = new Map((input.episodes ?? []).map((episode) => [episode.seq, episode]));
  const jotBySeq = new Map((input.jots ?? []).map((jot) => [jot.seq, jot]));
  const episodes: Episode[] = [];
  const jots: Jot[] = [];
  const seenEpisodes = new Set<number>();
  const seenJots = new Set<number>();
  for (const seq of citedEpisodeSeqs(text)) {
    if (seq < 1 || seq > input.lastSeq || seenEpisodes.has(seq)) continue;
    seenEpisodes.add(seq);
    const episode = episodeBySeq.get(seq);
    if (episode !== undefined) episodes.push(episode);
  }
  for (const seq of citedJotSeqs(text)) {
    if (seq < 1 || seq > input.lastJotSeq || seenJots.has(seq)) continue;
    seenJots.add(seq);
    const jot = jotBySeq.get(seq);
    if (jot !== undefined) jots.push(jot);
  }
  return { episodes, jots, hasValidCitation: episodes.length > 0 || jots.length > 0 };
}

/**
 * True when `newText` cites at least one real, committed own record (`[E#]`/`[J#]`) with
 * first-hand provenance (`witnessed`/`told`), cites no uncertain record (`hearsay`/`guess`),
 * and is grounded in that record (for a person card, the record must actually involve that
 * person; otherwise it must share a topical cue or carry an explicit correction/direct marker).
 */
function hasCitedFirstHandEvidence(
  newText: string,
  input: {
    readonly episodes?: readonly Episode[];
    readonly jots?: readonly Jot[];
    readonly lastSeq: number;
    readonly lastJotSeq: number;
    readonly personId?: string;
    readonly personName?: string;
  },
): boolean {
  if (input.episodes === undefined && input.jots === undefined) return false;
  const cited = citedRecordsOf(newText, input);
  if (!cited.hasValidCitation) return false;
  const all = [
    ...cited.episodes.map((episode) => ({
      provenance: episode.provenance ?? detectProvenance(episode.text),
      text: `${episode.text}\n${episode.acts.join('\n')}`,
      involvesPerson:
        (input.personId !== undefined && episode.people.includes(input.personId)) ||
        (input.personId !== undefined && episode.names?.[input.personId] !== undefined) ||
        (input.personName !== undefined &&
          input.personName !== '' &&
          episode.text.includes(input.personName)),
    })),
    ...cited.jots.map((jot) => ({
      provenance: jot.provenance ?? detectProvenance(jot.text),
      text: jot.text,
      involvesPerson:
        (input.personId !== undefined && (jot.people ?? []).includes(input.personId)) ||
        (input.personId !== undefined && jot.about?.id === input.personId) ||
        (input.personName !== undefined &&
          input.personName !== '' &&
          (jot.about?.name === input.personName || jot.text.includes(input.personName))),
    })),
  ];
  if (all.some((record) => isUncertain(record.provenance))) return false;
  const firstHand = all.filter(
    (record) => record.provenance === 'witnessed' || record.provenance === 'told',
  );
  if (firstHand.length === 0) return false;
  const isPersonCard = input.personId !== undefined || input.personName !== undefined;
  if (isPersonCard) {
    const nextProv = detectProvenance(newText);
    const hasExplicitDirect =
      isExplicitCorrection(newText) || nextProv === 'witnessed' || nextProv === 'told';
    return hasExplicitDirect && firstHand.some((record) => record.involvesPerson);
  }
  const nextProv = detectProvenance(newText);
  if (isExplicitCorrection(newText) || nextProv === 'witnessed' || nextProv === 'told') return true;
  return firstHand.some((record) => hasTopicalGrounding(newText, record.text));
}

/**
 * Parse one consolidation reply and apply its diff to the previous blocks. The four headings must
 * all be present; old entries not mentioned stay; a listed 淡忘 needs a citation for a worry;
 * deletions over half of all old entries are refused; over-limit blocks are returned as
 * `over-limit` (never truncated) so the driver can ask once more to merge, then keep the old blocks.
 */
export function applyConsolidationReply(
  reply: string,
  input: {
    readonly previous?: ConsolidationBlocks;
    readonly previousStamps?: ConsolidationEntryStamps;
    readonly roster: ReadonlyMap<string, string>;
    readonly lastSeq: number;
    readonly lastJotSeq: number;
    readonly material: string;
    /** Full own log when available; enforces own-record and learnedAt citation checks. */
    readonly episodes?: readonly Episode[];
    readonly jots?: readonly Jot[];
    /** The consolidation run's simulated time, for correction time-gap notes and learnedAt. */
    readonly at?: number;
    readonly dayLengthMs?: number;
    /** Explicit read instant when different from `at`. */
    readonly now?: number;
    /** Own record ids seen in receipts/sources, beyond the rendered material. */
    readonly ownRefs?: readonly string[];
  },
): ConsolidationParseResult {
  const parsed = parseSections(reply);
  if (!parsed.ok) {
    if (parsed.bad !== undefined) return { ok: false, reason: 'format', message: parsed.bad };
    return {
      ok: false,
      reason: 'missing',
      message: `缺块：${parsed.missing.join('、')}`,
      missing: parsed.missing,
    };
  }
  const previous = input.previous ?? { self: '', people: [], doors: [], worries: [] };
  const previousStamps = normalizeConsolidationEntryStamps(previous, input.previousStamps);
  // Citations are checked by the program: own records only, never beyond learnedAt, and only
  // against records the batch actually reached.
  const problems = citationProblems(reply, {
    lastSeq: input.lastSeq,
    lastJotSeq: input.lastJotSeq,
    material: input.material,
    ...(input.episodes === undefined ? {} : { episodes: input.episodes }),
    ...(input.jots === undefined ? {} : { jots: input.jots }),
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.at === undefined ? {} : { at: input.at }),
    ...(input.ownRefs === undefined ? {} : { ownRefs: input.ownRefs }),
    previousBlocks: previous,
  });
  if (problems.length > 0)
    return {
      ok: false,
      reason: 'citation',
      message: `引用核对没有通过：${problems.slice(0, 4).join('；')}`,
      unknownRefs: consolidationUnknownRefs(reply, input),
    };
  // Short-id edits must address an existing, still-current entry in the right block.
  const checkTargets = (
    lines: readonly ParsedLine[],
    kind: ConsolidationBlockKind,
    stamps: readonly ConsolidationEntryStamp[],
  ): string | undefined => {
    for (const line of lines) {
      if (line.targetId === undefined) continue;
      if (line.targetKind !== undefined && line.targetKind !== kind)
        return `短编号 ${line.targetId} 不属于这一块`;
      const found = stamps.find((stamp) => stamp.id === line.targetId);
      if (found === undefined) return `短编号 ${line.targetId} 已经不存在或不是当前版本`;
    }
    return undefined;
  };
  const selfTargetError = checkTargets(parsed.self, 'self', previousStamps.self);
  if (selfTargetError !== undefined)
    return { ok: false, reason: 'citation', message: `引用核对没有通过：${selfTargetError}` };
  for (const section of parsed.people) {
    const linesError = checkTargets(section.lines, 'people', previousStamps.people);
    if (linesError !== undefined)
      return { ok: false, reason: 'citation', message: `引用核对没有通过：${linesError}` };
  }
  const doorTargetError = checkTargets(parsed.doors, 'doors', previousStamps.doors);
  if (doorTargetError !== undefined)
    return { ok: false, reason: 'citation', message: `引用核对没有通过：${doorTargetError}` };
  const worryTargetError = checkTargets(parsed.worries, 'worries', previousStamps.worries);
  if (worryTargetError !== undefined)
    return { ok: false, reason: 'citation', message: `引用核对没有通过：${worryTargetError}` };
  const upgradeError = (
    oldText: string,
    newText: string,
    oldProvenance?: ConsolidationPersonCard['provenance'],
    context?: {
      readonly kind?: ConsolidationBlockKind;
      readonly personId?: string;
      readonly personName?: string;
    },
  ) => {
    if (newText.trim() === '' || oldText.trim() === '' || newText.trim() === oldText.trim())
      return false;
    if (!wouldUpgradeProvenance(oldText, newText, oldProvenance)) return false;
    return !hasCitedFirstHandEvidence(newText, {
      lastSeq: input.lastSeq,
      lastJotSeq: input.lastJotSeq,
      ...(input.episodes === undefined ? {} : { episodes: input.episodes }),
      ...(input.jots === undefined ? {} : { jots: input.jots }),
      ...(context?.personId === undefined ? {} : { personId: context.personId }),
      ...(context?.personName === undefined ? {} : { personName: context.personName }),
    });
  };
  const scopeWideningError = (oldText: string, newText: string, kind?: ConsolidationBlockKind) => {
    if (newText.trim() === '' || oldText.trim() === '' || newText.trim() === oldText.trim())
      return false;
    const hasValidCitation = citedRecordsOf(newText, {
      lastSeq: input.lastSeq,
      lastJotSeq: input.lastJotSeq,
      ...(input.episodes === undefined ? {} : { episodes: input.episodes }),
      ...(input.jots === undefined ? {} : { jots: input.jots }),
    }).hasValidCitation;
    const allowResolvedPlan = (kind === 'worries' || kind === 'self') && hasValidCitation;
    return wouldWidenScope(oldText, newText, { allowResolvedPlan });
  };
  const keepsTurningPoint = (oldText: string, newText: string): boolean => {
    if (!isTurningPointLine(oldText)) return true;
    if (isTurningPointLine(newText)) return true;
    if (!/(?:〔转折〕|转折[：:])/u.test(newText)) return false;
    const anchors = [...oldText.matchAll(/\[(?:E|J|L)\d+\]/gu)].map((match) => match[0]);
    return anchors.length === 0 || anchors.some((anchor) => newText.includes(anchor));
  };
  // New or rewritten claims must not bring back fixed favorability scores or turn favors into debt.
  const allActions: Array<{
    readonly line: ParsedLine;
    readonly kind: ConsolidationBlockKind;
    readonly personId?: string;
    readonly personName?: string;
  }> = [
    ...parsed.self.map((line) => ({ line, kind: 'self' as const })),
    ...parsed.people.flatMap((section) => {
      const resolved = parsePersonHeader(section.header, input.roster, previous.people);
      return section.lines.map((line) => ({
        line,
        kind: 'people' as const,
        ...(resolved.id === undefined ? {} : { personId: resolved.id }),
        personName: resolved.name,
      }));
    }),
    ...parsed.doors.map((line) => ({ line, kind: 'doors' as const })),
    ...parsed.worries.map((line) => ({ line, kind: 'worries' as const })),
  ];
  for (const entry of allActions) {
    const { line, kind } = entry;
    if (line.action !== 'add' && line.action !== 'rewrite') continue;
    const forbidden = line.text === undefined ? undefined : forbiddenTextReason(line.text);
    if (forbidden !== undefined) return { ok: false, reason: 'forbidden', message: forbidden };
    if (
      line.action === 'rewrite' &&
      line.oldText !== undefined &&
      line.text !== undefined &&
      upgradeError(line.oldText, line.text, undefined, {
        kind,
        ...(entry.personId === undefined ? {} : { personId: entry.personId }),
        ...(entry.personName === undefined ? {} : { personName: entry.personName }),
      })
    )
      return {
        ok: false,
        reason: 'source-upgrade',
        message: `不能把转述或猜测改写成确定事实：${line.oldText.slice(0, 40)} => ${line.text.slice(0, 40)}`,
      };
    if (
      line.action === 'rewrite' &&
      line.oldText !== undefined &&
      line.text !== undefined &&
      scopeWideningError(line.oldText, line.text, kind)
    )
      return {
        ok: false,
        reason: 'scope-widening',
        message: `不能剥离条件或范围限定：${line.oldText.slice(0, 40)} => ${line.text.slice(0, 40)}`,
      };
  }

  // 我: an unmentioned old self stays; 新增 appends to it; 改写 replaces it; 淡忘 is not allowed
  // to silently drop who I am (keep it unless a rewrite gives a new self).
  const previousSelfStamp = previousStamps.self[0];
  const selfPieces: string[] = [];
  let rewroteSelf = false;
  for (const line of parsed.self) {
    if (line.targetId !== undefined && previousSelfStamp?.id !== line.targetId)
      return {
        ok: false,
        reason: 'citation',
        message: `引用核对没有通过：短编号 ${line.targetId} 不是当前的我`,
      };
    if (line.action === 'forget') continue;
    if (line.action === 'keep') {
      if (previous.self === '' && line.text !== undefined && line.text !== '')
        selfPieces.push(line.text);
    } else if (line.action === 'rewrite') {
      rewroteSelf = true;
      if (line.text !== undefined && line.text !== '') selfPieces.push(line.text);
    } else if (line.text !== undefined && line.text !== '') selfPieces.push(line.text);
  }
  if (previous.self !== '' && !rewroteSelf) selfPieces.unshift(previous.self);
  const rawSelfBase = selfPieces.join('\n').trim();
  if (rawSelfBase === '') return { ok: false, reason: 'format', message: '我块是空的' };
  const selfCorrection =
    previous.self !== '' && parsed.self.some((line) => line.action === 'rewrite')
      ? preserveCorrection(previous.self, rawSelfBase, {
          ...(input.at === undefined ? {} : { at: input.at }),
          ...(input.dayLengthMs === undefined ? {} : { dayLengthMs: input.dayLengthMs }),
        })
      : { text: rawSelfBase, corrected: false };
  const selfBase = selfCorrection.text;
  if (
    previous.self !== '' &&
    parsed.self.some((line) => line.action === 'rewrite') &&
    scopeWideningError(previous.self, selfBase, 'self')
  )
    return {
      ok: false,
      reason: 'scope-widening',
      message: '不能剥离条件或范围限定（我块）',
    };
  if (
    previous.self !== '' &&
    parsed.self.some((line) => line.action === 'rewrite') &&
    upgradeError(previous.self, selfBase, undefined, { kind: 'self' })
  )
    return {
      ok: false,
      reason: 'source-upgrade',
      message: '不能把转述或猜测改写成确定事实（我块）',
    };
  // First-person turning points with an explicit anchor are protected: an ordinary rewrite
  // of the self block must not erase them.
  const protectedTurning = previous.self
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && isTurningPointLine(line))
    .filter((line) => !selfBase.includes(line));
  const self = [...protectedTurning, selfBase]
    .filter((line) => line !== '')
    .join('\n')
    .trim();
  const selfStamp: ConsolidationEntryStamp =
    previousSelfStamp === undefined
      ? { id: nextConsolidationEntryId('self', []), version: 1 }
      : {
          id: previousSelfStamp.id,
          version: previousSelfStamp.version + (self === previous.self ? 0 : 1),
        };

  // 人: old cards mentioned by header are replaced/extended; unmentioned old cards stay.
  const seenPeople = new Set<number>();
  const people: ConsolidationPersonCard[] = [];
  const peopleStamps: ConsolidationEntryStamp[] = [];
  const deletedPeople = new Set<number>();
  let uncitedDeletedPeople = 0;
  const CORRECTION_CARD = CORRECTION_WORDS;
  const takeGuess = (piece: string): { readonly view?: string; readonly guess?: string } => {
    const trimmed = piece.trim();
    const direct = /^(?:猜测|猜)[：:]\s*(.+)$/u.exec(trimmed);
    if (direct !== null) return { guess: direct[1]!.trim() };
    const inline = /^(.*?)(?:｜|\||；|;)\s*(?:猜测|猜)[：:]\s*(.+)$/u.exec(trimmed);
    if (inline !== null)
      return {
        ...(inline[1]!.trim() === '' ? {} : { view: inline[1]!.trim() }),
        guess: inline[2]!.trim(),
      };
    return { view: trimmed };
  };
  const nextPeopleStamp = (): ConsolidationEntryStamp => ({
    id: nextConsolidationEntryId('people', [...previousStamps.people, ...peopleStamps]),
    version: 1,
  });
  for (const section of parsed.people) {
    const header = parsePersonHeader(section.header, input.roster, previous.people);
    const targetId = section.lines.find((line) => line.targetId !== undefined)?.targetId;
    const byTarget =
      targetId === undefined
        ? -1
        : previousStamps.people.findIndex((stamp) => stamp.id === targetId);
    const matched =
      byTarget >= 0 ? byTarget : findPreviousPerson(previous.people, header, section.header);
    if (matched >= 0) seenPeople.add(matched);
    const oldCard = matched >= 0 ? previous.people[matched] : undefined;
    const oldStamp = matched >= 0 ? previousStamps.people[matched] : undefined;
    const pieces: string[] = [];
    let deletedCard = false;
    const actions = section.lines;
    if (actions.length === 0) continue;
    let correctedCard = false;
    let correctedText: string | undefined;
    for (const line of actions) {
      if (line.action === 'keep') {
        if (oldCard !== undefined) pieces.push(oldCard.text);
        else if (line.text !== undefined && line.text !== '') pieces.push(line.text);
      } else if (line.action === 'rewrite') {
        if (line.text !== undefined && line.text !== '') {
          if (oldCard !== undefined) {
            const preserved = preserveCorrection(oldCard.text, line.text, {
              ...(input.at === undefined ? {} : { at: input.at }),
              ...(input.dayLengthMs === undefined ? {} : { dayLengthMs: input.dayLengthMs }),
            });
            if (preserved.corrected) {
              correctedCard = true;
              correctedText = line.text;
            }
            pieces.push(preserved.text);
          } else {
            pieces.push(line.text);
          }
        }
      } else if (line.action === 'add') {
        if (line.text !== undefined && line.text !== '') pieces.push(line.text);
      } else if (line.action === 'forget') {
        if (oldCard !== undefined) deletedCard = true;
      }
    }
    if (deletedCard && pieces.length === 0) {
      const cardPromise = oldCard !== undefined && PROMISE_CARD.test(oldCard.text);
      const cardTurning = oldCard !== undefined && isTurningPointLine(oldCard.text);
      const cited = actions.some((line) => line.action === 'forget' && CITATION.test(line.raw));
      if ((cardPromise && !cited) || cardTurning) {
        // A promise or turning point in a person card cannot be deleted without protection.
        if (oldCard !== undefined) {
          people.push(oldCard);
          peopleStamps.push(oldStamp ?? nextPeopleStamp());
        }
        continue;
      }
      if (matched >= 0) {
        if (!cited) uncitedDeletedPeople++;
        deletedPeople.add(matched);
      }
      continue;
    }
    if (oldCard !== undefined && !actions.some((line) => line.action === 'rewrite'))
      if (!actions.some((line) => line.action === 'keep'))
        // Only 新增 (or 淡忘 + 新增): keep the old card's text and append what is new.
        pieces.unshift(oldCard.text);
    let guess = oldCard?.guess;
    const correction =
      correctedCard ||
      actions.some(
        (line) =>
          (line.action === 'rewrite' || line.action === 'add') &&
          line.text !== undefined &&
          CORRECTION_CARD.test(line.text),
      );
    if (correction) guess = undefined;
    const viewPieces: string[] = [];
    for (const piece of pieces) {
      // An old kept view is not re-parsed for a guess marker; only new model lines are parsed.
      if (
        oldCard !== undefined &&
        piece === oldCard.text &&
        !actions.some((line) => line.action === 'rewrite' || line.action === 'add')
      ) {
        viewPieces.push(piece);
        continue;
      }
      const parsedPiece = takeGuess(piece);
      if (parsedPiece.view !== undefined && parsedPiece.view !== '')
        viewPieces.push(parsedPiece.view);
      if (parsedPiece.guess !== undefined && parsedPiece.guess !== '') guess = parsedPiece.guess;
    }
    let text = [
      ...new Set(viewPieces.map((piece) => piece.trim()).filter((piece) => piece !== '')),
    ].join('；');
    if (oldCard !== undefined && text !== '' && !keepsTurningPoint(oldCard.text, text))
      text = `${oldCard.text}；${text}`;
    if (text === '' && guess === undefined) continue;
    const oldGuessOnly = oldCard?.provenance === 'guess' && oldCard.guess !== undefined;
    const upgradeCandidate =
      oldGuessOnly && correctedCard && correctedText !== undefined ? correctedText : text;
    const resolved = parsePersonHeader(section.header, input.roster, previous.people);
    if (oldCard !== undefined && scopeWideningError(oldCard.text, upgradeCandidate, 'people'))
      return {
        ok: false,
        reason: 'scope-widening',
        message: `不能剥离条件或范围限定：${oldCard.name}`,
      };
    if (
      oldCard !== undefined &&
      upgradeError(
        oldCard.text,
        upgradeCandidate,
        oldCard.provenance ?? (oldCard.guess === undefined ? undefined : 'guess'),
        {
          kind: 'people',
          ...(resolved.id === undefined ? {} : { personId: resolved.id }),
          personName: resolved.name,
        },
      )
    )
      return {
        ok: false,
        reason: 'source-upgrade',
        message: `不能把转述或猜测的看人改成确定事实：${oldCard.name}`,
      };
    // An explicit correction's provenance comes from the corrective sentence, not from the old
    // guess quoted inside "原以为…".
    const detected = detectProvenance(
      oldGuessOnly && correction && correctedText !== undefined ? correctedText : text,
    );
    let provenance: ConsolidationPersonCard['provenance'];
    if (oldCard?.provenance !== undefined && !(oldGuessOnly && correction && guess === undefined))
      provenance = oldCard.provenance;
    else if (text === '' && guess !== undefined) provenance = 'guess';
    else provenance = isUncertain(detected) ? detected : undefined;
    const cardStamp: ConsolidationEntryStamp =
      oldStamp === undefined
        ? nextPeopleStamp()
        : {
            id: oldStamp.id,
            version:
              oldCard !== undefined &&
              oldCard.text === text &&
              oldCard.guess === guess &&
              oldCard.provenance === provenance &&
              oldCard.name === resolved.name
                ? oldStamp.version
                : oldStamp.version + 1,
          };
    peopleStamps.push(cardStamp);
    people.push({
      ...(resolved.id === undefined ? {} : { id: resolved.id }),
      name: resolved.name,
      text,
      ...(provenance === undefined ? {} : { provenance }),
      ...(guess === undefined || guess === '' ? {} : { guess }),
      ...(oldCard?.places === undefined ? {} : { places: oldCard.places }),
      ...(oldCard?.nature === undefined ? {} : { nature: oldCard.nature }),
      ...(oldCard?.relatedSeqs === undefined ? {} : { relatedSeqs: oldCard.relatedSeqs }),
      ...(oldCard?.occurredAt === undefined ? {} : { occurredAt: oldCard.occurredAt }),
      ...(oldCard?.learnedAt === undefined ? {} : { learnedAt: oldCard.learnedAt }),
      ...(oldCard?.validUntil === undefined ? {} : { validUntil: oldCard.validUntil }),
      ...(oldCard?.supersededBy === undefined ? {} : { supersededBy: oldCard.supersededBy }),
      ...(correctedCard && input.at !== undefined
        ? { revisedAt: input.at }
        : oldCard?.revisedAt === undefined
          ? {}
          : { revisedAt: oldCard.revisedAt }),
    });
  }
  for (const [index, card] of previous.people.entries()) {
    if (seenPeople.has(index) || deletedPeople.has(index)) continue;
    people.push(card);
    peopleStamps.push(previousStamps.people[index] ?? nextPeopleStamp());
  }

  const listTime = {
    ...(input.at === undefined ? {} : { at: input.at }),
    ...(input.dayLengthMs === undefined ? {} : { dayLengthMs: input.dayLengthMs }),
  };
  const doors = applyList(previous.doors, parsed.doors, {
    protectTurningPoints: true,
    kind: 'doors',
    previousStamps: previousStamps.doors,
    upgradeCheck: (oldText, newText) =>
      upgradeError(oldText, newText, undefined, { kind: 'doors' }),
    scopeCheck: (oldText, newText) => scopeWideningError(oldText, newText, 'doors'),
    ...listTime,
  });
  const worries = applyList(previous.worries, parsed.worries, {
    protectForget: true,
    protectTurningPoints: true,
    kind: 'worries',
    previousStamps: previousStamps.worries,
    upgradeCheck: (oldText, newText) =>
      upgradeError(oldText, newText, undefined, { kind: 'worries' }),
    scopeCheck: (oldText, newText) => scopeWideningError(oldText, newText, 'worries'),
    ...listTime,
  });
  const widened = doors.widened ?? worries.widened;
  if (widened !== undefined)
    return {
      ok: false,
      reason: 'scope-widening',
      message: `不能剥离条件或范围限定：${widened.slice(0, 40)}`,
    };
  const upgraded = doors.upgraded ?? worries.upgraded;
  if (upgraded !== undefined)
    return {
      ok: false,
      reason: 'source-upgrade',
      message: `不能把转述或猜测改写成确定事实：${upgraded.slice(0, 40)}`,
    };
  const oldTotal = previous.people.length + previous.doors.length + previous.worries.length;
  const deletedTotal = deletedPeople.size + doors.deleted + worries.deleted;
  const newTotal = people.length + doors.result.length + worries.result.length;
  const allForgetsCited =
    uncitedDeletedPeople + doors.uncitedDeleted + worries.uncitedDeleted === 0;
  // On a tiny Day-1 baseline (<= 3 entries), cleaning up 1-2 cited fulfilled reminders must not
  // trip the catastrophic-amnesia guard when total entries stay the same or grow.
  const smallBaselineCleanup = oldTotal <= 3 && newTotal >= oldTotal && allForgetsCited;
  if (oldTotal > 0 && deletedTotal / oldTotal > 0.5 && !smallBaselineCleanup) {
    return {
      ok: false,
      reason: 'loss-limit',
      message: `一次删掉 ${deletedTotal}/${oldTotal} 条，超过一半，不收`,
    };
  }

  const blocks: ConsolidationBlocks = {
    self,
    people,
    doors: doors.result,
    worries: worries.result,
  };
  const over = checkLimits(blocks);
  if (over.length > 0) {
    return {
      ok: false,
      reason: 'over-limit',
      message: `超出上限：${over.join('；')}`,
      over,
    };
  }
  return {
    ok: true,
    blocks,
    entryStamps: {
      self: [selfStamp],
      people: peopleStamps,
      doors: doors.stamps,
      worries: worries.stamps,
    },
    unknownRefs: consolidationUnknownRefs(reply, input),
    wrongNames: nameIdMismatches(reply, input.roster),
  };
}

/** The correction message sent once when a consolidation answer was over its block limits. */
export function overLimitRetryText(over: readonly string[]): string {
  return `上一次的输出超出上限，没有收，也没有截断：${over.join('；')}。请把同一件事合并得更短（保留最重要的出处和线索），重新只输出四块，仍按原来的格式，每块上限不变。`;
}

/** The correction message sent once when a consolidation reply upgraded hearsay to fact. */
export function sourceUpgradeRetryText(message: string): string {
  return `上一次的整理没有收：${message}。请保留原来的来源分级（转述保留“听说/据说/转述”，猜测保留“我猜/可能/大概”或〔来源：第三人转述〕/〔来源：自己猜测〕），不要把传闻或猜测改写成确定事实，重新只输出四块，格式不变。`;
}

/** The correction message sent once when a consolidation reply stripped a condition/scope qualifier. */
export function scopeWideningRetryText(message: string): string {
  return `上一次的整理没有收：${message}。请保留原条里的条件、时限、领域或前提限定（例如仅今天、只这一次、暂时、代管、前提是、只在…上可靠、去年、从前、截止到…），不要改写成无条件的永久授权或全领域断言，重新只输出四块，格式不变。`;
}

/** The correction message sent once when a consolidation reply scored a person or booked a favor as debt. */
export function forbiddenRetryText(message: string): string {
  return `上一次的整理没有收：${message}。不要写好感度/好感值/亲密度数字；贷款、房租走合同账本，帮助、随礼和人情的回报由我自己决定，不要自动折成欠款或债权；请按原格式重新只输出四块。`;
}

/** The correction message sent once when a reply cites an unknown/future/deleted target. */
export function citationRetryText(message: string): string {
  return `上一次的整理没有收：${message}。只能引用自己已经获知的经历/随手记或本人看到过的记录，短编号只能指向当前有效的旧条目；请按原格式重新只输出四块。`;
}

/** The correction message sent once when a consolidation reply called a tool instead of writing text. */
export function toolCallRetryText(): string {
  return '上一次的整理调用了工具，没有收。这一步只用文字按原来的四块格式回答，不要调用任何工具；请重新只输出整理结果。';
}

/** The consolidation request after the shared system prefix and tools. */
export function consolidationRequest(input: {
  readonly memory: WorkingMemory;
  readonly now: number;
  readonly roster: ReadonlyMap<string, string>;
  readonly nameOf?: (id: string) => string;
  readonly townChanges?: readonly string[];
}): string {
  const nameOf =
    input.nameOf ??
    ((id: string) => {
      const name = input.roster.get(id);
      return name === undefined || name === id ? id : `${name}（${id}）`;
    });
  const previous =
    input.memory.consolidation?.accepted === true
      ? input.memory.consolidation.blocks
      : { self: '', people: [], doors: [], worries: [] };
  const previousStamps = normalizeConsolidationEntryStamps(
    previous,
    input.memory.consolidation?.accepted === true
      ? input.memory.consolidation.entryStamps
      : undefined,
  );
  const batch = selectConsolidationBatch(input.memory, input.now);
  const pending = batch.episodes;
  const jots = batch.jots;

  // People today's material involves: their old cards go into the request (at most twelve).
  const involved: string[] = [];
  const addPerson = (id: string) => {
    if (involved.includes(id) || involved.length >= 12) return;
    if (id !== '') involved.push(id);
  };
  for (const episode of pending) for (const id of episode.people) addPerson(id);
  for (const jot of jots) {
    for (const id of jot.people ?? []) addPerson(id);
    if (jot.about?.kind === 'person' && jot.about.id !== undefined) addPerson(jot.about.id);
  }
  const involvedCards = previous.people.filter(
    (card) =>
      (card.id !== undefined && involved.includes(card.id)) ||
      (card.name !== '' && involved.some((id) => input.roster.get(id) === card.name)),
  );
  const shownPeopleCards = involvedCards.slice(0, 12);

  const personStampOf = (card: ConsolidationPersonCard): ConsolidationEntryStamp | undefined => {
    const index = previous.people.indexOf(card);
    return index < 0 ? undefined : previousStamps.people[index];
  };
  const oldPeopleLines =
    shownPeopleCards.length === 0
      ? ['（今天牵涉到的人里，没有旧人卡）']
      : shownPeopleCards.flatMap((card) => {
          const stamp = personStampOf(card);
          return [
            `### ${card.name}${card.id === undefined ? '' : `（${card.id}）`}${stamp === undefined ? '' : `〔${stamp.id} v${stamp.version}〕`}`,
            `${card.text}${card.provenance === undefined ? '' : provenanceTag(card.provenance)}${card.guess === undefined || card.guess === '' ? '' : `｜猜测：${card.guess}${provenanceTag('guess')}`}`,
          ];
        });
  const oldBlocks = [
    HEADINGS.self,
    previous.self === ''
      ? '（还没有）'
      : `[${previousStamps.self[0]?.id ?? '我1'} v${previousStamps.self[0]?.version ?? 1}] ${previous.self}`,
    '',
    HEADINGS.people,
    ...oldPeopleLines,
    ...(previous.people.length > shownPeopleCards.length
      ? [
          `（另有 ${previous.people.length - shownPeopleCards.length} 张旧人卡今天没牵涉到，没列出的旧人卡原样保留）`,
        ]
      : []),
    '',
    HEADINGS.doors,
    ...(previous.doors.length === 0
      ? ['（还没有）']
      : previous.doors.map((line, index) => {
          const stamp = previousStamps.doors[index];
          return `- ${stamp === undefined ? '' : `[${stamp.id} v${stamp.version}] `}${line}`;
        })),
    '',
    HEADINGS.worries,
    ...(previous.worries.length === 0
      ? ['（还没有）']
      : previous.worries.map((line, index) => {
          const stamp = previousStamps.worries[index];
          return `- ${stamp === undefined ? '' : `[${stamp.id} v${stamp.version}] `}${line}`;
        })),
  ].join('\n');

  const episodeLines = pending.map((episode) => episodeLine(episode, nameOf)).join('\n');
  const jotLines = jots
    .map((jot) => {
      const about =
        jot.about === undefined
          ? ''
          : `（关于：${jot.about.kind === 'person' ? '人' : jot.about.kind === 'place' ? '地方' : jot.about.kind === 'agreement' ? '约定' : '事'} ${jot.about.name ?? jot.about.id ?? ''}）`;
      const when = jot.when === undefined ? '' : `（心事线索：${jot.when}）`;
      const source =
        jot.provenance === undefined && jot.stance !== 'guess'
          ? ''
          : provenanceTag(jot.provenance ?? 'guess');
      const turning = jot.turningPoint === true ? '〔转折〕' : '';
      return `- ${jot.atLabel ?? `模拟时刻 ${jot.at}`} 「${jot.text}」${about}${when}${turning}${source}`;
    })
    .join('\n');
  const roster = [...input.roster]
    .filter(
      ([id, name]) =>
        name !== id &&
        name !== '' &&
        (involved.includes(id) ||
          previous.people.some((card) => card.id === id || card.name === name)),
    )
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([id, name]) => `${name}（${id}）`);

  return [
    '睡眠整理：你刚睡下（或一天过去了）。把今天新发生的经历和今天记下的句子，整理进你自己的四块记忆：我、人、门道、心事。这是你自己的记忆，不是镇上的记录；镇上的事实下面只作对照，不准把数字抄进记忆。',
    '',
    '输出格式：只用文字回答，不要调用任何工具；只输出下面四块，四块都要有，每块标题单独一行，不要写别的话，不要解释。每块里每条一行，用这四种开头：',
    '- `保留：<旧条目原文>`（照抄旧的，不改）',
    '- `改写：<旧条目原文> => <新内容>`（旧条目换成新内容）',
    '- `新增：<新内容>`',
    '- `淡忘：<旧条目原文> — <原因>`（删掉旧条目；心事必须写出兑现或放弃的出处）',
    '',
    HEADINGS.self,
    HEADINGS.people,
    '### 名字（ID）',
    '（每张人卡一段话；新认识的人也要用 ### 开头）',
    HEADINGS.doors,
    HEADINGS.worries,
    '',
    '规则：',
    `- 上限：我不超过 ${CONSOLIDATION_SELF_CHARS} 字；每人一张人卡不超过 ${CONSOLIDATION_PERSON_CHARS} 字；门道不超过 ${CONSOLIDATION_DOORS_MAX} 条；心事不超过 ${CONSOLIDATION_WORRIES_MAX} 条。超了不收、不截断，会让你再合并一次。`,
    '- 旧条目前的〔我1 v1〕/[门1 v1] 或人卡标题后的〔人1 v1〕是短编号和版本。改写/淡忘可写成 `改写 人7 <旧原文> => <新内容>`（或照旧只写旧原文）；短编号必须指向下面仍列出的旧条目，不能指已删或不存在的人/条。',
    '- 每条新增或改写都要写出处：[E编号]/[J编号]（下面列出的经历/随手记）、镇上记录的 id（方括号），或照抄 remember 的原话；不要编不存在的出处，也不能引用未列出、晚于此刻才知道的记录。',
    '- 人名和 ID 照下面的名册写，名字和 ID 要对上；名册里没有的人只写名字，不要猜 ID。',
    '- 心事每条写清是什么、什么线索会提醒你（见到谁、到哪儿、什么时候），并写出来源；口头答应别人的事尤其要留着。',
    '- 删心事只能在淡忘里写清已兑现或已放弃的出处，例如 `淡忘：答应高雪梅一起玩 — 已兑现 [E5]`；没有出处的删除不算，会保留。',
    '- 一次淡忘删掉的旧条目不能超过旧条目的一半，超过了整次都不收。',
    '- 门道每条带地点或对象；人卡写你自己的看法和发生过的事，镇上给的数字只作对照。',
    '- 来源分级：重要记忆保留内容、时间、来源、人物、地点、性质和关联经历；亲眼见、亲口说、第三人转述、自己猜测要分清；转述保留“听说/据说/转述”，猜测保留“我猜/可能/大概”，绝不能把传闻或猜测改写成确定事实。旧条目标了来源的，改写必须保留来源标记。',
    '- 条件与范围：保留原条里的条件、时限、领域或前提限定（例如仅今天、只这一次、暂时、代管、前提是、只在…上可靠、去年、从前、截止到…），不要把有条件的授权或看法改写成无条件的永久授权或全领域断言。',
    '- 转折点：带〔转折〕和 [E#]/[J#]/[L#] 出处的第一人称转折句原样保留，不要淡忘或抹掉出处。',
    '- 猜测：猜测放在单独的“猜测：……”人卡行或保留〔来源：自己猜测〕；没有新证据不能改写成确定事实。',
    '- 人情与债权分开：贷款、房租走合同账本，口头答应写进心事（可履约或失约）；受过帮助、婚礼随礼、送礼、请客由我自己决定是否回报，不要自动折算成欠款、债务或人情债。',
    '- 人卡写我对这个人的独立看法、共同经历、最近互动和未了人情，不写好感度、好感值、亲密度之类的数字分数。',
    '- 旧条目没列到的会原样保留；没被新经历推翻的不要改写或淡忘。',
    '',
    '你以前的四块（今天牵涉到的人的旧人卡在这里列出，最多 12 张；没列出的旧人卡原样保留）：',
    oldBlocks,
    '',
    ...(roster.length === 0
      ? []
      : [`名册（镇上记下的名字和 id，以此为准）：${roster.join('、')}`, '']),
    '要整理的今天的经历（当时我写的交接、做成的事和牵涉的人）：',
    episodeLines === '' ? '（没有新的经历）' : episodeLines,
    '',
    '今天我醒着记下的原话（remember）：',
    jotLines === '' ? '（没有新记下的句子）' : jotLines,
    '',
    '镇上今天的事实变动（只作对照，不许抄数字）：',
    ...((input.townChanges ?? []).length === 0
      ? ['（今天没有特别记录的变动）']
      : (input.townChanges ?? []).map((line) => `- ${line}`)),
  ].join('\n');
}

/** Whether a consolidation is due: asleep in this wake, or 24 simulated hours since the last try. */
export function consolidationDue(input: {
  readonly memory: WorkingMemory;
  readonly sleeping: boolean;
  readonly at: number;
  readonly dayLengthMs: number;
}): boolean {
  const { memory } = input;
  const accepted = memory.consolidation?.accepted === true ? memory.consolidation : undefined;
  const hasNewEpisodes = memory.episodes.some((episode) => episode.seq > (accepted?.through ?? 0));
  const hasNewJots = memory.jots.some((jot) => jot.seq > (accepted?.throughJot ?? 0));
  if (!hasNewEpisodes && !hasNewJots) return false;
  if (input.sleeping) return true;
  const lastTryAt = memory.consolidationAt ?? memory.episodes[0]?.at ?? input.at;
  const day = input.dayLengthMs > 0 ? input.dayLengthMs : 86_400_000;
  return input.at - lastTryAt >= day;
}

export type { ConsolidationParseResult as ParsedConsolidation };
