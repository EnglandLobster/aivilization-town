/**
 * What the page tells of a resident, a firm and a day of the town (`/api/civ/story`): the matters of
 * the observer's index, with what the people in them said to themselves in the very answer that did
 * the thing. Their words come from the trace of that wake, once it is over, and are not touched.
 */
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { timeText, yuanText } from '@aivilization/worker';
import {
  closingOf,
  familyOf,
  isResidentPresent,
  foldRows,
  isTrade,
  moneyBooks,
  observerDayLengthMs,
  residentStanding,
  type FirmBook,
  type FirmStory,
  type MoneyBook,
  type Matter,
  type ResidentStory,
  type StoryRow,
  type StoryStep,
  type StoryWords,
  type TownObserver,
  type TownStories,
  type TownStory,
} from '@aivilization/worker/observation';
import { perspectives, residentDirectory } from './perspectives';

type History = TownObserver['history'];
type Said = {
  readonly text: string;
  readonly calls: readonly { readonly args: string; readonly output: string }[];
};

const TODAY_AT_MOST = 6;
const ALIKE_AT_MOST = 2;
const CLOSINGS_BACK = 60;
/** Looking something up does nothing: what was said over it is no word on the deed. */
const LOOKING = new Set(['query_table', 'recall_memory']);
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
/** The marks of a resident's own notebook say nothing here. */
const unmarked = (line: string) =>
  line
    .replace(/\s*\[[^\]]*\]/gu, '')
    .replace(/（来源：?）/gu, '')
    .trim();

/** A trace is written once and whole, so what was read of it stays. */
const traces = new Map<string, readonly Said[]>();
const TRACES_KEPT = 2_000;
function wakeOf(root: string, id: string, turn: string): readonly Said[] {
  const directory = residentDirectory(root, id);
  if (directory === undefined || !/^turn-[\p{L}\p{N}_.:-]+$/u.test(turn)) return [];
  const path = join(directory, `${turn}.json`);
  const kept = traces.get(path);
  if (kept !== undefined) return kept;
  if (lstatSync(path, { throwIfNoEntry: false })?.isFile() !== true) return [];
  let messages: Record<string, unknown>[];
  try {
    messages = list(record(JSON.parse(readFileSync(path, 'utf8'))).messages);
  } catch {
    return [];
  }
  const answers = new Map(
    messages
      .filter((one) => one.role === 'tool' && one.ok === true)
      .map((one) => [one.callId, one]),
  );
  const said = messages
    .filter((one) => one.role === 'assistant')
    .map((one) => ({
      text: text(one.content),
      calls: list(one.toolCalls).flatMap((call) => {
        const answer = answers.get(call.id);
        return answer === undefined || LOOKING.has(text(call.name))
          ? []
          : [{ args: text(call.arguments), output: text(answer.output) }];
      }),
    }));
  if (traces.size >= TRACES_KEPT) traces.clear();
  traces.set(path, said);
  return said;
}

/** What a town's records and books have of one person, wherever they live: plain data. */
export type PersonPart = {
  readonly matters: readonly (Matter & { readonly now?: string })[];
  readonly life: readonly StoryRow[];
  readonly said?: { readonly at: number; readonly text: string };
  readonly notedAt?: number;
  readonly worries: readonly string[];
  readonly next: ResidentStory['next'];
  readonly book: MoneyBook;
  readonly firms: readonly FirmBook[];
  /** Whether they are in that town at the moment. */
  readonly here: boolean;
};
export type Elsewhere = { readonly town: string; readonly part: PersonPart };

/** Two lists in their own order as one, by when things happened. */
function together(own: readonly StoryRow[], others: readonly StoryRow[]): StoryRow[] {
  const rows: StoryRow[] = [];
  let i = 0;
  for (const row of own) {
    while (i < others.length && others[i]!.at < row.at) rows.push(others[i++]!);
    rows.push(row);
  }
  return [...rows, ...others.slice(i)];
}

export function storyReader(history: History, commit: number) {
  const state = commit === history.revision ? history.currentState : history.stateAt(commit);
  const { manifest, stories: index, root } = history;
  const { world } = state;
  const at = world.clock.now;
  const dayMs = observerDayLengthMs(manifest);
  const books = moneyBooks(state, manifest, dayMs);
  const { name } = books;
  /** The day it is, and at midnight the one that has just ended. */
  const today = Math.floor(Math.max(0, at - 1) / dayMs);
  const frame = { commit, at };

  /** What whoever did it said in the same answer, and what they wrote it was for. */
  /** A row's words are written down only at the end of the wake something was done in. */
  const early = new Map<StoryRow, StoryRow>();
  const readable = (row: StoryRow): StoryRow => {
    const { turn, by, ...rest } = row;
    if (turn === undefined || by === undefined) return row;
    if (history.wakes.closed(by, commit).some((one) => one.turn === turn)) return row;
    // One and the same row of several matters stays one.
    const wordless = early.get(row) ?? { ...rest, by };
    early.set(row, wordless);
    return wordless;
  };
  const spoken = (row: StoryRow): StoryRow =>
    row.by === undefined ? row : { ...row, speaker: name(row.by) };
  function wordsOf(row: StoryRow): readonly StoryWords[] {
    const { by, turn, named = [] } = row;
    const speaker = row.speaker ?? name(by ?? '');
    if (by === undefined || turn === undefined || named.length === 0) return [];
    for (const said of wakeOf(
      row.town === undefined ? root : join(dirname(root), row.town),
      by,
      turn,
    ))
      for (const { args, output } of said.calls)
        if (named.every((word) => args.includes(word) || output.includes(word))) {
          let purpose = '';
          try {
            purpose = text(record(JSON.parse(args)).purpose);
          } catch {
            // Arguments nobody can read say nothing.
          }
          return [
            ...(purpose === '' ? [] : [{ who: speaker, how: '借钱时写的用途', text: purpose }]),
            ...(said.text === '' ? [] : [{ who: speaker, how: '当时对自己说', text: said.text }]),
          ];
        }
    return [];
  }
  const stepsOf = (rows: readonly StoryRow[]): readonly StoryStep[] =>
    foldRows(rows).map((row) => {
      const { commit: when, at: hour, kind, text: line, people, times, town } = row;
      const words = [...(row.words ?? []), ...wordsOf(row)];
      return {
        ...(town === undefined ? {} : { town }),
        commit: when,
        at: hour,
        kind,
        text: line,
        people,
        ...(words.length === 0 ? {} : { words }),
        ...(times === undefined ? {} : { times }),
      };
    });

  /**
   * A loan somebody took is told with a firm of theirs where their own words say so: they named the
   * firm when they borrowed, or that loan when they put money into the firm.
   */
  let known: readonly Matter[] | undefined;
  const matters = (): readonly Matter[] => {
    if (known !== undefined) return known;
    const all = new Map(
      index.read(commit).map((one) => [one.id, { ...one, rows: one.rows.map(readable) }]),
    );
    for (const loan of [...all.values()].filter(({ id }) => id.startsWith('loan:'))) {
      const [taken] = loan.rows;
      const said =
        taken === undefined
          ? ''
          : wordsOf(taken)
              .map((one) => one.text)
              .join('\n');
      const sum = taken?.named?.[1];
      const into =
        [...all.values()].find(
          ({ firm, rows }) =>
            firm !== undefined &&
            rows.some(
              (row) =>
                row.by !== undefined &&
                row.by === taken?.by &&
                row.commit >= taken.commit &&
                row.named?.[0] === firm &&
                wordsOf(row).some(
                  (one) =>
                    /贷|借|loan/iu.test(one.text) && one.text.replace(/,/gu, '').includes(sum!),
                ),
            ),
        ) ??
        [...all.values()].find(({ firm }) => {
          const own = firm === undefined ? undefined : world.enterprises[firm];
          return own !== undefined && own.ownerAgentId === taken?.by && said.includes(own.name);
        });
      if (into === undefined) continue;
      all.delete(loan.id);
      all.set(into.id, {
        ...into,
        tie: `${into.tie}，和店主自己说明为它借的钱`,
        rows: [...into.rows, ...loan.rows].sort((a, b) => a.commit - b.commit),
      });
    }
    return (known = [...all.values()]);
  };

  function standing({ id }: Matter): string | undefined {
    const [kind, ref = ''] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
    if (kind === 'loan') return books.leftOfLoan(ref);
    if (kind === 'firm') {
      const firm = world.enterprises[ref];
      return firm === undefined || firm.status === 'closed'
        ? undefined
        : `账上现金 ${yuanText(Math.floor(firm.balance))}`;
    }
    if (kind === 'trade') {
      const [person = '', good = ''] = [
        ref.slice(0, ref.indexOf(':')),
        ref.slice(ref.indexOf(':') + 1),
      ];
      const left = world.agents[person]?.inventory[good] ?? 0;
      return left > 0 ? `身边还有 ${Number(left.toFixed(2))} 份` : undefined;
    }
    if (kind === 'deal') {
      const next = Object.values(state.agreements?.obligations ?? {})
        .filter((one) => one.source.id === ref && one.status === 'open')
        .sort((a, b) => a.dueAt - b.dueAt)[0];
      return next === undefined || next.content.kind === 'wages'
        ? undefined
        : `${next.dueAt <= at ? '还没办，说好' : '下一次在'} ${timeText(next.dueAt, dayMs)}`;
    }
    return undefined;
  }
  const told = (matter: Matter & { readonly now?: string }): TownStory => {
    const { id, title, tie, firm, rows, now = standing(matter) } = matter;
    return {
      id,
      title,
      tie,
      ...(firm === undefined ? {} : { firm }),
      people: [...new Set(rows.flatMap(({ people }) => people))],
      steps: withoutRepeats(stepsOf(rows)),
      ...(now === undefined ? {} : { now }),
    };
  };
  /** An answer that says over again what was offered says only that. */
  const withoutRepeats = (steps: readonly StoryStep[]): readonly StoryStep[] =>
    steps.map((step, i) => {
      const terms = step.text.indexOf('：');
      return terms > 0 && steps[i - 1]?.text.endsWith(step.text.slice(terms)) === true
        ? { ...step, text: step.text.slice(0, terms) }
        : step;
    });
  const troubled = ({ rows }: Matter) => rows.some(({ kind }) => kind === 'trouble');
  /** More than signed and kept: there is something to follow. */
  const goesOn = (matter: Matter): boolean => {
    const { id, rows } = matter;
    if (id.startsWith('trade:')) return isTrade(matter);
    if (matter.routine === true) return troubled(matter);
    if (id.startsWith('act:')) return rows.some(({ life }) => life === true);
    // Money lent between people is told from the day it is lent.
    const lent = rows.some(({ kind, life }) => kind === 'deal' && life === true);
    return lent || troubled(matter) || foldRows(rows).length >= 3;
  };
  const lastFirst = (a: Matter, b: Matter) => {
    const [x, y] = [a.rows.at(-1)!, b.rows.at(-1)!];
    return y.at - x.at || y.commit - x.commit;
  };

  /** What this town has of somebody, for the page of whichever town it is asked. */
  function part(id: string): PersonPart | undefined {
    if (!name.isPerson(id)) return undefined;
    // Whoever died or moved away has no notebook here any more, and still had a life.
    const lens = perspectives(history, commit, [id])?.residents[0];
    const mine = ({ id: matter, rows, firm }: Matter): boolean => {
      if (!rows.some(({ people }) => people.includes(id))) return false;
      if (firm === undefined) return !matter.startsWith('trade:') || matter.includes(`:${id}:`);
      const held = world.enterprises[firm];
      return held?.ownerAgentId === id || (held?.ownershipShares?.[id] ?? 0) > 0;
    };
    // A habit runs without a wake of its own and leaves no trace: its closing is not their word.
    const closing = history.wakes
      .closed(id, commit)
      .slice(-CLOSINGS_BACK)
      .reverse()
      .find(({ turn }) => wakeOf(root, id, turn).length > 0);
    const text = closing && closingOf(history.commitOf(closing.commit), closing.turn)?.summary;
    const reminders = new Set(Object.values(state.reminders).map((one) => one.text));
    const opening = history.stateAt(0);
    const founder: readonly StoryRow[] =
      opening.world.agents[id] === undefined || !isResidentPresent(opening.world, id)
        ? []
        : [
            {
              commit: 0,
              at: opening.world.clock.now,
              kind: 'home',
              text: ['开镇时就住在镇上', openingJob(opening, id)].filter(Boolean).join('，'),
              people: [id],
            },
          ];
    return {
      matters: matters()
        .filter(mine)
        .map((matter) => {
          const now = standing(matter);
          const rows = matter.rows.map(spoken);
          return now === undefined ? { ...matter, rows } : { ...matter, rows, now };
        }),
      life: [...founder, ...index.life(id, commit, state).map(readable).map(spoken)],
      ...(closing === undefined || !text ? {} : { said: { at: closing.at, text } }),
      ...(lens?.notedAt === undefined ? {} : { notedAt: lens.notedAt }),
      worries: (lens?.worries ?? []).filter((one) => !reminders.has(one)).map(unmarked),
      next: books.ahead(id),
      book: books.book(id),
      firms: Object.values(world.enterprises)
        .filter(
          ({ ownerAgentId, ownership, status }) =>
            ownerAgentId === id && ownership !== 'state-owned' && status !== 'closed',
        )
        .flatMap(({ enterpriseId }) => books.firmBook(enterpriseId) ?? []),
      here: world.agents[id] !== undefined && isResidentPresent(world, id),
    };
  }

  /**
   * Somebody as this town's page tells them, with what the other towns' records have of them: whoever
   * is party to a matter is told of it wherever it was written down.
   */
  function resident(id: string, elsewhere: readonly Elsewhere[] = []): ResidentStory | undefined {
    const own = part(id);
    if (own === undefined) return undefined;
    const stood =
      world.agents[id] === undefined
        ? undefined
        : residentStanding(
            state,
            manifest,
            id,
            manifest.worldPolicies as Parameters<typeof residentStanding>[3],
          );
    const of = (town: string, rows: readonly StoryRow[]) => rows.map((row) => ({ ...row, town }));
    const all = new Map(own.matters.map((one) => [one.id, one]));
    let life = own.life;
    for (const { town, part: theirs } of elsewhere) {
      for (const matter of theirs.matters) {
        const mine = all.get(matter.id);
        const rows = of(town, matter.rows);
        all.set(
          matter.id,
          mine === undefined
            ? { ...matter, rows }
            : { ...matter, ...mine, rows: together(mine.rows, rows) },
        );
      }
      // A journey is written down at both its ends; this town's records have theirs.
      life = together(
        life,
        of(
          town,
          theirs.life.filter(({ kind }) => kind !== 'road'),
        ),
      );
    }
    const parts = [own, ...elsewhere.map((one) => one.part)];
    const latest = <T>(of: (part: PersonPart) => T | undefined, when: (one: T) => number) =>
      parts
        .flatMap((one) => of(one) ?? [])
        .reduce<
          T | undefined
        >((last, one) => (last === undefined || when(one) > when(last) ? one : last), undefined);
    const said = latest(
      (one) => one.said,
      ({ at: when }) => when,
    );
    const noted =
      latest(
        (one) => (one.notedAt === undefined ? undefined : one),
        (one) => one.notedAt!,
      ) ?? own;
    const present = own.here ? own : (elsewhere.find((one) => one.part.here)?.part ?? own);
    return {
      schema: 'resident-story-v1',
      ...frame,
      resident: id,
      name: name(id),
      who: [
        ...(stood?.life === undefined ? [] : [`${stood.life.ageYears} 岁`]),
        ...(stood?.job === undefined || stood.job === null
          ? []
          : [
              `${stood.job.employer === undefined ? '' : `在${name(stood.job.employer.id)}`}做${stood.job.occupation}`,
            ]),
        ...parts.flatMap(({ firms }) => firms.map((firm) => `开着「${firm.name}」`)),
        ...(stood?.residence == null ? [] : [`住${stood.residence.name}`]),
      ],
      family: familyOf(state, id).map((one) => ({
        id: one.id,
        name: name(one.id),
        how: one.relation,
      })),
      mind: {
        ...(said === undefined ? {} : { said }),
        worries: noted.worries,
        ...(noted.notedAt === undefined ? {} : { notedAt: noted.notedAt }),
      },
      next: parts.flatMap(({ next }) => next).sort((a, b) => a.at - b.at),
      money: {
        ...own.book,
        cash: present.book.cash,
        ties: [
          ...own.book.ties,
          ...elsewhere.flatMap(({ town, part: { book } }) =>
            book.ties.map((tie) => ({ ...tie, town })),
          ),
        ],
        dueSoon: parts.reduce((sum, { book }) => sum + book.dueSoon, 0),
      },
      firms: [
        ...own.firms,
        ...elsewhere.flatMap(({ town, part: { firms } }) =>
          firms.map((firm) => ({ ...firm, town })),
        ),
      ],
      life: stepsOf(life),
      stories: [...all.values()]
        .filter((one) => goesOn(one) || one.firm !== undefined || one.id.startsWith('loan:'))
        .sort(lastFirst)
        .map(told),
    };
  }
  function openingJob(opening: typeof state, id: string): string {
    const firm = Object.values(opening.world.enterprises).find((one) =>
      (one.employeeAgentIds as readonly string[]).includes(id),
    );
    const owned = Object.values(opening.world.enterprises).find((one) => one.ownerAgentId === id);
    const job = opening.world.agents[id]?.job;
    if (owned !== undefined)
      return `${owned.ownership === 'state-owned' ? '管着' : '开着'}${name(owned.enterpriseId)}`;
    return job ? `${firm === undefined ? '' : `在${name(firm.enterpriseId)}`}做${job}` : '';
  }

  function firm(id: string): FirmStory | undefined {
    const book = books.firmBook(id);
    if (book === undefined) return undefined;
    return {
      schema: 'firm-story-v1',
      ...frame,
      book,
      stories: matters()
        .filter((one) => one.id === `firm:${id}`)
        .map(told),
    };
  }

  /** The matters something happened in today, those with more to follow first. */
  function paper(): TownStories {
    const now = (matter: Matter) => matter.rows.filter((row) => row.at > today * dayMs);
    /** What went wrong today first, a bargain between two before a shop's whole book, then the longer. */
    const weight = (matter: Matter) => {
      const days = new Set(matter.rows.map((row) => Math.floor(row.at / dayMs))).size;
      return (
        (now(matter).some(({ kind }) => kind === 'trouble') ? 20 : 0) +
        (troubled(matter) ? 5 : 0) +
        (matter.firm === undefined ? 8 : 0) +
        Math.min(6, foldRows(matter.rows).length) +
        days
      );
    };
    const chosen: Matter[] = [];
    const seen = new Set<StoryRow>();
    const ofKind = new Map<string, number>();
    for (const one of matters()
      .filter((matter) => now(matter).length > 0 && goesOn(matter))
      .sort((a, b) => weight(b) - weight(a) || lastFirst(a, b))) {
      const kind = one.id.slice(0, one.id.indexOf(':'));
      const fresh = now(one).filter((row) => !seen.has(row));
      if (chosen.length >= TODAY_AT_MOST) break;
      if (fresh.length === 0 || (ofKind.get(kind) ?? 0) >= ALIKE_AT_MOST) continue;
      chosen.push(one);
      ofKind.set(kind, (ofKind.get(kind) ?? 0) + 1);
      for (const row of now(one)) seen.add(row);
    }
    const short = Object.values(world.enterprises)
      .filter(({ ownership, status }) => ownership !== 'state-owned' && status === 'active')
      .flatMap(({ enterpriseId }) => books.firmBook(enterpriseId) ?? [])
      .filter(({ cash, dueSoon }) => dueSoon > cash)
      .sort((a, b) => a.cash - a.dueSoon - (b.cash - b.dueSoon));
    return {
      schema: 'town-stories-v1',
      ...frame,
      stories: chosen.map(told),
      short,
    };
  }
  return { part, resident, firm, paper, told };
}
