import type {
  AtlasDay,
  AtlasEntry,
  AtlasStreet,
  FirmStory,
  ResidentStory,
  AtlasFrames,
  AtlasPicture,
  TownReading,
  TownStories,
} from '@aivilization/observability';
import { assertDocumentQuotes } from '../logic/card';

export async function readAtlas(
  token: string,
  commit: number | null,
  resident: string | undefined,
  signal: AbortSignal,
  town: string,
  layer?: AtlasStreet['layer'],
): Promise<AtlasPicture> {
  const params = new URLSearchParams();
  if (commit !== null) params.set('commit', String(commit));
  if (resident) params.set('resident', resident);
  params.set('town', town);
  if (layer) params.set('layer', layer);
  const response = await fetch('/api/civ/atlas?' + params.toString(), {
    method: 'GET',
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok)
    throw new Error(
      [401, 403].includes(response.status)
        ? '观察凭据无效，请重新连接。'
        : '读取失败 · HTTP ' + response.status,
    );
  const data: unknown = await response.json();
  return parseAtlas(data, commit, resident, layer);
}

/** The moments of a town's timeline after a commit, or all of them. */
export async function readFrames(
  token: string,
  town: string,
  after: number | undefined,
  signal: AbortSignal,
): Promise<AtlasFrames> {
  const params = new URLSearchParams({ town });
  if (after !== undefined) params.set('after', String(after));
  const response = await fetch('/api/civ/frames?' + params.toString(), {
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok)
    throw new Error(
      [401, 403].includes(response.status)
        ? '观察凭据无效，请重新连接。'
        : '读取失败 · HTTP ' + response.status,
    );
  return (await response.json()) as AtlasFrames;
}

/** How far each town's records are read. */
export async function readReading(token: string, signal: AbortSignal) {
  const response = await fetch('/api/civ/reading', {
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw new Error('读取失败 · HTTP ' + response.status);
  return (await response.json()) as TownReading[];
}

export function parseAtlas(
  input: unknown,
  commit: number | null,
  resident?: string,
  layer?: AtlasStreet['layer'],
): AtlasPicture {
  const data = input as AtlasPicture;
  if (
    !data ||
    !data.overview?.trades ||
    !data.overview.enterprises ||
    !Number.isSafeInteger(data.at) ||
    !Number.isSafeInteger(data.commit) ||
    data.schema !== 'town-atlas-v1' ||
    !Array.isArray(data.foundingLocations) ||
    !Array.isArray(data.people) ||
    !Array.isArray(data.sites) ||
    data.people.some(
      (p: AtlasPicture['people'][number]) => typeof p?.residentId !== 'string' || !p.activity,
    ) ||
    data.sites.some(
      (s: AtlasPicture['sites'][number]) =>
        typeof s?.id !== 'string' ||
        !Number.isSafeInteger(s.slot) ||
        s.slot < 0 ||
        !Array.isArray(s.firms),
    ) ||
    (commit !== null && data.commit !== commit)
  )
    throw new Error('地图数据与请求的版本或提交不符。');
  const street = data.street;
  if (
    (layer && !street) ||
    (street &&
      (street.schema !== 'atlas-street-v1' ||
        street.layer !== layer ||
        !Number.isSafeInteger(street.day) ||
        [...(street.flows ?? []), ...(street.trades ?? [])].some((f) =>
          f.refs.some((r) => r.commit > data.commit),
        ) ||
        (street.homes ?? []).some((h) =>
          h.occupants.some((o) => o.since && o.since.commit > data.commit),
        )))
  )
    throw Error('街区图层与回放时刻不符。');
  if (data.activityDay) {
    const d = data.activityDay;
    if (
      d.schema !== 'atlas-day-v1' ||
      d.commit !== data.commit ||
      d.at !== data.at ||
      !('resident' in d.subject) ||
      d.subject.resident !== resident ||
      !Number.isSafeInteger(d.dayLengthMs) ||
      d.dayLengthMs < 1 ||
      d.day !== Math.floor(data.at / d.dayLengthMs) + 1 ||
      (d.previousCommit !== undefined &&
        (!Number.isSafeInteger(d.previousCommit) || d.previousCommit >= data.commit)) ||
      !Array.isArray(d.entries) ||
      d.entries.some(
        (e: AtlasEntry) =>
          !Number.isSafeInteger(e.commit) ||
          !Number.isSafeInteger(e.at) ||
          Math.floor(e.at / d.dayLengthMs) + 1 !== d.day ||
          e.commit > data.commit ||
          e.at > data.at ||
          (e.resident !== resident && e.other !== resident),
      )
    )
      throw Error('时间带与居民或回放时刻不符。');
  }
  if (data.resident) {
    if (
      data.resident.residentId !== resident ||
      data.resident.day.quotes.some((q) => q.authorId !== resident)
    )
      throw new Error('居民身份与日记不符。');
    assertDocumentQuotes([data.resident]);
  }
  return data;
}

/** Explicit playback asks only for stop numbers up to the pinned day end. */
export async function readSteps(
  token: string,
  resident: string,
  day: number,
  commit: number,
  signal: AbortSignal,
  town: string,
) {
  const params = new URLSearchParams({
    resident,
    day: String(day),
    commit: String(commit),
    view: 'steps',
  });
  params.set('town', town);
  const response = await fetch('/api/civ/day?' + params.toString(), {
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw Error('无法读取回放节点');
  const data = (await response.json()) as { steps: number[]; commit: number };
  if (
    data.commit !== commit ||
    !Array.isArray(data.steps) ||
    data.steps.some(
      (n, i) => !Number.isSafeInteger(n) || n < 1 || n > commit || n <= (data.steps[i - 1] ?? 0),
    )
  )
    throw Error('回放节点与提交不符');
  return data.steps;
}

/** A parcel's records, or an address's milestones, up to the pinned commit across days. */
export async function readLot(
  token: string,
  subject: { readonly parcel: string } | { readonly location: string },
  day: number,
  commit: number,
  signal: AbortSignal,
  town: string,
): Promise<AtlasDay> {
  const params = new URLSearchParams({
    ...subject,
    day: String(day),
    commit: String(commit),
    view: 'history',
  });
  params.set('town', town);
  const response = await fetch('/api/civ/day?' + params.toString(), {
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw Error('无法读取地块记录');
  const data = (await response.json()) as AtlasDay;
  const list: unknown = data.entries;
  if (
    data.schema !== 'atlas-day-v1' ||
    data.span !== 'history' ||
    data.commit !== commit ||
    JSON.stringify(data.subject) !== JSON.stringify(subject) ||
    !Array.isArray(list) ||
    (list as AtlasEntry[]).some(
      (e, i, all) => e.commit > commit || e.commit < (all[i - 1]?.commit ?? 0),
    )
  )
    throw Error('地块记录与提交不符');
  return data;
}

/** The matters of the day, of a resident, or of a firm, up to the pinned commit. */
export async function readStory<T extends { resident: string } | { firm: string } | undefined>(
  token: string,
  town: string,
  commit: number,
  whose: T,
  signal: AbortSignal,
): Promise<
  T extends { resident: string }
    ? ResidentStory
    : T extends { firm: string }
      ? FirmStory
      : TownStories
> {
  const params = new URLSearchParams({ town, commit: String(commit), ...whose });
  const response = await fetch('/api/civ/story?' + params.toString(), {
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw Error('读不到这一刻的故事');
  const data = (await response.json()) as ResidentStory | FirmStory | TownStories;
  const told = [
    ...(data.schema === 'resident-story-v1' ? data.life : []),
    ...data.stories.flatMap(({ steps }) => steps),
  ];
  if (
    data.commit !== commit ||
    told.some((step) => step.town === undefined && step.commit > commit)
  )
    throw Error('故事与所看的时刻不符');
  return data as Awaited<ReturnType<typeof readStory<T>>>;
}

import type { TownPerspectives } from '@aivilization/observability';
export async function readPerspectives(
  token: string,
  commit: number,
  ids: string[],
  signal: AbortSignal,
  town: string,
) {
  const params = new URLSearchParams({ commit: String(commit) });
  params.set('town', town);
  for (const id of ids) params.append('resident', id);
  const res = await fetch('/api/civ/perspectives?' + params.toString(), {
    method: 'GET',
    headers: { authorization: 'Bearer ' + token },
    cache: 'no-store',
    signal,
  });
  if (!res.ok) throw Error('暂时读不到这个时刻的手记 · HTTP ' + res.status);
  return parsePerspectives(await res.json(), commit, ids);
}
export function parsePerspectives(input: unknown, commit: number, ids: string[]) {
  const v = input as TownPerspectives;
  if (
    v?.schema !== 'town-perspectives-v1' ||
    v.commit !== commit ||
    !Number.isSafeInteger(v.at) ||
    !Array.isArray(v.residents) ||
    v.residents.length !== ids.length ||
    [
      ...v.facts,
      ...v.residents.flatMap((r) => [
        ...r.notes,
        ...r.evidence,
        ...r.wakes,
        ...r.wakes.flatMap((w) => w.lines),
      ]),
    ].some((row) => !Number.isSafeInteger(row.commit) || row.commit > commit || row.at > v.at) ||
    v.residents.some((r, i) => r.id !== ids[i])
  )
    throw Error('手记与所选居民或时刻不符。');
  return v;
}
