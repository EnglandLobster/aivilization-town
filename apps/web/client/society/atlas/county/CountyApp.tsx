import { useCallback, useEffect, useState } from 'react';
import { Snowflake, RefreshCw, MoveRight, Newspaper, ChartColumn, MapPinned } from 'lucide-react';
import type { AtlasFrames, CountyAtlas, TownReading } from '@aivilization/observability';
import { keepToken, storedToken } from '../token';
import { formatNumber, formatPercent, simClock } from '../../logic/format';
import AtlasApp from '../AtlasApp';
import {
  comparison,
  nameOf,
  parseCounty,
  readingText,
  story,
  towns,
  type Arrival,
  type Focus,
  type Member,
} from './model';
import { readReading } from '../source';
import { TownContext } from './context';
import { CountyMap } from './Map';
import './county.css';

const READING_EVERY_MS = 1_000;
const readingPart = (one: TownReading | undefined) =>
  one === undefined
    ? ''
    : one.ready
      ? '读完了'
      : `已读 ${Math.floor((100 * one.read) / Math.max(1, one.total))}%`;

function Status({ data }: { data: CountyAtlas }) {
  const { gazette, period, rows } = comparison(data);
  const n = (v: number | null | undefined, d = 0) => formatNumber(v ?? NaN, d);
  return (
    <section aria-label="三镇统计">
      <h2>
        <ChartColumn />
        三镇概况
        {data.through !== undefined && (
          <small>
            在场 · {simClock(data.through).label}&emsp;途中 {data.inTransit ?? '未知'} 人
          </small>
        )}
      </h2>
      <table>
        <thead>
          <tr>
            <th>镇名</th>
            <th>人口</th>
            <th title="外镇来此暂住、户籍不在本镇的人">暂住</th>
            <th title="从外镇落户迁来、此刻在镇的人">定居迁入</th>
            <th>M2 · 万元</th>
            <th>CPI</th>
            <th>PPI</th>
            <th>失业率</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th>{nameOf(r.id)}</th>
              <td>{n(r.population)}</td>
              <td>{n(r.guests)}</td>
              <td>{n(r.settled)}</td>
              <td>{n((r.money ?? NaN) / 1e6, 2)}</td>
              <td>{n(r.cpi, 1)}</td>
              <td>{n(r.ppi, 1)}</td>
              <td>{formatPercent(r.workers ? (r.unemployed ?? NaN) / r.workers : null, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>
          {data.through !== undefined ? '人口按共同整点' : '人口按各镇末帧'} ·{' '}
          {period
            ? '其余为第 ' + period.fromDay + '–' + period.toDay + ' 天统计'
            : '尚无三镇同期统计'}
        </summary>
        {data.through !== undefined && (
          <p>
            在途单列。各镇最新进度为
            {data.towns
              .map(
                (t) =>
                  nameOf(t.id) +
                  ' ' +
                  (t.at === undefined ? '未知' : simClock(t.at).label) +
                  ' #' +
                  t.commit,
              )
              .join('、')}
            。
          </p>
        )}
        <p>
          暂住的人户籍和房产留在原镇，计入所在镇的在场人口，不算定居。定居迁入只数落户迁来且此刻在镇的人。
          {data.towns.some((t) => t.away) &&
            ' 外出暂住（含返程途中）：' +
              data.towns
                .filter((t) => t.away)
                .map((t) => nameOf(t.id) + ' ' + t.away + ' 人')
                .join('、') +
              '。'}
        </p>
        <p>
          M2 含现金与存款。消费价格 CPI 与生产价格 PPI 以 100
          为基期，合计栏取三镇简单平均。失业率按失业人数除以劳动年龄人口计算。缺数显示为 —。
        </p>
        {gazette && (
          <p>
            三镇最近同期公报（{simClock(gazette.at).label}）载明在场人口为
            {data.towns
              .map((t) => nameOf(t.id) + t.gazettes.find((g) => g.at === gazette.at)?.population)
              .join('、')}
            。公报发布后仍可能发生人口变动。
          </p>
        )}
      </details>
    </section>
  );
}

function Paper({ events, open }: { events: readonly Arrival[]; open: (e: Arrival) => void }) {
  const days = new Map<number, Arrival[]>();
  for (const e of [...events].reverse()) {
    const day = simClock(e.at).day;
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(e);
  }
  return (
    <section className="ct-paper">
      <h2>
        <Newspaper />
        县域日报 <small>跨镇往来</small>
      </h2>
      {!days.size && <p>尚无跨镇到达记录。</p>}
      {[...days].map(([day, entries]) => (
        <div key={day}>
          <h3>第 {day + 1} 天</h3>
          {entries.map((e, i) => (
            <button key={i} onClick={() => open(e)} title="回到抵达时刻">
              <span>
                <b>
                  {e.kind === 'goods'
                    ? '到货'
                    : e.kind === 'settle'
                      ? '迁居'
                      : e.kind === 'return'
                        ? '返回'
                        : '暂住'}
                </b>{' '}
                {simClock(e.at).short} {nameOf(e.from)} → {nameOf(e.to)} <MoveRight />
              </span>
              {story(e)}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

export default function CountyApp() {
  const [token, connect] = useState(storedToken);
  const [error, fail] = useState('');
  const [data, load] = useState<CountyAtlas>();
  const [cache] = useState(() => new Map<string, AtlasFrames>());
  /** The town whose page is open; every visit by a story is a page of its own. */
  const [entered, enter] = useState<{ id: string; focus?: Focus; visit: number } | null>(null);
  const [reading, read] = useState<readonly TownReading[]>();
  const ready = reading?.every((one) => one.ready) ?? false;
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.delete('token');
    history.replaceState(null, '', url);
    if (!token) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetch('/api/civ/county', {
      method: 'GET',
      headers: { authorization: 'Bearer ' + token },
      signal,
      cache: 'no-store',
    })
      .then(async (r) => {
        if (!r.ok)
          throw Error(
            r.status === 401
              ? '观察凭据无效。'
              : '无法读取县域记录，请确认观察服务已接入三镇档案。',
          );
        const doc = parseCounty(await r.json());
        if (!signal.aborted) {
          keepToken(token);
          load(doc);
        }
      })
      .catch((e: unknown) => {
        if (!signal.aborted) {
          fail(String(e));
          connect('');
        }
      });
    return () => controller.abort();
    // What the towns say together is asked again once all of it is read.
  }, [token, revision, ready]);
  useEffect(() => {
    if (!token || ready) return;
    const controller = new AbortController();
    const ask = () =>
      void readReading(token, controller.signal)
        .then(read)
        .catch(() => undefined);
    ask();
    const timer = window.setInterval(ask, READING_EVERY_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [token, ready]);
  useEffect(() => {
    if (!entered) document.title = '冬日三镇 · 县域总图';
  }, [entered]);
  const show = useCallback(
    (id: string, focus?: Focus) =>
      enter((before) => ({
        id,
        ...(focus ? { focus } : {}),
        visit: (before?.visit ?? 0) + (focus ? 1 : 0),
      })),
    [],
  );
  if (!data)
    return (
      <main className="atlas at-login">
        <form
          className="at-panel"
          onSubmit={(e) => {
            e.preventDefault();
            fail('');
            const value = new FormData(e.currentTarget).get('token');
            if (typeof value === 'string') connect(value.trim());
          }}
        >
          <Snowflake />
          <h1>冬日三镇</h1>
          {error && <p role="alert">{error}</p>}
          {token ? (
            <p>正在读取三镇公报与到达记录…</p>
          ) : (
            <>
              <p>输入观察服务的只读凭据。</p>
              <input
                name="token"
                type="password"
                placeholder="Observer token"
                autoComplete="off"
                required
              />
              <button>进入县域</button>
            </>
          )}
        </form>
      </main>
    );
  const town = entered && data.towns.find((t) => t.id === entered.id);
  const member: Member | null = town
    ? {
        county: data,
        cache,
        town,
        reading: reading?.find(({ id }) => id === town.id),
        travel: show,
        ...(entered.focus ? { focus: entered.focus } : {}),
      }
    : null;
  return (
    <div className="ct-shell">
      <header className="ct-bar">
        <strong>
          <Snowflake />
          冬日三镇
        </strong>
        <nav aria-label="切换地图">
          <button aria-pressed={!member} onClick={() => enter(null)}>
            <MapPinned />
            县域总图
          </button>
          {data.towns.map((t) => (
            <button key={t.id} aria-pressed={member?.town.id === t.id} onClick={() => show(t.id)}>
              {nameOf(t.id)}
              <small>
                {ready
                  ? towns.get(t.id)?.role
                  : readingPart(reading?.find(({ id }) => id === t.id))}
              </small>
            </button>
          ))}
        </nav>
        <button
          aria-label="刷新县域记录"
          title="重新读取三镇记录"
          onClick={() => {
            enter(null);
            cache.clear();
            load(undefined);
            refresh((r) => r + 1);
          }}
        >
          <RefreshCw />
          <small>更新记录</small>
        </button>
      </header>
      {member ? (
        <TownContext.Provider value={member}>
          <AtlasApp key={`${member.town.id} ${entered!.visit}`} member={member} />
        </TownContext.Provider>
      ) : (
        <main className="ct-grid">
          <CountyMap data={data} show={show} />
          <aside>
            {!ready && (
              <p className="ct-reading" role="status">
                正在读三镇的记录，下面的数字是读到的那一刻的。
                {reading?.map((one) => (
                  <span key={one.id}>
                    {nameOf(one.id)} {one.ready ? '读完了' : readingText(one)}
                  </span>
                ))}
              </p>
            )}
            <Status data={data} />
            <Paper
              events={data.arrivals}
              open={(e) =>
                show(e.to, {
                  commit: e.commit,
                  ...(e.kind === 'goods' ? {} : { resident: e.resident }),
                })
              }
            />
          </aside>
        </main>
      )}
    </div>
  );
}
