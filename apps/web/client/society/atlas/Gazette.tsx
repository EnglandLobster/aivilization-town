import { CountyNotes } from './county/context';
import { ChevronLeft, ChevronRight, Newspaper, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TownAtlas, TownStories } from '@aivilization/observability';
import { formatAmount, simClock } from '../logic/format';
import type { Chronicle, Story, Topic } from './chronicle';
import type { Selection } from './selection';
import { readStory } from './source';
import { StoryCard, type GoTo } from './Story';

export type Edition = '日报' | Topic;
export function Gazette({
  data,
  news,
  mode,
  open,
  visit,
  select,
  frames,
  jump,
  token,
  town,
  still,
  go,
}: {
  data: TownAtlas;
  news: Chronicle;
  mode: Edition;
  open: (mode: Edition) => void;
  visit: (story: Story) => void;
  select: (target: Selection | null) => void;
  frames: TownAtlas['keyframes'];
  jump: (index: number) => void;
  token: string;
  town: string;
  /** Whether the picture stands still; a running one is not told step by step. */
  still: boolean;
  go: GoTo;
}) {
  const daily = mode === '日报';
  const { today } = news;
  const rows = daily ? [] : news.stories.filter((s) => s.topic === mode).reverse();
  const small = daily ? [...news.daily].reverse() : [];
  const [told, tell] = useState<TownStories>();
  const { commit } = data;
  useEffect(() => {
    if (!daily || !still) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void readStory(token, town, commit, undefined, abort.signal)
        .then(tell)
        .catch(() => undefined);
    }, 120);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [daily, still, token, town, commit]);
  const days = frames.map((f) => simClock(f.at).day);
  const yesterday = days.lastIndexOf(today - 1);
  const tomorrow = days.lastIndexOf(today + 1);
  const residents = new Set(data.people.map((p) => p.residentId));
  const { ordinary } = news;
  const list = (items: Story[]) =>
    items.map((s, i) => (
      <div key={s.commit + '-' + i}>
        <button className="at-story" onClick={() => visit(s)}>
          <span>
            <b>{s.topic}</b> {daily ? simClock(s.at).short : simClock(s.at).label} · #{s.commit}
          </span>
          <strong>{s.text}</strong>
          <ChevronRight />
        </button>
        {[...new Set(s.related)]
          .filter((id) => id !== s.target.id && residents.has(id))
          .map((id) => (
            <button
              className="at-related"
              key={id}
              onClick={() => visit({ ...s, target: { kind: 'person', id } })}
            >
              看{news.name(id)}的一天
              <ChevronRight />
            </button>
          ))}
      </div>
    ));
  return (
    <aside className="at-panel at-paper" aria-label="小镇日报">
      <header>
        <small className="at-kicker">
          <Newspaper />
          冬日小镇 · {daily ? '每日快报' : '大事记'}
        </small>
        <button aria-label="关闭日报" onClick={() => select(null)}>
          <X />
        </button>
      </header>
      <h2>{daily ? '今天镇上发生了什么' : mode + ' · 建镇以来'}</h2>
      {daily ? (
        <div className="at-date">
          <button disabled={yesterday < 0} aria-label="前一天" onClick={() => jump(yesterday)}>
            <ChevronLeft />
          </button>
          <span>
            第 {today + 1} 天 · 截至 {simClock(data.at).short}
          </span>
          <button disabled={tomorrow < 0} aria-label="后一天" onClick={() => jump(tomorrow)}>
            <ChevronRight />
          </button>
        </div>
      ) : (
        <button className="at-back" onClick={() => open('日报')}>
          <ChevronLeft />
          回到本日快报
        </button>
      )}
      {daily && !told && <p>正在把今天的事连起来…</p>}
      {daily && told?.stories.length === 0 && <p>今天还没有前后连得起来的事。</p>}
      {daily &&
        told?.stories.map((story) => (
          <StoryCard
            key={story.id}
            story={story}
            brief
            from={told.commit}
            shown={data.commit}
            name={news.name}
            go={(step, from, person) =>
              // Somebody of another town is in the matter and not in the picture.
              go(step, from, step.people.find((id) => residents.has(id)) ?? person, story.id)
            }
          />
        ))}
      {daily && told && told.short.length > 0 && (
        <section className="st-shortlist">
          <h3>手上的钱不够付的店</h3>
          <p>只把账上现金和七天内要付的钱放在一起，没算这几天的进账。</p>
          {told.short.map((book) => (
            <button
              className="at-row"
              key={book.firm}
              onClick={() => select({ kind: 'site', id: 'firm:' + book.firm })}
            >
              <b>{book.name}</b> 现金 {formatAmount(book.cash, '元')}，要付{' '}
              {formatAmount(book.dueSoon, '元')}
              <small>
                {book.ties
                  .filter(({ kind }) => kind === 'bank' || kind === 'owes')
                  .slice(0, 3)
                  .map(({ text }) => text)
                  .join('；')}
              </small>
            </button>
          ))}
        </section>
      )}
      {mode === '新房' && <p>含已竣工的住宅、商用楼等新建筑。</p>}
      {mode === '新来' && <p>统计新加入的居民。出生另计，入籍前的经历见「务工」。</p>}
      {mode === '镇务' &&
        data.people
          .filter((p) => p.office)
          .map((p) => (
            <button
              className="at-row"
              key={p.residentId}
              onClick={() => select({ kind: 'person', id: p.residentId })}
            >
              现任{p.office} · {news.name(p.residentId)}
              <ChevronRight />
            </button>
          ))}
      {daily ? (
        <details>
          <summary>今天的零散消息</summary>
          {ordinary && (
            <p>
              <b>普通住户</b> {ordinary}
            </p>
          )}
          <CountyNotes data={data} />
          {list(small)}
        </details>
      ) : rows.length ? (
        list(rows)
      ) : (
        <p>截至这一刻，暂无{mode}记录。</p>
      )}
      <nav aria-label="专题">
        {(
          [
            '民意',
            '参选',
            '公报',
            '镇务',
            '工艺',
            '求购',
            '服务',
            '离镇',
            '建设',
            '水电',
            '抚养',
          ] as const
        ).map((t) => (
          <button key={t} aria-pressed={mode === t} onClick={() => open(t)}>
            {t}
          </button>
        ))}
      </nav>
      <p>
        流通货币 {formatAmount(data.overview.moneySupply, data.overview.currency)} · 累计成交{' '}
        {data.overview.trades.total} 笔
      </p>
    </aside>
  );
}
