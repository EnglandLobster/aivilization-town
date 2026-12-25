import { useEffect, useRef } from 'react';
import {
  Footprints,
  MapPin,
  MessagesSquare,
  BriefcaseBusiness,
  Moon,
  ShoppingBag,
  Utensils,
  ChevronLeft,
  ChevronRight,
  StepBack,
  X,
  Undo2,
  MoveRight,
  NotebookText,
  BookHeart,
  Crosshair,
} from 'lucide-react';
import type { AtlasEntry, TownAtlas } from '@aivilization/observability';
import { simClock } from '../logic/format';
import { partner, describe } from './day';
import type { Chronicle } from './chronicle';
import { Thought } from './Thought';
import './day.css';
import { placeName } from './labels';

const symbols = {
  depart: Footprints,
  talk: MessagesSquare,
  work: BriefcaseBusiness,
  rest: Moon,
  buy: ShoppingBag,
  sell: ShoppingBag,
  meal: Utensils,
};
function symbol(kind: AtlasEntry['kind']) {
  return Object.hasOwn(symbols, kind) ? symbols[kind as keyof typeof symbols] : MapPin;
}

export function DayStrip({
  id,
  data,
  news,
  back,
  select,
  close,
  go,
  days,
  jump,
  compare,
  mind,
  more,
  follow,
  toggle,
  error,
  token,
  town,
}: {
  id: string;
  data: TownAtlas;
  news: Chronicle;
  back: string | undefined;
  select: (id: string) => void;
  close: () => void;
  go: (commit: number) => void;
  days: { prev: number; next: number };
  jump: (index: number) => void;
  compare: (commit: number, other: string) => void;
  mind: () => void;
  more: () => void;
  follow: boolean;
  toggle: () => void;
  error: string;
  token: string;
  town: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const doc = data.activityDay;
  const day = doc && 'resident' in doc.subject && doc.subject.resident === id ? doc : undefined;
  const entries = day?.entries ?? [];
  const previous =
    day?.previousCommit ?? entries.filter((e) => e.commit < data.commit).at(-1)?.commit;
  const address = (id: string) => placeName(data, id);
  const person = data.people.find((p) => p.residentId === id);
  const here = person?.journey
    ? address(person.journey.from) + ' → ' + address(person.journey.to)
    : person
      ? address(person.locationId)
      : '此刻无在镇记录';
  const clock = simClock(data.at);
  useEffect(() => {
    if (list.current) list.current.scrollLeft = list.current.scrollWidth;
  }, [day]);
  return (
    <section className="at-day at-glass" aria-label="居民一天">
      <header>
        {back && (
          <button
            className="ad-back"
            onClick={() => select(back)}
            title={'返回' + news.name(back)}
            aria-label={'返回' + news.name(back)}
          >
            <Undo2 />
            {news.name(back)}
          </button>
        )}
        <strong>{news.name(id)}</strong>
        <span className="ad-here">{here}</span>
        <button aria-pressed={follow} aria-label="跟随居民" title="跟随居民" onClick={toggle}>
          <Crosshair />
        </button>
        <button className="ad-mind" title="内心世界" aria-label="内心世界" onClick={mind}>
          <BookHeart />
          <span>内心世界</span>
        </button>
        <button title="居民手记" aria-label="居民手记" onClick={more}>
          <NotebookText />
        </button>
        <div className="ad-date">
          <button aria-label="上一天" disabled={days.prev < 0} onClick={() => jump(days.prev)}>
            <ChevronLeft />
          </button>
          第 {clock.day + 1} 天
          <button aria-label="下一天" disabled={days.next < 0} onClick={() => jump(days.next)}>
            <ChevronRight />
          </button>
        </div>
        <button
          aria-label="上一次变化"
          disabled={!previous}
          onClick={() => previous && go(previous)}
        >
          <StepBack />
          <span>上一次变化</span>
        </button>
        <button aria-label="关闭时间带" onClick={close}>
          <X />
        </button>
      </header>
      <Thought id={id} commit={data.commit} token={token} town={town} open={mind} />
      <div className="ad-hours" aria-hidden="true">
        {['00', '06', '12', '18', '24'].map((h) => (
          <small key={h}>{h}</small>
        ))}
        <svg>
          {day &&
            entries.map((e, i) => {
              const end = 100 * (e.at / day.dayLengthMs - day.day + 1);
              const span =
                e.session && e.durationMs !== undefined
                  ? Math.min(end, (100 * e.durationMs) / day.dayLengthMs)
                  : 0;
              return (
                <line
                  key={i}
                  data-kind={e.kind}
                  x1={end - span + '%'}
                  x2={end + '%'}
                  y1="4"
                  y2="4"
                />
              );
            })}
        </svg>
      </div>
      <div className="ad-list" ref={list}>
        {error || (!day ? '暂无当天索引' : !entries.length ? '截至此刻，今天还没有活动记录。' : '')}
        {entries.map((e) => {
          const { title, detail } = describe(
            e,
            id,
            address,
            news.name,
            news.inventoryLabel,
            data.overview.currency,
          );
          const Icon = symbol(e.kind);
          const other = partner(e, id);
          return (
            <article
              key={e.commit + e.ref}
              data-kind={e.kind}
              aria-current={e.commit === data.commit}
            >
              <button onClick={() => go(e.commit)} title={'#' + e.commit + ' · ' + e.ref}>
                <time>
                  <Icon />
                  {simClock(e.at).short} <small>#{e.commit}</small>
                </time>
                <b>{title}</b>
                <span>{detail}</span>
              </button>
              {other && (
                <button className="ad-other" onClick={() => compare(e.commit, other)}>
                  对照当时所知
                </button>
              )}
              {other && (
                <button className="ad-other" onClick={() => select(other)}>
                  看{news.name(other)}
                  <MoveRight />
                </button>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
