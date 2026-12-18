import type {
  ResidentLens,
  TownAtlas,
  TownIncident,
  TownPerspectives,
  WitnessLine,
} from '@aivilization/observability';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, CalendarDays, Columns3, PackageOpen, Radio, X } from 'lucide-react';
import { simClock } from '../logic/format';
import { stageLabel } from '../logic/stage';

import { readAtlas, readPerspectives } from './source';
import './perspectives.css';

import { calendar } from './calendar';
import { nameless, placeName } from './labels';
export function TownWire({ data, open }: { data: TownAtlas; open: () => void }) {
  const latest = data.incidents?.[0];
  const orders = data.onlineTrade?.orders;
  return (
    <button className="at-wire at-glass" onClick={open} aria-label="镇上动态与多方视角">
      <Radio />
      <span>
        <strong>{calendar(data.marketDay) || '镇上动态'}</strong>
        <small>
          {latest
            ? latest.topic + ' · ' + latest.title
            : orders
              ? `进镇在途 ${orders.inTransit} · 待取 ${orders.ready}`
              : '打开此刻的记录'}
        </small>
      </span>
      <b>
        <Columns3 />
        多方视角
      </b>
    </button>
  );
}

export type Mode = '镇上动态' | '内心世界' | '多方视角';
type PickIncident = (row: TownIncident) => void;
function Evidence({ lines, others = [] }: { lines: WitnessLine[]; others?: ResidentLens[] }) {
  return (
    <>
      {lines.map((line, i) => (
        <div className="pv-line" key={i}>
          <small>
            <b data-proof={line.label}>{line.label}</b> {line.source} · #{line.commit}
          </small>
          {line.recordId && others.length > 0 && (
            <div className="pv-gap">
              {others.map((p) => (
                <span key={p.id}>
                  {p.name} ·{' '}
                  {p.evidence.some((e) => e.recordId === line.recordId)
                    ? '也有此记录'
                    : '本页未见此记录'}
                </span>
              ))}
            </div>
          )}
          <p>{line.text}</p>
        </div>
      ))}
    </>
  );
}
function Wakes({ person }: { person: ResidentLens }) {
  return (
    <>
      <h3>决策链 · 最近五次醒来</h3>
      <small>调取了某条记忆不能证明因果。仅展示有结束记录的醒来。</small>
      {!person.wakes.length && <p>暂无已结束的醒来记录</p>}
      {person.wakes.map((w) => (
        <details key={w.id}>
          <summary>
            {simClock(w.at).label} · #{w.commit}
          </summary>
          <Evidence lines={w.lines} />
        </details>
      ))}
    </>
  );
}
function Incidents({
  rows,
  data,
  choose,
}: {
  rows: TownIncident[];
  data: TownAtlas;
  choose: PickIncident;
}) {
  const names = new Map(data.people.map((p) => [p.residentId, p.displayName ?? nameless()]));
  for (const s of data.sites)
    for (const f of s.firms) if (!names.has(f.id)) names.set(f.id, f.name);
  return (
    <>
      {!rows.length && <p>暂无相关记录。</p>}
      {rows.map((r, i) => (
        <button key={i} className="pv-row" onClick={() => choose(r)}>
          <span>
            <small>
              {simClock(r.at).label} · #{r.commit} · {r.topic}
            </small>
            <strong>{r.title}</strong>
            {r.people
              .map(
                (id, j) =>
                  (r.topic === '案件' ? (['原告 ', '被告 ', '裁决人 '][j] ?? '') : '') +
                  (names.get(id) ?? nameless()),
              )
              .join('、')}{' '}
            {r.location && data.sites.find((s) => s.locationId === r.location)?.name}
          </span>
          <Columns3 />
        </button>
      ))}
    </>
  );
}
function Notebook({ p }: { p: ResidentLens }) {
  return (
    <>
      <h3>
        我 <b data-proof="居民自述">居民自述</b>
      </h3>
      <p>{p.self || '还没有整理自述'}</p>
      {p.temperament.length > 0 && (
        <details open>
          <summary>气质 · 开镇倾向及本人修订</summary>
          {p.temperament.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
        </details>
      )}
      <h3>人 · 眼里的他们</h3>
      {!p.impressions.length && <small>尚无人际手记</small>}
      {p.impressions.map((r, i) => (
        <p key={i}>
          <b>{r.name}</b> <em>{r.source}</em> {r.text}
        </p>
      ))}
      <h3>门道</h3>
      <p>{p.doors.join('\n') || '还没有记下经验'}</p>
      <h3>心事与愿望</h3>
      {p.intentions.map((r, i) => (
        <p key={i}>
          <em>
            {r.horizon} · {r.status}
          </em>{' '}
          {r.text}
        </p>
      ))}
      <p>{p.worries.join('\n') || '未记录其他牵挂'}</p>
      {p.obligations.length > 0 && (
        <>
          <h3>
            未了约定 <b data-proof="事件事实">事件事实</b>
          </h3>
          {p.obligations.map((r, i) => (
            <p key={i}>
              {r.person} · {r.text}
              <br />
              {simClock(r.due).label} 到期
            </p>
          ))}
        </>
      )}
      {p.notes.length > 0 && (
        <details>
          <summary>最近的随手记与片段</summary>
          <Evidence lines={p.notes} />
        </details>
      )}
    </>
  );
}

function Almanac({
  data,
  choose,
  locate,
}: {
  data: TownAtlas;
  choose: PickIncident;
  locate: (place: string) => void;
}) {
  const d = data.marketDay,
    o = data.onlineTrade;
  return (
    <div className="pv-grid">
      <section>
        <h3>
          <CalendarDays /> {calendar(d) || '街头见闻'}
        </h3>
        {d && (
          <>
            <p>
              {d.solarDate} · 开摊 {d.openStalls} 处
            </p>
            <p>
              集日外客 · 预计 {d.crowd.today.marketDayExpected} 人 / 成交{' '}
              {d.crowd.today.marketDayServed} 件<br />
              节令外客 · 预计 {d.crowd.today.festivalExpected} 人 / 成交{' '}
              {d.crowd.today.festivalServed} 件
            </p>
            {d.isMarketDay && <small>彩旗表示外客预期，摊位按实际开摊记录示意。</small>}
            {d.festival && (
              <p>
                {d.festival.name}需求系数 ×{d.festival.demandMultiplierBps / 10000}
              </p>
            )}
            {d.marketPlaces.map((place) => (
              <button key={place} onClick={() => locate(place)}>
                去集市 · {data.sites.find((s) => s.locationId === place)?.name ?? place}
              </button>
            ))}
          </>
        )}
        {o && (
          <>
            <h3>
              <PackageOpen /> 包裹过镇
            </h3>
            <p>
              在途 {o.orders.inTransit} · 待取 {o.orders.ready} · 自取 {o.orders.pickedUp}
              <br />
              送达 {o.orders.delivered} · 退回 {o.orders.returned} · 网销 {o.listings.salesQuantity}{' '}
              件
            </p>
            {o.stations.map((s) => (
              <button
                key={s.enterpriseId}
                disabled={!s.placeId}
                onClick={() => s.placeId && locate(s.placeId)}
              >
                {s.name} · 快递员 {s.courierIds.length} 人
              </button>
            ))}
          </>
        )}
        {o?.dispatches?.map((r, i) => (
          <p key={i}>
            {data.people.find((p) => p.residentId === r.courier)?.displayName ?? '快递员'} · 派送中
            → {data.sites.find((s) => s.locationId === r.to)?.name ?? r.to}
          </p>
        ))}
        <h3>酒席与聚会</h3>
        <small>在场人数包含同址居民，应邀不代表到场。</small>
        {!data.scenes?.length && <small>此刻无场地标记</small>}
        {data.scenes?.map((r, i) => (
          <button key={i} onClick={() => locate(r.location)}>
            {r.title} · {data.sites.find((s) => s.locationId === r.location)?.name ?? r.location}
          </button>
        ))}
      </section>
      <section>
        <h3>选一件事 · 看各方当时所知</h3>
        <Incidents rows={[...(data.incidents ?? [])]} data={data} choose={choose} />
      </section>
    </div>
  );
}

function Witness({ p, focus, others }: { p: ResidentLens; focus: number; others: ResidentLens[] }) {
  const lines = [...p.notes, ...p.evidence].sort((a, b) => b.commit - a.commit);
  const now = lines.filter((l) => l.commit === focus);
  return (
    <section>
      <h3>{p.name} · 当时所知</h3>
      <small>{now.length ? '本次有本人记录' : '本次未见本人记录，不能据此断言不知情'}</small>
      <Evidence lines={now} others={others} />
      <h3>此前 · 手记与收发记录</h3>
      <Evidence lines={lines.filter((l) => l.commit < focus)} others={others} />
      <details>
        <summary>当时的内心世界</summary>
        <Notebook p={p} />
      </details>
      <Wakes person={p} />
    </section>
  );
}

export function Perspectives({
  initial,
  mode,
  person,
  token,
  town,
  close,
  locate,
  pair,
}: {
  initial: TownAtlas;
  mode: Mode;
  pair: { commit: number; other: string } | undefined;
  person: string | undefined;
  token: string;
  town: string | undefined;
  close: () => void;
  locate: (id: string, commit: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(mode);
  const [cursor, seek] = useState(pair?.commit ?? initial.commit);
  const [frame, setFrame] = useState(initial);
  const [selected, select] = useState(person ? (pair ? [person, pair.other] : [person]) : []);
  const [result, setResult] = useState<TownPerspectives>();
  const [error, fail] = useState('');
  const people = frame.people;
  const related = frame.incidents?.find((e) => e.commit === cursor)?.people ?? [];
  const neighbor = people.find((p) => p.residentId === selected[0])?.locationId;
  const nearby = neighbor
    ? people.filter((p) => p.locationId === neighbor && !p.journey).map((p) => p.residentId)
    : [];
  const roster = people.map((p) => p.residentId);
  const ids = [...new Set([...selected, ...related, ...nearby, ...roster])]
    .filter((id) => roster.includes(id))
    .slice(0, tab === '内心世界' ? 1 : selected.length >= 3 ? 3 : 2);
  const query = ids.join(',');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    fail('');
    if (cursor !== frame.commit) {
      void readAtlas(token, cursor, undefined, abort.signal, town)
        .then((data) => {
          if (!abort.signal.aborted) setFrame(data);
        })
        .catch(() => {
          if (!abort.signal.aborted) fail('无法读取所选时刻。');
        });
    } else if (tab !== '镇上动态' && query) {
      void readPerspectives(token, cursor, query.split(','), abort.signal, town)
        .then((data) => {
          if (!abort.signal.aborted) setResult(data);
        })
        .catch((e) => {
          if (!abort.signal.aborted) fail(String(e));
        });
    }
    return () => abort.abort();
  }, [cursor, frame.commit, query, token, town, tab]);
  const choose = (row: TownIncident) => {
    seek(row.commit);
    select(row.people.slice(0, 3));
    setTab('多方视角');
    dialog.current?.querySelector('.pv-body')?.scrollTo(0, 0);
  };
  const view =
    result?.commit === cursor && result.residents.map((r) => r.id).join(',') === query
      ? result
      : undefined;
  const one = view?.residents[0];
  const current = people.find((p) => p.residentId === one?.id);
  const place = (id: string) =>
    frame.sites.find((s) => s.locationId === id && !s.id.startsWith('firm:'));
  const previous = frame.incidents?.at(-1)?.commit;
  return (
    <dialog className="pv" ref={dialog} onCancel={close} aria-label="时刻对照">
      <header>
        <BookOpen />
        <strong>小镇手记</strong>
        <nav>
          {(['镇上动态', '内心世界', '多方视角'] as const).map((t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        <button aria-label="关闭手记" onClick={close}>
          <X />
        </button>
      </header>
      <div className="pv-tools">
        <form
          key={cursor}
          onSubmit={(e) => {
            e.preventDefault();
            seek(Number(new FormData(e.currentTarget).get('commit')));
          }}
        >
          <label>
            #{' '}
            <input
              aria-label="对照提交"
              type="number"
              name="commit"
              required
              min={0}
              max={initial.commit}
              defaultValue={cursor}
            />
          </label>
          <button>定位</button>
        </form>
        {cursor === frame.commit && <small>{simClock(frame.at).label}</small>}
        {cursor !== initial.commit && (
          <button onClick={() => seek(initial.commit)}>返回原时刻</button>
        )}
        {tab === '镇上动态' && previous !== undefined && previous > 0 && (
          <button onClick={() => seek(previous - 1)}>更早动态</button>
        )}
        {tab !== '镇上动态' &&
          cursor === frame.commit &&
          [
            ...ids,
            ...(tab === '多方视角' && ids.length === 2 && people.length > 2 ? [''] : []),
          ].map((id, i) => (
            <select
              key={i}
              aria-label={'人物' + (i + 1)}
              value={id}
              onChange={(e) => {
                const next = ids.slice();
                next[i] = e.target.value;
                select(next.filter(Boolean));
              }}
            >
              {i === 2 && <option value="">＋ 第三人</option>}
              {people.map((p) => (
                <option
                  key={p.residentId}
                  disabled={ids.includes(p.residentId) && id !== p.residentId}
                  value={p.residentId}
                >
                  {p.displayName ?? nameless()}
                </option>
              ))}
            </select>
          ))}
      </div>
      <div className="pv-body" key={cursor + tab + query}>
        {error ? (
          <p role="alert">{error}</p>
        ) : cursor !== frame.commit ? (
          <p>正在回放…</p>
        ) : tab === '镇上动态' ? (
          <Almanac
            data={frame}
            choose={choose}
            locate={(location) => {
              const s = place(location);
              if (s) locate(s.id, frame.commit);
            }}
          />
        ) : !ids.length ? (
          <p>暂无在镇居民</p>
        ) : !view || !one ? (
          <p>正在翻阅…</p>
        ) : tab === '内心世界' ? (
          <div className="pv-grid">
            <section>
              <h2>{one.name}</h2>
              <small>
                {current &&
                  [
                    place(current.locationId)?.name ?? placeName(frame, current.locationId),
                    stageLabel(current.activity.stage),
                    current.office,
                    current.lifeStage === 'child' ? '儿童' : undefined,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
              </small>
              <h3>人生节点</h3>
              <Incidents data={frame} rows={one.moments} choose={choose} />
              <Wakes person={one} />
            </section>
            <section>
              <Notebook p={one} />
              <details open>
                <summary>最近的自述与见闻</summary>
                <Evidence lines={one.evidence} />
              </details>
            </section>
          </div>
        ) : (
          <>
            <small>
              可自由换人，候选居民不一定在场。收发与阅读分列，言论仅证明有人这样说过。左右滑动对照。
            </small>
            <div className="pv-grid pv-compare">
              <section>
                <h3>
                  客观记录 <b data-proof="事件事实">事件事实</b>
                </h3>
                {cursor === 0 && <p>开镇时刻</p>}
                {view.residents.map((p) => {
                  const here = people.find((r) => r.residentId === p.id);
                  return (
                    here && (
                      <p key={p.id}>
                        {p.name} ·{' '}
                        {place(here.locationId)?.name ?? placeName(frame, here.locationId)} ·{' '}
                        {stageLabel(here.activity.stage)}
                      </p>
                    )
                  );
                })}
                <Incidents
                  rows={view.facts.filter((r) => r.commit === cursor)}
                  data={frame}
                  choose={choose}
                />
                <h3>此前发生</h3>
                <Incidents
                  rows={view.facts.filter((r) => r.commit < cursor)}
                  data={frame}
                  choose={choose}
                />
              </section>
              {view.residents.map((p) => (
                <Witness
                  key={p.id}
                  p={p}
                  focus={cursor}
                  others={view.residents.filter((r) => r.id !== p.id)}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
