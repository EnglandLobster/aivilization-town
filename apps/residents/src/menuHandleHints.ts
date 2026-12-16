/**
 * Menu handles already sent to a resident in this wake (complete `[handle]` lines from the wake
 * brief, look results or pending lists), matched by words for a refused tool argument. They are
 * quoted back so the resident can run the same menu action with `do` instead of guessing raw
 * `town`/`org`/`appeal` arguments. Read-only advisory text; no new handle and no rule.
 */
const HANDLE = /\[(h[0-9a-z]{6,})\]/u;

const KEYWORDS: readonly (readonly [RegExp, readonly string[]])[] = [
  [
    /^(?:governance|public\.|tax\.|subsidy\.|debt\.|constitution\.|district\.)/u,
    ['投票', '表决', '提案', '选举', '报名', '联名', '政务', '预算'],
  ],
  [/^(?:courts?\.|cases?\.|appeal)/u, ['案', '起诉', '应诉', '裁决', '答辩', '判决', '法官']],
  [
    /^(?:agreements?\.|obligations?\.|propose|respond)/u,
    ['答应', '同意', '拒绝', '约定', '报价', '应聘', '排班', '还价'],
  ],
  [
    /^(?:offers?\.|orders?\.|market\.|commerce\.|demand\.)/u,
    ['买', '卖', '补货', '下单', '柜台', '订单', '报价'],
  ],
  [
    /^(?:payments?\.|bank\.|deposits?\.|credit\.|loan\.)/u,
    ['转账', '存', '取', '押金', '银行', '借', '还'],
  ],
  [
    /^(?:stocks?\.|production\.|business\.|enterprise\.|ledger\.)/u,
    ['库存', '店', '企业', '账', '柜台', '生产', '上班'],
  ],
  [
    /^(?:routines?\.|habits?\.|body\.|travel\.|life\.)/u,
    ['上班', '钟点', '习惯', '去', '学习', '吃', '睡', '看医生'],
  ],
  [/^(?:messages?\.|groups?\.|nearby\.|say)/u, ['私信', '群', '消息', '说']],
];

/** Words to look for in already-delivered menu lines for a refused operation/arguments. */
export function menuKeywordsFor(
  capability: string,
  args: Readonly<Record<string, unknown>> | undefined,
): string[] {
  const words: string[] = [];
  if (args !== undefined)
    for (const value of Object.values(args))
      if (typeof value === 'string' && value.trim().length >= 2) words.push(value.trim());
  for (const [pattern, keywords] of KEYWORDS) if (pattern.test(capability)) words.push(...keywords);
  return words;
}

/** Up to `limit` complete menu lines with handles containing any of the words, as `do` hints. */
export function menuHandleHints(
  seenLines: readonly string[] | undefined,
  keywords: readonly string[],
  limit = 3,
): string[] {
  if (seenLines === undefined || seenLines.length === 0) return [];
  const terms = [...new Set(keywords.map((word) => word.toLowerCase().trim()))].filter(
    (word) => word.length > 0,
  );
  if (terms.length === 0) return [];
  const matches: string[] = [];
  for (const line of seenLines) {
    const lower = line.toLowerCase();
    if (!terms.some((term) => lower.includes(term))) continue;
    const handle = HANDLE.exec(line)?.[1];
    if (handle === undefined) continue;
    const text = line.replace(/\s+/gu, ' ').trim().slice(0, 180);
    matches.push(`${text}（直接 do {"handle": "${handle}"}）`);
    if (matches.length >= limit) break;
  }
  return matches;
}

/** The refusal addendum carrying correct syntax and any matching current menu handles. */
export function menuHandleAddendum(
  seenLines: readonly string[] | undefined,
  capability: string,
  args: Readonly<Record<string, unknown>> | undefined,
  prefix?: string,
): Record<string, unknown> {
  const hints = menuHandleHints(seenLines, menuKeywordsFor(capability, args));
  if (hints.length > 0)
    return {
      handles: hints,
      ...(prefix === undefined ? {} : { next: prefix }),
      handlesNote:
        '这些是本次醒来或之前 look 已发给你的完整菜单行，可直接 do {"handle":"…"}；不用手写命令参数。',
    };
  if (prefix === undefined) return {};
  return {
    next: `${prefix}${seenLines !== undefined && seenLines.length > 0 ? ' 若醒来简报或 look 的菜单里有对应项，直接 do 那一行的 [handle]，不用手写参数。' : ''}`,
  };
}
