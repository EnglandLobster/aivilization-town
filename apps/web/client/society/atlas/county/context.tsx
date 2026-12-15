import { createContext, useContext } from 'react';
import type { TownAtlas } from '@aivilization/observability';
import { type Member, itinerary, nameOf, story, through } from './model';
import { simClock } from '../../logic/format';

export const TownContext = createContext<Member | null>(null);
export function Passport({ id, data }: { id: string; data: TownAtlas }) {
  const member = useContext(TownContext);
  if (!member) return null;
  const places = itinerary(member, data, id);
  return (
    <p className="ct-passport">
      此刻在{nameOf(member.town.id)} ·{' '}
      {places.length === 1 ? '暂无跨镇到达记录' : places.map(nameOf).join(' → ')}
    </p>
  );
}
export function CountyNotes({ data }: { data: TownAtlas }) {
  const member = useContext(TownContext);
  if (!member) return null;
  const notes = through(member, data).filter(
    (e) =>
      simClock(e.at).day === simClock(data.at).day &&
      (e.from === member.town.id || e.to === member.town.id),
  );
  return notes.length ? (
    <section className="ct-notes">
      <h3>两地之间</h3>
      {notes.map((e, i) => (
        <p key={i}>
          {simClock(e.at).short} · {story(e)}
        </p>
      ))}
    </section>
  ) : null;
}
