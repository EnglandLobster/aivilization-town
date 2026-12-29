import { useEffect, useState } from 'react';
import {
  Banknote,
  BriefcaseBusiness,
  ChevronRight,
  Gavel,
  Handshake,
  HeartPulse,
  House,
  Package,
  Route,
  Store,
  TriangleAlert,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type {
  FirmBook,
  FirmStory,
  MoneyBook,
  MoneyTie,
  StoryKind,
  StoryStep,
  TownStory,
} from '@aivilization/observability';
import { formatAmount, simClock } from '../logic/format';
import { nameOf } from './county/model';
import type { Selection } from './selection';
import { readStory } from './source';
import './story.css';

const marks: Record<StoryKind, LucideIcon> = {
  money: Banknote,
  goods: Package,
  deal: Handshake,
  firm: Store,
  work: BriefcaseBusiness,
  home: House,
  family: UsersRound,
  health: HeartPulse,
  office: Gavel,
  road: Route,
  trouble: TriangleAlert,
};
const yuan = (cents: number) => formatAmount(cents, '元');

/** Where a step of a story takes whoever reads it: its moment, and somebody who was in it. */
export type GoTo = (step: StoryStep, from: number, person?: string, thread?: string) => void;
type Reading = {
  /** The commit the story was read at, to come back to. */
  readonly from: number;
  /** The commit the picture shows. */
  readonly shown: number;
  readonly go: GoTo;
  readonly whose?: string | undefined;
};

/** Steps by day, each a way back to its moment, with what was said in it word for word. */
export function Steps({
  steps,
  from,
  shown,
  go,
  whose,
  after,
}: Reading & {
  readonly steps: readonly StoryStep[];
  /** The step told just before these. */
  readonly after?: StoryStep | undefined;
}) {
  return (
    <ol className="st-steps">
      {steps.map((step, i) => {
        const Mark = marks[step.kind];
        const { day, short } = simClock(step.at);
        const before = steps[i - 1] ?? after;
        const fresh = before === undefined || simClock(before.at).day !== day;
        const who = whose ?? step.people[0];
        return (
          <li
            key={i}
            data-kind={step.kind}
            aria-current={step.town === undefined && step.commit === shown}
          >
            {fresh && <h5>第 {day + 1} 天</h5>}
            <button
              onClick={() => go(step, from, who)}
              title={step.town ? `去${nameOf(step.town)}看当时的画面` : '回到当时的画面'}
            >
              <Mark />
              <span>
                <time>{short}</time>
                {step.town && <i className="st-town">{nameOf(step.town)}</i>}
                {step.text}
              </span>
            </button>
            {step.words?.map((one, j) => (
              <Words key={j} {...one} />
            ))}
          </li>
        );
      })}
    </ol>
  );
}

function Words({ who, how, text }: { who: string; how: string; text: string }) {
  const [whole, open] = useState(false);
  return (
    <blockquote className="st-words" data-whole={whole} onClick={() => open(!whole)}>
      <small>
        {who}
        {how}
      </small>
      <p>{text}</p>
    </blockquote>
  );
}

const SHOWN = 4;
const SHOWN_IN_BRIEF = 3;
/**
 * One matter from its beginning: the last steps at once, the earlier ones a press away. In brief it
 * keeps only the latest words.
 */
export function StoryCard({
  story,
  open = false,
  brief = false,
  go,
  ...others
}: Reading & {
  readonly story: TownStory;
  readonly open?: boolean;
  readonly brief?: boolean;
}) {
  const reading = {
    ...others,
    // Whoever goes to a step elsewhere finds the same matter open there.
    go: ((step, from, person) => go(step, from, person, story.id)) satisfies GoTo,
  };
  const [all, showAll] = useState(open);
  useEffect(() => {
    if (open) showAll(true);
  }, [open]);
  const spoken = story.steps.map(({ words }) => words !== undefined).lastIndexOf(true);
  const steps =
    brief && !all
      ? story.steps.map(({ words, ...step }, i) =>
          words === undefined || i !== spoken ? step : { ...step, words: words.slice(-1) },
        )
      : story.steps;
  const [first, ...rest] = steps;
  const shown = brief ? SHOWN_IN_BRIEF : SHOWN;
  const hidden = all || steps.length <= shown + 1 ? 0 : rest.length - (shown - 1);
  return (
    <article className="st-story">
      <header>
        <strong>{story.title}</strong>
        {story.now && <em>{story.now}</em>}
      </header>
      {first && <Steps steps={[first]} {...reading} />}
      {hidden > 0 && (
        <button className="st-more" onClick={() => showAll(true)}>
          中间还有 {hidden} 步
        </button>
      )}
      <Steps steps={rest.slice(hidden)} after={hidden > 0 ? undefined : first} {...reading} />
      <small className="st-tie">连在一起，因为是{story.tie}</small>
    </article>
  );
}

const headings: readonly (readonly [string, readonly MoneyTie['kind'][]])[] = [
  ['欠着', ['bank', 'owes']],
  ['别人欠的', ['owed']],
  ['入的股', ['share']],
  ['债券和保单', ['bond', 'policy']],
  ['替人担保', ['surety']],
];

/** What is in hand beside what falls due, and everybody there is money with. */
export function Money({
  book,
  select,
}: {
  book: MoneyBook;
  select: (target: Selection | null) => void;
}) {
  const short = book.dueSoon > book.cash;
  return (
    <div className="st-money">
      <div className="st-hand">
        <span>
          手上现金<b>{yuan(book.cash)}</b>
        </span>
        <span data-short={short}>
          七天内要付<b>{yuan(book.dueSoon)}</b>
        </span>
        {book.deposit !== undefined && (
          <span>
            存在银行<b>{yuan(book.deposit)}</b>
          </span>
        )}
      </div>
      {short && (
        <p className="st-short">
          手上的钱比七天内要付的少 {yuan(book.dueSoon - book.cash)}
          。这只是账上的数，没算这几天的进账。
        </p>
      )}
      {headings.map(([heading, kinds]) => {
        const ties = book.ties.filter(({ kind }) => kinds.includes(kind));
        return ties.length === 0 ? null : (
          <section key={heading}>
            <h4>{heading}</h4>
            {ties.map((tie, i) => {
              const target: Selection | undefined = tie.town
                ? undefined
                : tie.person !== undefined
                  ? { kind: 'person', id: tie.person }
                  : tie.firm !== undefined
                    ? { kind: 'site', id: 'firm:' + tie.firm }
                    : undefined;
              return (
                <button
                  key={i}
                  className="st-tieline"
                  data-late={tie.late === true}
                  disabled={!target}
                  onClick={() => target && select(target)}
                >
                  <span>
                    {tie.town && <i className="st-town">{nameOf(tie.town)}</i>}
                    {tie.text}
                  </span>
                  {target && <ChevronRight />}
                </button>
              );
            })}
          </section>
        );
      })}
      {book.ties.length === 0 && <p>没有欠款、入股、债券或保单。</p>}
    </div>
  );
}

/** Whose shop it is, its money, and how it came to where it is. */
export function FirmMoney({
  firm,
  token,
  town,
  commit,
  select,
  name,
  ...reading
}: Omit<Reading, 'from'> & {
  name: (id: string) => string;
  firm: string;
  token: string;
  town: string;
  commit: number;
  select: (target: Selection | null) => void;
}) {
  const [found, find] = useState<FirmStory>();
  useEffect(() => {
    const abort = new AbortController();
    void readStory(token, town, commit, { firm }, abort.signal)
      .then(find)
      .catch(() => undefined);
    return () => abort.abort();
  }, [firm, token, town, commit]);
  if (found?.book.firm !== firm) return <p>正在翻账…</p>;
  return (
    <>
      <Holders book={found.book} name={name} select={select} />
      <Money book={found.book} select={select} />
      {found.stories.map((story) => (
        <StoryCard key={story.id} story={story} from={found.commit} {...reading} />
      ))}
    </>
  );
}

function Holders({
  book,
  name,
  select,
}: {
  book: FirmBook;
  name: (id: string) => string;
  select: (target: Selection | null) => void;
}) {
  if (book.holders.length < 2) return null;
  return (
    <div className="st-holders">
      <h4>谁的店</h4>
      <div className="st-shares" aria-hidden="true">
        {book.holders.map(({ id, percent }) => (
          <i key={id} style={{ flexGrow: percent }} />
        ))}
      </div>
      {book.holders.map(({ id, percent, runs }) => (
        <button key={id} className="st-tieline" onClick={() => select({ kind: 'person', id })}>
          <span>
            {name(id)} {percent}% · {runs ? '管店' : '只出钱，不管店'}
          </span>
          <ChevronRight />
        </button>
      ))}
    </div>
  );
}
