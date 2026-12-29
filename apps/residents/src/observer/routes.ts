/**
 * What the viewer reads of one town, `GET /api/civ/*?town=`: its `atlas` at a commit, the `frames` its
 * timeline can stop at, one `day` of a resident or a lot, the `perspectives` of up to three people,
 * and the `story` of the day, a resident or a firm. Committed facts only; nothing is ever written.
 */
import type { ObservationQuery, TownObserver } from '@aivilization/worker/observation';
import { perspectives, validResidentKey } from '../observation/perspectives';
import { storyReader, type Elsewhere } from '../observation/stories';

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

function wholeOf(params: URLSearchParams, name: string): number | undefined {
  const text = params.get(name);
  if (text === null) return undefined;
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || params.getAll(name).length > 1)
    throw invalid(`query-${name}`);
  return Number(text);
}
function queryOf(params: URLSearchParams): ObservationQuery {
  const commit = wholeOf(params, 'commit');
  const at = wholeOf(params, 'at');
  if (commit !== undefined && at !== undefined)
    throw new ObserverRequestError(400, 'observer-query-commit-and-at');
  return { ...(commit === undefined ? {} : { commit }), ...(at === undefined ? {} : { at }) };
}

/** The document at a path of a town; throws `ObserverRequestError` where there is none. */
export function readTown(
  observer: TownObserver,
  url: URL,
  /** What the other towns have of the person a story is asked of (`personOf`). */
  elsewhere: readonly Elsewhere[] = [],
): unknown {
  const { searchParams: params } = url;
  const what = url.pathname.slice(OBSERVER_PREFIX.length);
  const { history } = observer;
  if (what === 'frames') {
    const after = wholeOf(params, 'after');
    return observer.frames(after);
  }
  if (what !== 'atlas' && what !== 'day' && what !== 'perspectives' && what !== 'story')
    throw new ObserverRequestError(404, 'observer-not-found');
  const query = queryOf(params);
  if (query.commit !== undefined && query.commit > history.revision)
    throw new ObserverRequestError(400, 'observer-query-commit-out-of-range');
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
    const person = personOf(url);
    const reader = storyReader(history, commit);
    const told =
      person !== undefined
        ? reader.resident(person, elsewhere)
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

/** The person a story is asked of: the other towns are asked what they have of them first. */
export function personOf(url: URL): string | undefined {
  const { searchParams: params } = url;
  if (url.pathname !== `${OBSERVER_PREFIX}story` || !params.has('resident')) return undefined;
  const people = params.getAll('resident');
  if (people.length > 1 || params.has('firm') || !validResidentKey(people[0]!))
    throw invalid('story');
  return people[0]!;
}

/** When the moment is that a path asks for, for the other towns to be read at it. */
export function momentOf(observer: TownObserver, url: URL): number {
  const { commit, at } = queryOf(url.searchParams);
  const { history } = observer;
  return at ?? history.timeOf(Math.min(commit ?? history.revision, history.revision));
}
