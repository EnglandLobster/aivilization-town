import { buildingUse } from './chronicle';
import type { TownAtlas } from '@aivilization/observability';
import { Bus, Footprints, HousePlus, Store, UserPlus, History } from 'lucide-react';
import type { Selection } from './selection';
import { journeyFraction, legAt } from './city/residents';
import { purposeText } from './roads';
import { simClock } from '../logic/format';
import { placeName } from './labels';

const HOW = {
  walk: '步行',
  ebike: '骑电动车',
  car: '开车',
  bus: '乘班车',
  lorry: '坐货车',
  wait: '等班车',
} as const;

export function StreetNotes({
  data,
  name,
  time,
  select,
  target,
  revisit,
}: {
  data: TownAtlas;
  name: (id: string) => string;
  time: number;
  select: (target: Selection) => void;
  target: Selection | null;
  revisit: (index: number) => void;
}) {
  const changes = data.keyframes.at(-1)?.changes;
  const moving = data.people.filter((p) => p.journey);
  const id = target?.kind === 'person' ? target.id : undefined;
  const person = id ? data.people.find((p) => p.residentId === id) : moving[0];
  const trip = person?.journey;
  const rides = trip?.legs.some(({ mode }) => mode === 'bus') ?? false;
  const stage = trip && legAt(trip, time);
  const names = (id: string) => placeName(data, id);
  const previous = id
    ? data.keyframes.map((f) => f.departures?.includes(id) ?? false).lastIndexOf(true)
    : -1;
  return (
    <div className="at-street">
      {changes?.map((note) => {
        const Icon = note.kind === 'resident' ? UserPlus : note.kind === 'shop' ? Store : HousePlus;
        return (
          <button
            className="at-news at-glass"
            key={data.commit + note.id}
            onClick={() =>
              select({ kind: note.kind === 'resident' ? 'person' : 'site', id: note.id })
            }
          >
            <Icon />
            <span>
              {note.kind === 'resident'
                ? '新居民到镇'
                : note.kind === 'shop'
                  ? '新店开张'
                  : note.buildingId
                    ? '新建筑落成'
                    : '新增地点'}
              <b>
                {note.kind === 'resident' ? name(note.id) : buildingUse(note.uses) || note.name}
              </b>
            </span>
          </button>
        );
      })}
      {!target && person && trip ? (
        <button
          className="at-glass"
          onClick={() => select({ kind: 'person', id: person.residentId })}
        >
          {rides ? <Bus /> : <Footprints />}
          <span>
            {moving.length} 人在路上 · 跟随
            <b>
              {name(person.residentId)} → {names(trip.to)}
            </b>
          </span>
        </button>
      ) : null}
      {id && trip ? (
        <div className="at-route at-glass">
          <small>
            {rides ? <Bus /> : <Footprints />}
            {HOW[stage ?? 'walk']} · {name(id)} · {purposeText(trip.purpose)}
          </small>
          <b>
            {names(trip.from)} → {names(trip.to)}
          </b>
          <progress value={journeyFraction(trip, time)} max="1" aria-label="行程进度" />
          <small>
            {simClock(trip.departedAt).short} 出发 ·{' '}
            {time >= trip.arrivesAt
              ? '待确认到达'
              : '预计 ' + simClock(trip.arrivesAt).short + ' 到达'}
          </small>
        </div>
      ) : null}
      {id && !trip && previous >= 0 ? (
        <button className="at-glass" onClick={() => revisit(previous)}>
          <History />
          回看上次出行
        </button>
      ) : null}
    </div>
  );
}
