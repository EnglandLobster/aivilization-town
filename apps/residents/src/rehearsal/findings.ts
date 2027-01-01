/**
 * What a rehearsal found wrong, with everything needed to see it again: the seed and hours of the
 * town, the resident, the instant, the call, what they were told and what is so.
 */
export const RULES = {
  told: '说的不是真的',
  meant: '说办成了，办的不是他想办的那件',
  hidden: '镇上有，该看到的地方看不到',
  advice: '照做行不通',
  words: '看不懂',
  wake: '叫醒没有必要',
  body: '身体或习惯该办的没办',
  deal: '想办的事没有走到头',
  clock: '居民思考时镇上时间没有走',
  books: '账对不上，或重放不是同一个镇',
} as const;
export type Rule = keyof typeof RULES;

export type Finding = {
  readonly rule: Rule;
  /** What is wrong, without the particulars: equal keys are one finding met more than once. */
  readonly key: string;
  readonly actorId: string;
  /** Simulated ms, and the same in the town's words. */
  readonly at: number;
  readonly when: string;
  readonly call?: string;
  /** What the resident was told. */
  readonly told: string;
  /** What is so. */
  readonly fact: string;
};

export type CountedFinding = Finding & { readonly times: number };

/** Findings of one run, the first of each key in full. */
export class Findings {
  private readonly byKey = new Map<string, { first: Finding; times: number }>();
  add(finding: Finding): void {
    const key = `${finding.rule}|${finding.key}`;
    const known = this.byKey.get(key);
    if (known === undefined) this.byKey.set(key, { first: finding, times: 1 });
    else known.times += 1;
  }
  list(): readonly CountedFinding[] {
    return [...this.byKey.values()]
      .map(({ first, times }) => ({ ...first, times }))
      .sort((a, b) => a.rule.localeCompare(b.rule, 'en') || a.at - b.at);
  }
}

const clip = (text: string, most: number) =>
  text.length <= most ? text : `${text.slice(0, most)}…`;

export const findingText = (finding: CountedFinding): string =>
  [
    `[${RULES[finding.rule]}] ${finding.key}（${finding.times} 次）`,
    `  第一次：${finding.actorId}，${finding.when}（${finding.at}）`,
    ...(finding.call === undefined ? [] : [`  调用：${clip(finding.call, 400)}`]),
    `  镇上说：${clip(finding.told.replace(/\n/gu, '\n          '), 900)}`,
    `  实际上：${clip(finding.fact, 600)}`,
  ].join('\n');
