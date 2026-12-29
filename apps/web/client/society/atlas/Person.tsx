import { useEffect, useState } from 'react';
import { ChevronRight, Crosshair, History, MapPin, X } from 'lucide-react';
import type { ResidentStory, TownAtlas } from '@aivilization/observability';
import { relationshipLabel } from '../logic/card';
import { formatAmount, simClock } from '../logic/format';
import { factLabel, stageLabel } from '../logic/stage';
import type { Chronicle } from './chronicle';
import { Passport } from './county/context';
import { nameOf } from './county/model';
import { placeName } from './labels';
import type { Selection } from './selection';
import { readStory } from './source';
import { Money, Steps, StoryCard, type GoTo } from './Story';

const tabs = ['近来的事', '一生', '钱', '身体和来往'] as const;
const reading = (n: number) => String(Number(n.toFixed(1)));
const WORRIES = 2;
const AHEAD = 3;

/**
 * Who somebody is, what is on their mind and what is coming, and then what became of them. It is
 * read at one moment and stays while the picture goes back to a step of it.
 */
export function Person({
  id,
  data,
  news,
  at: moment,
  still,
  token,
  town,
  thread,
  follow,
  toggle,
  select,
  go,
  back,
  cameFrom,
  mind,
}: {
  id: string;
  data: TownAtlas;
  news: Chronicle;
  /** The commit the story is read at. */
  at: number;
  /** Whether the picture stands still; a running one is not told step by step. */
  still: boolean;
  token: string;
  town: string;
  /** The matter somebody came here by. */
  thread: string | undefined;
  follow: boolean;
  toggle: () => void;
  select: (target: Selection | null) => void;
  go: GoTo;
  /** Set while the picture shows an earlier step. */
  back: (() => void) | undefined;
  /** Set when a story led here from another town. */
  cameFrom: { readonly name: string; readonly back: () => void } | undefined;
  mind: () => void;
}) {
  const [found, find] = useState<ResidentStory>();
  const [failed, fail] = useState(false);
  const [turned, turn] = useState<(typeof tabs)[number]>();
  const [every, showEvery] = useState(false);
  useEffect(() => {
    if (!still) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void readStory(token, town, moment, { resident: id }, abort.signal)
        .then((story) => {
          find(story);
          fail(false);
        })
        .catch(() => {
          if (abort.signal.aborted) return;
          // What was read for another moment may not have happened yet at this one.
          find(undefined);
          fail(true);
        });
    }, 120);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [id, moment, still, token, town]);
  const story = found?.resident === id ? found : undefined;
  const person = data.people.find((p) => p.residentId === id);
  const name = story?.name ?? news.name(id);
  const worries = story?.mind.worries ?? [];
  const tab = turned ?? (story?.stories.length === 0 ? '一生' : '近来的事');
  const read = story && { from: story.commit, shown: data.commit, go, whose: id };
  const stories = [...(story?.stories ?? [])].sort(
    (a, b) => Number(b.id === thread) - Number(a.id === thread),
  );
  return (
    <aside className="at-panel at-details st-person" aria-label={name + '的故事'}>
      <button className="at-close" aria-label="关闭详情" onClick={() => select(null)}>
        <X />
      </button>
      <header>
        <h2>{name}</h2>
        <button className="at-follow" aria-pressed={follow} onClick={toggle}>
          <Crosshair />
          {follow ? '跟随中' : '跟随'}
        </button>
      </header>
      {story && <p className="st-who">{story.who.join(' · ')}</p>}
      {story && story.family.length > 0 && (
        <div className="st-family">
          {story.family.map((one) => (
            <button key={one.id} onClick={() => select({ kind: 'person', id: one.id })}>
              {one.how.split('，')[0]} {one.name}
            </button>
          ))}
        </div>
      )}
      {back && story && data.at !== story.at && (
        <button className="st-back" onClick={back}>
          <History />
          画面在{simClock(data.at).label}，回到{simClock(story.at).label}
        </button>
      )}
      {story && !person && <p>画面里的这一刻，{name}不在这个镇上。</p>}
      {cameFrom && (
        <button className="st-back" onClick={cameFrom.back}>
          <History />
          回到{cameFrom.name}刚才那一页
        </button>
      )}
      {!story ? (
        <p>{failed ? '读不到这个人在这一刻的记录，也许那时还没来镇上。' : '正在翻记录…'}</p>
      ) : (
        <>
          <section className="st-now">
            <h3>心里装着的事</h3>
            {story.mind.said && (
              <button className="st-said" onClick={mind} title="看完整的内心世界">
                <q>{story.mind.said.text}</q>
                <small>{simClock(story.mind.said.at).label} 写给自己</small>
              </button>
            )}
            {worries.length > 0 && story.mind.notedAt !== undefined && (
              <small>记在本子上的，{simClock(story.mind.notedAt).label}</small>
            )}
            {(every ? worries : worries.slice(0, WORRIES)).map((one, i) => (
              <p key={i} className="st-worry">
                {one}
              </p>
            ))}
            {worries.length > WORRIES && (
              <button className="st-more" onClick={() => showEvery(!every)}>
                {every ? '收起' : `还惦记着 ${worries.length - WORRIES} 件`}
              </button>
            )}
            {!story.mind.said && worries.length === 0 && <p>还没留下自己的话。</p>}
            {story.next.length > 0 && (
              <>
                <h3>接下来</h3>
                {story.next.slice(0, AHEAD).map((one, i) => (
                  <p key={i} className="st-next" data-late={one.at <= story.at}>
                    <b>{one.at <= story.at ? '已经过了' : `第 ${simClock(one.at).day + 1} 天`}</b>
                    {one.text}
                  </p>
                ))}
              </>
            )}
          </section>
          <nav aria-label="这个人的">
            {tabs.map((t) => (
              <button key={t} aria-pressed={tab === t} onClick={() => turn(t)}>
                {t}
              </button>
            ))}
          </nav>
          {tab === '近来的事' &&
            (stories.length === 0 ? (
              <p>还没有前后连得起来的事。</p>
            ) : (
              stories.map((one) => (
                <StoryCard key={one.id} story={one} open={one.id === thread} {...read!} />
              ))
            ))}
          {tab === '一生' && <Steps steps={story.life} {...read!} />}
          {tab === '钱' && (
            <>
              <Money book={story.money} select={select} />
              {story.firms.map((firm) => (
                <section key={firm.firm}>
                  <button
                    className="at-row"
                    disabled={firm.town !== undefined}
                    onClick={() => select({ kind: 'site', id: 'firm:' + firm.firm })}
                  >
                    <b>
                      自己开的「{firm.name}」{firm.town && `（在${nameOf(firm.town)}）`}
                    </b>
                    {!firm.town && <ChevronRight />}
                  </button>
                  <Money book={firm} select={select} />
                </section>
              ))}
            </>
          )}
          {tab === '身体和来往' &&
            (person ? (
              <Dealings person={person} data={data} news={news} />
            ) : (
              <p>这一刻不在镇上。</p>
            ))}
        </>
      )}
    </aside>
  );
}

function Dealings({
  person: p,
  data,
  news,
}: {
  person: TownAtlas['people'][number];
  data: TownAtlas;
  news: Chronicle;
}) {
  const day = data.resident?.residentId === p.residentId ? data.resident.day : undefined;
  return (
    <>
      <Passport id={p.residentId} data={data} />
      <p>
        <MapPin />
        {p.journey
          ? placeName(data, p.journey.from) + ' → ' + placeName(data, p.journey.to)
          : placeName(data, p.locationId)}{' '}
        · {stageLabel(p.activity.stage)}
      </p>
      <div className="at-values">
        <span>
          心情 / 压力
          <b>{p.mood ? reading(p.mood.mood) + ' / ' + reading(p.mood.stress) : '未记录'}</b>
        </span>
        <span>
          体力 / 饱腹
          <b>
            {p.physiology
              ? reading(p.physiology.energy) + ' / ' + reading(p.physiology.satiety)
              : '未记录'}
          </b>
        </span>
        <span>
          健康<b>{p.physiology ? reading(p.physiology.health) : '未记录'}</b>
        </span>
      </div>
      {day && (
        <>
          <h3>和谁有来往</h3>
          {day.relationships.length === 0 && <p>这一天没有往来记录。</p>}
          {day.relationships.map((r, i) => (
            <p key={i}>
              {relationshipLabel(r.kind)} · {news.name(r.otherId)} × {r.count}
            </p>
          ))}
          <h3>这一天的进出</h3>
          {day.ledger.length === 0 && <p>这一天钱没有动。</p>}
          {day.ledger
            .slice()
            .reverse()
            .map((l, i) => (
              <div className="at-entry" key={i}>
                <time>{simClock(l.at).short}</time>
                <div>
                  {l.direction === 'in' ? '+' : '−'}
                  {formatAmount(l.amount, l.currency)} ·{' '}
                  {factLabel(l.description ?? l.counterparty.sector)}
                </div>
              </div>
            ))}
          {day.quotes.map((q) => (
            <div className="at-entry" key={q.factId}>
              <time>{simClock(q.at).short}</time>
              <div>
                <b>公开写的评价</b>
                <blockquote>{q.text}</blockquote>
              </div>
            </div>
          ))}
        </>
      )}
    </>
  );
}
