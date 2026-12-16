import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, History } from 'lucide-react';
import type { AtlasDay, AtlasEntry, TownAtlas } from '@aivilization/observability';
import { simClock } from '../logic/format';
import type { Chronicle } from './chronicle';
import { lotLabel } from './street';

export type LotSubject = { readonly parcel: string } | { readonly location: string };
/** Reads up to the loaded replay's last commit; rows after the shown moment are marked. */
export type LotReader = (
  subject: LotSubject,
  head: number,
  signal: AbortSignal,
) => Promise<AtlasDay>;

/** What happened to this lot itself. Passing visits and orders are summed per day. */
const MILESTONE = new Set<AtlasEntry['kind']>([
  'grant',
  'permit',
  'build',
  'complete',
  'move',
  'open',
  'naturalize',
  'enterTown',
  'birth',
]);

/** Residents whose recorded move-ins at these addresses are not followed by a move-out. */
export function residentsByRecord(entries: readonly AtlasEntry[], here: ReadonlySet<string>) {
  const living = new Map<string, AtlasEntry>();
  for (const e of entries) {
    if (!e.resident) continue;
    const into =
      (e.kind === 'move' || e.kind === 'naturalize' || e.kind === 'enterTown') &&
      e.location !== undefined &&
      here.has(e.location);
    if (into) living.set(e.resident, e);
    else if (e.kind === 'move' && e.from && here.has(e.from)) living.delete(e.resident);
    else if (e.kind === 'move' && living.has(e.resident)) living.delete(e.resident);
  }
  return [...living.values()];
}

export function LotHistory({
  subject,
  data,
  news,
  read,
  head,
  jump,
  visit,
}: {
  subject: LotSubject;
  head: number;
  data: TownAtlas;
  news: Chronicle;
  read: LotReader;
  /** Move the whole map to a commit, keeping this lot selected. */
  jump: (commit: number) => void;
  visit: (resident: string, commit: number) => void;
}) {
  const [doc, setDoc] = useState<AtlasDay>();
  const [error, setError] = useState('');
  const key = JSON.stringify(subject);
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    read(JSON.parse(key) as LotSubject, head, abort.signal)
      .then((d) => {
        if (!abort.signal.aborted) setDoc(d);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('读取这块地的记录失败。');
      });
    return () => abort.abort();
  }, [key, read, head]);
  const places = useMemo(() => {
    const ids = new Set<string>();
    if ('location' in subject) ids.add(subject.location);
    for (const e of doc?.entries ?? [])
      if (e.kind === 'complete' && e.location) ids.add(e.location);
    return ids;
  }, [doc, subject]);
  if (error) return <p role="alert">{error}</p>;
  if (!doc) return <p>正在读取这块地的记录…</p>;
  const milestones = doc.entries.filter((e) => MILESTONE.has(e.kind));
  const others = new Map<number, { visits: number; trades: number }>();
  for (const e of doc.entries) {
    if (MILESTONE.has(e.kind)) continue;
    const day = simClock(e.at).day + 1;
    const row = others.get(day) ?? { visits: 0, trades: 0 };
    if (e.kind === 'arrive') row.visits++;
    if (e.kind === 'buy' || e.kind === 'sell') row.trades++;
    others.set(day, row);
  }
  const position = milestones.filter((e) => e.commit <= data.commit).length - 1;
  const here = (location?: string) => !!location && places.has(location);
  const place = (id: string) =>
    data.sites.find((s) => s.locationId === id && s.id.startsWith('place:'))?.name ?? id;
  const living = residentsByRecord(
    doc.entries.filter((e) => e.commit <= data.commit),
    places,
  );
  const go = (i: number) => {
    const e = milestones[Math.max(0, Math.min(milestones.length - 1, i))];
    if (e) jump(e.commit);
  };
  const days = [...new Set(milestones.map((e) => simClock(e.at).day + 1))];
  return (
    <section className="at-lot">
      <h3>
        <History />
        前后经历 · {milestones.length} 件事
      </h3>
      {milestones.length > 1 && (
        <div className="at-lot-scrub">
          <button aria-label="上一件事" disabled={position <= 0} onClick={() => go(position - 1)}>
            <ChevronLeft />
          </button>
          <input
            type="range"
            aria-label="这块地的经历"
            min={0}
            max={milestones.length - 1}
            step={1}
            value={Math.max(0, position)}
            onChange={(e) => go(+e.target.value)}
          />
          <button
            aria-label="下一件事"
            disabled={position >= milestones.length - 1}
            onClick={() => go(position + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
      <p className="at-lot-now">
        {position < 0
          ? '此刻还没有这块地的记录。'
          : '此刻停在第 ' + (position + 1) + ' 件：' + lotLabel(milestones[position]!, place, here)}
        {living.length
          ? ' · 按搬入记录住着 ' + living.map((e) => news.name(e.resident!)).join('、')
          : places.size
            ? ' · 未见搬入'
            : ''}
      </p>
      {!milestones.length && <p>这里没有批地、建房、搬家或开业的记录。</p>}
      {days.map((day) => (
        <div key={day} className="at-lot-day">
          <b>
            第 {day} 天
            {others.get(day) &&
              ' · 到访 ' +
                others.get(day)!.visits +
                ' 次 · 成交 ' +
                others.get(day)!.trades +
                ' 笔'}
          </b>
          {milestones
            .filter((e) => simClock(e.at).day + 1 === day)
            .map((e) => (
              <div
                key={e.commit + e.ref}
                className={'at-lot-row' + (e.commit > data.commit ? ' at-future' : '')}
              >
                <button title="回到这一刻" onClick={() => jump(e.commit)}>
                  <time>
                    {simClock(e.at).short} · #{e.commit}
                  </time>
                  <span>{lotLabel(e, place, here)}</span>
                </button>
                {e.resident && (
                  <button
                    className="at-who"
                    title="看这个人这一天"
                    onClick={() => visit(e.resident!, e.commit)}
                  >
                    {e.resident.startsWith('county-v3-migrants')
                      ? '外来务工 ' + e.resident.split('-').at(-1)
                      : news.name(e.resident)}
                  </button>
                )}
              </div>
            ))}
        </div>
      ))}
    </section>
  );
}
