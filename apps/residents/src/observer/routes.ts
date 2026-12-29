/**
 * What the viewer reads of a civilization, `GET /api/civ/*`: `county` (every town together, and what
 * passes between them), and of one member (`?town=`) its `atlas`, one `day` of a resident or a lot,
 * the `perspectives` of up to three people, and the `story` of the day, a resident or a firm. Committed facts only; nothing is ever written.
 */
import { join } from 'node:path';
import {
  countyMembers,
  createCountyReader,
  createTownObserver,
  type ObservationQuery,
  type TownObserver,
} from '@aivilization/worker/observation';
import { perspectives, validResidentKey } from '../observation/perspectives';
import { storyReader } from '../observation/stories';

export const OBSERVER_PREFIX = '/api/civ/';

export class ObserverRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const invalid = (what: string) => new ObserverRequestError(400, `observer-${what}-invalid`);

function queryOf(params: URLSearchParams): ObservationQuery {
  const whole = (name: string) => {
    const text = params.get(name);
    if (text === null) return undefined;
    if (
      !/^\d+$/.test(text) ||
      !Number.isSafeInteger(Number(text)) ||
      params.getAll(name).length > 1
    )
      throw invalid(`query-${name}`);
    return Number(text);
  };
  const commit = whole('commit');
  const at = whole('at');
  if (commit !== undefined && at !== undefined)
    throw new ObserverRequestError(400, 'observer-query-commit-and-at');
  return { ...(commit === undefined ? {} : { commit }), ...(at === undefined ? {} : { at }) };
}

/** The answers about one civilization; each read of a town is of its records as they stand. */
export function civilizationReader(root: string, keyframeEveryCommits?: number) {
  const county = createCountyReader(root);
  // Every town stays in memory once it was read: reading one again from its first record takes many
  // seconds, and whoever looks at three towns goes to and fro between them.
  const held = new Map<string, TownObserver>();
  const member = (id: string): TownObserver => {
    let observer = held.get(id);
    if (observer === undefined) {
      observer = createTownObserver({
        root: join(root, 'towns', id),
        ...(keyframeEveryCommits === undefined ? {} : { keyframeEveryCommits }),
      });
      held.set(id, observer);
    }
    return observer;
  };
  return { county, member };
}

/** The document at a path; throws `ObserverRequestError` where there is none. */
export function readObserver(
  { county, member }: { county: () => unknown; member: (id: string) => TownObserver },
  url: URL,
): unknown {
  const { searchParams: params } = url;
  const what = url.pathname.slice(OBSERVER_PREFIX.length);
  if (what === 'county') return county();
  if (what !== 'atlas' && what !== 'day' && what !== 'perspectives' && what !== 'story')
    throw new ObserverRequestError(404, 'observer-not-found');
  const id = countyMembers.find((one) => one === params.get('town'));
  if (id === undefined) throw new ObserverRequestError(404, 'county-member-unknown');
  const query = queryOf(params);
  const observer = member(id);
  // A pinned prefix already in memory is immutable: scrubbing does not rescan a live journal.
  if (query.commit === undefined || query.commit > observer.history.revision) observer.refresh();
  if (query.commit !== undefined && query.commit > observer.history.revision)
    throw new ObserverRequestError(400, 'observer-query-commit-out-of-range');
  const { history } = observer;
  const resident = params.get('resident') ?? undefined;
  if (what === 'atlas') {
    const layer = params.get('layer') ?? undefined;
    if (layer !== undefined && layer !== 'homes' && layer !== 'shops' && layer !== 'money')
      throw invalid('atlas-layer');
    return observer.atlas(query, resident, layer);
  }
  const commit =
    query.at === undefined ? (query.commit ?? history.revision) : history.commitAt(query.at);
  if (what === 'perspectives') {
    const ids = params.getAll('resident');
    if (
      ids.length < 1 ||
      ids.length > 3 ||
      new Set(ids).size !== ids.length ||
      !ids.every(validResidentKey)
    )
      throw invalid('perspectives');
    const view = perspectives(history, commit, ids);
    if (!view) throw new ObserverRequestError(404, 'observer-resident-not-found');
    return view;
  }
  if (what === 'story') {
    const firm = params.get('firm') ?? undefined;
    const people = params.getAll('resident');
    if (people.length > 1 || (firm !== undefined && resident !== undefined)) throw invalid('story');
    if (resident !== undefined && !validResidentKey(resident)) throw invalid('story');
    const reader = storyReader(history, commit);
    const told =
      resident !== undefined
        ? reader.resident(resident)
        : firm !== undefined
          ? reader.firm(firm)
          : reader.paper();
    if (told === undefined) throw new ObserverRequestError(404, 'observer-story-not-found');
    return told;
  }
  const subjects = ['resident', 'parcel', 'location'].flatMap((name) => params.getAll(name));
  const parcel = params.get('parcel');
  const location = params.get('location');
  if (subjects.length !== 1 || subjects[0] === '') throw invalid('day-query');
  if (params.get('view') === 'history') {
    if (parcel !== null) return history.lotHistory({ parcel }, commit);
    if (location !== null) return history.lotHistory({ location }, commit);
    throw invalid('day-query');
  }
  const day = Number(params.get('day'));
  if (!Number.isSafeInteger(day) || day < 1 || location !== null) throw invalid('day-query');
  const result = history.day(
    resident === undefined ? { parcel: parcel! } : { resident },
    day,
    commit,
  );
  return params.get('view') === 'steps'
    ? { ...result, entries: undefined, steps: [...new Set(result.entries.map((e) => e.commit))] }
    : result;
}
