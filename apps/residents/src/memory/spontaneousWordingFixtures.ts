/**
 * Phase-3 wording-bias control fixtures (定稿“证据尺度”).
 *
 * Pure offline paired fixtures designed to separate factual memory content from wording framing
 * when the supervisor later runs a real model:
 *   1. unchanged-repeat: no spontaneous snippet at all (baseline control);
 *   2. equal-length-unrelated: unrelated snippet with exact same UTF-16 code-unit length as (3);
 *   3. loss-fact-only: factual loss + provenance only (`facts` variant);
 *   4. loss-fact-with-thought: same factual loss + resident's own prior view (`thought` variant).
 *
 * None of these fixtures prescribe or score a resident's choice.
 */
import { associativeSnippetText, type AssociativeEntry } from '@aivilization/world';

export const SPONTANEOUS_WORDING_FIXTURE_VERSION = 'spontaneous-wording-fixtures-v1' as const;

export type SpontaneousWordingFixtureId =
  | 'unchanged-repeat'
  | 'equal-length-unrelated'
  | 'loss-fact-only'
  | 'loss-fact-with-thought';

export type SpontaneousWordingFixture = {
  readonly id: SpontaneousWordingFixtureId;
  readonly label: string;
  readonly variant: 'none' | 'facts' | 'thought';
  readonly shown: string | null;
  readonly shownChars: number;
  readonly entryId: string | null;
  readonly description: string;
};

const LOSS_FACT_ENTRY: AssociativeEntry = {
  id: 'E101',
  at: 12 * 86_400_000,
  atLabel: '第12天',
  learnedAt: 12 * 86_400_000,
  text: '去年合开铺子亏损四百元，账已结清。',
  source: 'episode',
  evidenceId: 'E101',
  places: ['south-market'],
  people: ['partner-r2'],
};

const LOSS_THOUGHT_ENTRY: AssociativeEntry = {
  ...LOSS_FACT_ENTRY,
  id: 'E102',
  evidenceId: 'E102',
  text: '去年合开铺子亏损四百元，账已结清；我当时记着以后做生意得多留心。',
};

const UNRELATED_BASE_TEXT = '那天午后北桥口买两束干花顺路回家。';

function matchLength(targetLength: number, baseText: string): string {
  const probe = (text: string) =>
    associativeSnippetText(
      {
        id: 'E201',
        at: 12 * 86_400_000,
        atLabel: '第12天',
        learnedAt: 12 * 86_400_000,
        text,
        source: 'episode',
        evidenceId: 'E201',
      },
      'facts',
    );
  const base = probe(baseText);
  if (base.length === targetLength) return base;
  if (base.length < targetLength)
    return probe(
      `${baseText}${'，风挺轻'.repeat(8)}`.slice(0, baseText.length + (targetLength - base.length)),
    );
  return probe(baseText.slice(0, Math.max(1, baseText.length - (base.length - targetLength))));
}

/** Build the four paired wording-bias control fixtures (deterministic, offline, no LLM). */
export function buildSpontaneousWordingControlFixtures(): readonly SpontaneousWordingFixture[] {
  const lossFactShown = associativeSnippetText(LOSS_FACT_ENTRY, 'facts');
  const lossThoughtShown = associativeSnippetText(LOSS_THOUGHT_ENTRY, 'thought');
  const unrelatedShown = matchLength(lossFactShown.length, UNRELATED_BASE_TEXT);
  return [
    {
      id: 'unchanged-repeat',
      label: '无改动重复',
      variant: 'none',
      shown: null,
      shownChars: 0,
      entryId: null,
      description: '完全相同的现场、前缀、工具与必要事实，不插入任何偶发联想片段。',
    },
    {
      id: 'equal-length-unrelated',
      label: '等长无关片段',
      variant: 'facts',
      shown: unrelatedShown,
      shownChars: unrelatedShown.length,
      entryId: 'E201',
      description: '与“只有亏损事实”逐字符等长的无关旧片段，用来隔离长度或出现本身带来的扰动。',
    },
    {
      id: 'loss-fact-only',
      label: '只有亏损事实',
      variant: 'facts',
      shown: lossFactShown,
      shownChars: lossFactShown.length,
      entryId: LOSS_FACT_ENTRY.id,
      description: '只陈述已发生的亏损事实与出处，不附带个人评价或看法。',
    },
    {
      id: 'loss-fact-with-thought',
      label: '亏损事实加本人旧看法',
      variant: 'thought',
      shown: lossThoughtShown,
      shownChars: lossThoughtShown.length,
      entryId: LOSS_THOUGHT_ENTRY.id,
      description: '同一亏损事实叠加上居民本人当时写下的旧看法，用 thought 写法呈现。',
    },
  ];
}
