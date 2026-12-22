/**
 * resident-memory-v2 provenance grading (resident-harness-14 §5.2): an important memory keeps not
 * only its content, time, people and place but also where it came from. Four grades are kept
 * strictly distinct: what I saw with my own eyes, what someone said to me in person, what a third
 * person relayed (hearsay), and my own guess. Consolidation and repeated soft compaction must never
 * turn hearsay or a guess into a certain fact.
 *
 * Everything here is deterministic (no model call): a marker detector for new experiences and
 * remembered sentences, and a guard used by consolidation validation and the dossier to keep
 * uncertain labels intact.
 */
export const MEMORY_PROVENANCES = ['witnessed', 'told', 'hearsay', 'guess'] as const;
export type MemoryProvenance = (typeof MEMORY_PROVENANCES)[number];

export const PROVENANCE_LABEL: Readonly<Record<MemoryProvenance, string>> = {
  witnessed: '亲眼见',
  told: '亲口说',
  hearsay: '第三人转述',
  guess: '自己猜测',
};

/** The label a memory line / dossier shows: 〔来源：第三人转述〕. */
export function provenanceTag(provenance: MemoryProvenance | undefined): string {
  return provenance === undefined ? '' : `〔来源：${PROVENANCE_LABEL[provenance]}〕`;
}

const GUESS =
  /(我猜|猜的|猜测|估计|大概|也许|可能|说不定|好像|似乎|恐怕|应该是|保不齐|没准|我怀疑|怀疑)/u;
const HEARSAY =
  /(听说|据说|传闻|传言|风闻|转述|转告|有人[说讲称]|别人[说讲称]|大家都?[说讲称]|据[^\s，。；]{1,10}[说讲称]|听[^\s，。；]{1,10}[说讲称])/u;
const TOLD =
  /(亲口|告诉|跟我说|对我说|当面[说讲]|说[：:「“"]|说[^\s，。；]{0,8}(?:欠|会|要|明|后|走|去|来|不|能|肯|答应)|答应|承诺|约定|说好|通知|叮嘱|嘱咐|叫[我你]|问我)/u;
const WITNESSED =
  /(亲眼|看见|看到|见到|注意到|发现|瞧见|去了|去过|在场|亲历|亲见|我[做买给拿]|自己[做买给拿])/u;

const TAG_GUESS = /〔来源：自己猜测〕/u;
const TAG_HEARSAY = /〔来源：第三人转述〕/u;
const TAG_TOLD = /〔来源：亲口说〕/u;
const TAG_WITNESSED = /〔来源：亲眼见〕/u;
const NEGATED_HEARSAY =
  /(?:别|不要|勿|切勿|莫|不能|不)(?:光|只|轻)?(?:听|信)(?:传闻|传言|风闻|谣言|别人[说讲称]|转述)/gu;

function stripNegatedHearsay(text: string): string {
  return text.replace(NEGATED_HEARSAY, '');
}

/**
 * The provenance a fresh sentence carries. Uncertainty markers win over first-hand markers so a
 * mixed sentence ("我亲眼看见他说，但听说后来...") is never upgraded to certainty. Explicit
 * provenance tags written by consolidation count as markers too. Cautionary negations like
 * "别光听传闻" are not treated as hearsay. Returns undefined when nothing marks the source (old
 * logs and neutral statements stay untagged).
 */
export function detectProvenance(text: string): MemoryProvenance | undefined {
  if (GUESS.test(text) || TAG_GUESS.test(text)) return 'guess';
  if (HEARSAY.test(stripNegatedHearsay(text)) || TAG_HEARSAY.test(text)) return 'hearsay';
  if (TOLD.test(text) || TAG_TOLD.test(text)) return 'told';
  if (WITNESSED.test(text) || TAG_WITNESSED.test(text)) return 'witnessed';
  return undefined;
}

/** Provenance for a sentence the resident wrote/lived themselves: detected marker, else first-hand. */
export function provenanceOfOwnMemory(text: string): MemoryProvenance {
  return detectProvenance(text) ?? 'witnessed';
}

export function isUncertain(provenance: MemoryProvenance | undefined): boolean {
  return provenance === 'hearsay' || provenance === 'guess';
}

/** Whether a text still carries an uncertainty marker (听说/据说/猜/可能/来源标签…). */
export function hasUncertaintyMarker(text: string): boolean {
  return (
    GUESS.test(text) ||
    HEARSAY.test(stripNegatedHearsay(text)) ||
    TAG_GUESS.test(text) ||
    TAG_HEARSAY.test(text)
  );
}

const EXPLICIT_CORRECTION =
  /(?:已)?(?:更正|纠正|修正|核实|推翻|确认并非|确认不是|后来证实|其实是误传|新证据)/u;

/** Whether the resident explicitly overturns/corrects an old impression with new evidence. */
export function isExplicitCorrection(text: string): boolean {
  return EXPLICIT_CORRECTION.test(text);
}

/**
 * True when rewriting `oldText` into `newText` would turn an uncertain memory (third-person
 * relay or my own guess) into a stated fact: the old grade was uncertain and the new text no
 * longer carries any uncertainty marker. Same-grade rewrites and rewrites of certain memories are
 * allowed; the owner may explicitly overturn/correct an old guess with marked new evidence.
 */
export function wouldUpgradeProvenance(
  oldText: string,
  newText: string,
  oldProvenance?: MemoryProvenance,
): boolean {
  const old = oldProvenance ?? detectProvenance(oldText);
  if (!isUncertain(old)) return false;
  const next = detectProvenance(newText);
  if (isUncertain(next)) return false;
  if (hasUncertaintyMarker(newText)) return false;
  // An explicit correction may overturn a guess only when it carries new first-hand/direct
  // evidence; "核实" alone is not evidence and must not launder a guess into a fact.
  if (isExplicitCorrection(newText) && (next === 'witnessed' || next === 'told')) return false;
  return true;
}

/** A first-person turning point line: carries a turning marker and an explicit memory anchor. */
export function isTurningPointLine(text: string): boolean {
  return /(?:〔转折〕|转折[：:])/u.test(text) && /\[(?:E|J|L)\d+\]/u.test(text);
}

/**
 * resident-memory-v2.5 (gap 3): condition/scope qualifier categories. A memory carrying one of
 * these is bounded in time, place, domain or precondition; sleep consolidation must not strip the
 * qualifier and turn it into a permanent authorization or universal claim.
 */
export type ScopeQualifierKind =
  | 'day-limit'
  | 'temporary'
  | 'precondition'
  | 'domain'
  | 'past'
  | 'deadline';

const SCOPE_QUALIFIERS: readonly { readonly kind: ScopeQualifierKind; readonly pattern: RegExp }[] =
  [
    {
      kind: 'day-limit',
      pattern:
        /(?:仅今天|只今天|只这一次|仅这一次|只此一次|这一次|今天|今晚|明天|当天|本周|这次|这一回)/u,
    },
    {
      kind: 'temporary',
      pattern: /(?:暂时|临时|暂代|代管|代办|暂存|暂借|暂行|暂由|暂托|先由|先替|先帮|短时|一会儿)/u,
    },
    {
      kind: 'precondition',
      pattern:
        /(?:前提是|条件是|只要|除非|如果|若是|若|等到|等[^，。；\n]{1,12}再|有空时|方便时|不在时|离开时|外出时|生病时)/u,
    },
    {
      kind: 'domain',
      pattern:
        /(?:只在[^，。；\n]{0,24}(?:上|时|中|里|方面|范围|有效|可靠)|仅在[^，。；\n]{0,24}(?:上|时|中|里|有效|可靠)|只对[^，。；\n]{1,12}|只限[^，。；\n]{1,12}|限于[^，。；\n]{1,12}|只用于[^，。；\n]{1,12}|只在|仅在)/u,
    },
    {
      kind: 'past',
      pattern: /(?:去年|前年|从前|以前|过去|当年|当时|那天|上次|之前|原先|原来)/u,
    },
    {
      kind: 'deadline',
      pattern: /(?:截止到|截至|到[^，。；\n]{1,12}为止|到期前|月底前|天黑前|今天为止)/u,
    },
  ];

export function scopeQualifiersOf(text: string): ScopeQualifierKind[] {
  return SCOPE_QUALIFIERS.filter((entry) => entry.pattern.test(text)).map((entry) => entry.kind);
}

export function hasScopeQualifier(text: string): boolean {
  return scopeQualifiersOf(text).length > 0;
}

const STRICT_DAY_LIMIT =
  /(?:仅今天|只今天|仅今晚|只今晚|仅本周|只本周|只这一次|仅这一次|只此一次|这一次|这一回)/u;
const EXPLICIT_DAY_ANCHOR = /(?:第\s*\d+\s*天|第[一二三四五六七八九十]+天)/iu;
const STRICT_PRECONDITION = /(?:前提是|条件是|只要|除非|不在时|离开时|外出时|生病时)/u;
const DELEGATION_OR_TRUST_CLAIM =
  /(?:授权|委托|代管|代办|代理|托管|暂存|暂借|帮我|替我|替你|替他|替她|准许|允许|交给我|可靠|信得过|值得信|守信)/u;
const UNIVERSAL_OR_PERMANENT_CLAIM =
  /(?:随时|永久|永远|总是|一直|无条件|所有|一切|全部|全领域|都交|全都|都可靠)/u;

/**
 * True when rewriting `oldText` into `newText` drops a time/place/domain/condition qualifier the
 * old memory had (e.g. "今天我不在时替我进货" -> "授权他随时替我进货"). Deterministic and
 * conservative: strict qualifiers (仅今天/只这一次/临时/代管/只在/去年/截止到/前提是/不在时…)
 * and any delegation/trust/universal expansion always stay blocked. Relative day words (今天/明天)
 * may advance into an explicit calendar day anchor (第 N 天), and callers may pass
 * `allowResolvedPlan: true` only when a cited personal plan/todo is rewritten with its outcome.
 */
export function wouldWidenScope(
  oldText: string,
  newText: string,
  options?: { readonly allowResolvedPlan?: boolean },
): boolean {
  if (oldText.trim() === '' || newText.trim() === '' || oldText.trim() === newText.trim())
    return false;
  const oldKinds = scopeQualifiersOf(oldText);
  if (oldKinds.length === 0) return false;
  const nextKinds = new Set(scopeQualifiersOf(newText));
  const dropped = oldKinds.filter((kind) => !nextKinds.has(kind));
  if (dropped.length === 0) return false;
  const isDelegationOrTrust = DELEGATION_OR_TRUST_CLAIM.test(oldText);
  const expandsUniversally =
    UNIVERSAL_OR_PERMANENT_CLAIM.test(newText) && !UNIVERSAL_OR_PERMANENT_CLAIM.test(oldText);
  if (isDelegationOrTrust || expandsUniversally) return true;
  for (const kind of dropped) {
    if (kind === 'day-limit') {
      if (STRICT_DAY_LIMIT.test(oldText)) return true;
      if (EXPLICIT_DAY_ANCHOR.test(newText)) continue;
      if (options?.allowResolvedPlan === true) continue;
      return true;
    }
    if (kind === 'precondition') {
      if (STRICT_PRECONDITION.test(oldText)) return true;
      if (options?.allowResolvedPlan === true) continue;
      return true;
    }
    return true;
  }
  return false;
}

/**
 * resident-memory-v2.5 (gap 2): a compact stale annotation for an invalidated or superseded
 * record: "（已过时/于第 5 天更正）". Never used to present the stale entry as current.
 */
export function staleNote(input: {
  readonly invalidatedAt?: number | undefined;
  readonly revisedAt?: number | undefined;
  readonly supersededBy?: string | undefined;
  readonly validUntil?: number | undefined;
  readonly now?: number | undefined;
  readonly dayLengthMs?: number | undefined;
}): string {
  const moment = input.invalidatedAt ?? input.revisedAt ?? input.validUntil;
  const stale =
    input.supersededBy !== undefined ||
    input.invalidatedAt !== undefined ||
    input.revisedAt !== undefined ||
    (input.validUntil !== undefined && input.now !== undefined && input.validUntil <= input.now);
  if (!stale) return '';
  if (
    moment !== undefined &&
    Number.isFinite(moment) &&
    input.dayLengthMs !== undefined &&
    input.dayLengthMs > 0
  ) {
    const day = Math.floor(moment / input.dayLengthMs) + 1;
    return `（已过时/于第 ${day} 天更正）`;
  }
  return '（已过时）';
}

/** A short deterministic nature label (性质) for an important memory; undefined when ordinary. */
export function detectNature(text: string, acts: readonly string[] = []): string | undefined {
  const joined = `${text}\n${acts.join('\n')}`;
  if (HEARSAY.test(text)) return '见闻';
  if (
    /(答应|承诺|约定|说好|约好|约见|到期|兑现|失约|违约)/u.test(text) ||
    /〔(?:propose|respond)_agreement\b/u.test(joined)
  )
    return '承诺';
  if (
    /(送礼|送[^。；\n]{0,3}礼|随礼|礼物|礼金|份子|帮忙|帮过|帮了|帮助|照顾|请客|借|还钱|欠|赠|买|卖|付款|收款|交易|元|工钱)/u.test(
      text,
    ) ||
    /〔(?:transfer_pay|market_buy|market_sell|port_or_intertown_trade|fulfill_order|bank_account)\b/u.test(
      joined,
    )
  )
    return '往来';
  if (/(认识|第一次|头一回|新邻居|相识)/u.test(text)) return '相识';
  if (/(吵|打架|冲突|拒绝|被辞|开除|绝交|被拒)/u.test(text)) return '冲突';
  return undefined;
}

/** The cited episode or jot refs (`[E3]`, `[J2]`) in a line, as plain tokens. */
export function citationRefs(text: string): {
  readonly episodes: number[];
  readonly jots: number[];
} {
  const episodes: number[] = [];
  const jots: number[] = [];
  for (const match of text.matchAll(/\[E(\d+)\]/gu)) episodes.push(Number(match[1]));
  for (const match of text.matchAll(/\[J(\d+)\]/gu)) jots.push(Number(match[1]));
  return { episodes, jots };
}

/** Life-spine milestone refs (`[L12]`) in a line, kept separate for old citationRefs shape. */
export function lifeSpineRefs(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(/\[L(\d+)\]/gu)) out.push(Number(match[1]));
  return out;
}

/** All memory anchors in a line, including `[L#]` life-spine refs. */
export function allCitationRefs(text: string): {
  readonly episodes: number[];
  readonly jots: number[];
  readonly lifeSpine: number[];
} {
  return { ...citationRefs(text), lifeSpine: lifeSpineRefs(text) };
}
