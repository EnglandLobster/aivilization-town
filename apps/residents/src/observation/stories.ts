/**
 * What the page tells of a resident, a firm and a day of the town (`/api/civ/story`): the matters of
 * the observer's index, with what the people in them said to themselves in the very answer that did
 * the thing. Their words come from the trace of that wake, once it is over, and are not touched.
 */
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { timeText, yuanText } from '@aivilization/worker';
import {
  familyOf,
  foldRows,
  isTrade,
  moneyBooks,
  observerDayLengthMs,
  residentStanding,
  type FirmStory,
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
  function wordsOf(row: StoryRow): readonly StoryWords[] {
    const { by, turn, named = [] } = row;
    if (by === undefined || turn === undefined || named.length === 0) return [];
    if (!index.wasOver(turn, commit)) return [];
    for (const said of wakeOf(root, by, turn))
      for (const { args, output } of said.calls)
        if (named.every((word) => args.includes(word) || output.includes(word))) {
          let purpose = '';
          try {
            purpose = text(record(JSON.parse(args)).purpose);
          } catch {
            // Arguments nobody can read say nothing.
          }
          return [
            ...(purpose === '' ? [] : [{ who: by, how: '借钱时写的用途', text: purpose }]),
            ...(said.text === '' ? [] : [{ who: by, how: '当时对自己说', text: said.text }]),
          ];
        }
    return [];
  }
  const stepsOf = (rows: readonly StoryRow[]): readonly StoryStep[] =>
    foldRows(rows).map((row) => {
      const { commit: when, at: hour, kind, text: line, people, times } = row;
      const words = [...(row.words ?? []), ...wordsOf(row)];
      return {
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
    const all = new Map(index.read(commit).map((one) => [one.id, one]));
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
  const told = (matter: Matter): TownStory => {
    const { id, title, tie, firm, rows } = matter;
    const now = standing(matter);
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
  const lastFirst = (a: Matter, b: Matter) => b.rows.at(-1)!.commit - a.rows.at(-1)!.commit;

  function resident(id: string): ResidentStory | undefined {
    const agent = world.agents[id];
    if (!name.isPerson(id)) return undefined;
    // Whoever died or moved away has no notebook here any more, and still had a life.
    const lens = perspectives(history, commit, [id])?.residents[0];
    const stood =
      agent === undefined
        ? undefined
        : residentStanding(
            state,
            manifest,
            id,
            manifest.worldPolicies as Parameters<typeof residentStanding>[3],
          );
    const firms = Object.values(world.enterprises).filter(
      ({ ownerAgentId, ownership, status }) =>
        ownerAgentId === id && ownership !== 'state-owned' && status !== 'closed',
    );
    const mine = ({ id: matter, rows, firm }: Matter): boolean => {
      if (!rows.some(({ people }) => people.includes(id))) return false;
      if (firm === undefined) return !matter.startsWith('trade:') || matter.includes(`:${id}:`);
      const held = world.enterprises[firm];
      return held?.ownerAgentId === id || (held?.ownershipShares?.[id] ?? 0) > 0;
    };
    // A habit runs without a wake of its own and leaves no trace: its closing is not their word.
    const said = index
      .closings(id, commit)
      .slice(0, CLOSINGS_BACK)
      .find(({ turn }) => wakeOf(root, id, turn).length > 0);
    const reminders = new Set(Object.values(state.reminders).map((one) => one.text));
    const life = index.life(id, commit, state);
    const opening = history.stateAt(0);
    const founder =
      opening.world.agents[id] !== undefined
        ? [
            {
              commit: 0,
              at: opening.world.clock.now,
              kind: 'home' as const,
              text: ['开镇时就住在镇上', openingJob(opening, id)].filter(Boolean).join('，'),
              people: [id],
            },
          ]
        : [];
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
        ...firms.map(({ enterpriseId }) => `开着${name(enterpriseId)}`),
        ...(stood?.residence == null ? [] : [`住${stood.residence.name}`]),
      ],
      family: familyOf(state, id).map((one) => ({
        id: one.id,
        name: name(one.id),
        how: one.relation,
      })),
      mind: {
        ...(said === undefined ? {} : { said: { at: said.at, text: said.text } }),
        ...(lens?.notedAt === undefined ? {} : { notedAt: lens.notedAt }),
        worries: (lens?.worries ?? []).filter((one) => !reminders.has(one)).map(unmarked),
      },
      next: books.ahead(id),
      money: books.book(id),
      firms: firms.flatMap(({ enterpriseId }) => books.firmBook(enterpriseId) ?? []),
      life: [...founder, ...stepsOf(life)],
      stories: matters()
        .filter(
          (one) =>
            mine(one) && (goesOn(one) || one.firm !== undefined || one.id.startsWith('loan:')),
        )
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
  return { resident, firm, paper, told };
}
