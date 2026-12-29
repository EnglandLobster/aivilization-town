import { nameOf, readingText, type Member } from './county/model';
import type { Layer } from './city/overlay';
import { useCallback, useMemo, useEffect, useRef, useState } from 'react';
import type { AtlasFrames, TownAtlas } from '@aivilization/observability';
import {
  Snowflake,
  TrafficCone,
  Bus,
  Flame,
  Building2,
  Newspaper,
  Users,
  Store,
  Search,
  Plus,
  Minus,
  Rotate3d,
  Scan,
  Tags,
  Play,
  Pause,
  Radio,
  StepForward,
  SunSnow,
  MoonStar,
  Sunset,
  House,
  Coins,
} from 'lucide-react';
import { keepToken, storedToken } from './token';
import { simClock } from '../logic/format';
import { Details, DirectoryList, type Directory } from './Details';
import { Bulletin } from './Bulletin';
import { Gazette, type Edition } from './Gazette';
import { chronicle, growth } from './chronicle';
import { houseStory, winterScene, type Scenery } from './scene';
import { winterLight } from './city/light';
import { styleOf } from './city/plan';
import { StreetNotes } from './StreetNotes';
import { Heard } from './Heard';
import { frameAt, framesThrough, playbackDuration, playbackTime } from './playback';
import { readAtlas, readFrames, readLot, readSteps } from './source';
import { StreetPanel } from './StreetPanel';
import { isStreet, layerTitle } from './street';
import type { Lots } from './Details';
import { DayStrip } from './DayStrip';
import { Person } from './Person';
import type { GoTo } from './Story';
import { dates } from './day';
import { tripStory } from './roads';
import type { Selection } from './selection';
import './atlas.css';
import { Perspectives, TownWire, type Mode } from './Perspectives';
import './street.css';

/** One town of the county: its last frame, and every frame before it to go back to. */
export default function AtlasApp({ member }: { member: Member }) {
  const { focus, cache, travel } = member;
  const town = member.town.id;
  const loading = member.reading !== undefined && !member.reading.ready;
  const [token, connect] = useState(storedToken);
  const [error, fail] = useState('');
  const [data, setData] = useState<TownAtlas>();
  const news = useMemo(() => (data ? chronicle(data) : undefined), [data]);
  const [edition, publish] = useState<Edition | '统计' | null>(() =>
    focus?.resident === undefined && (!!focus || window.innerWidth > 1000) ? '日报' : null,
  );
  /** The timeline as far as the town's records are read. */
  const [timeline, setTimeline] = useState<AtlasFrames | undefined>(() => cache.get(town));
  const frames = useMemo(
    () => (timeline ? framesThrough(timeline.frames, timeline.commit, timeline.at) : []),
    [timeline],
  );
  const [cursor, seek] = useState<number | null>(null);
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [target, setTarget] = useState<Selection | null>(
    focus?.resident === undefined ? null : { kind: 'person', id: focus.resident },
  );
  const [follow, setFollow] = useState(focus?.resident !== undefined);
  const [back, remember] = useState<string>();
  const [lens, setLens] = useState<{
    frame: TownAtlas;
    mode: Mode;
    pair?: { commit: number; other: string };
  }>();
  /** The story that is being followed back: the commit it was read at, and which of them. */
  const [pinned, pin] = useState<{ commit: number; thread?: string }>();
  /** Where in another town a story led here from. */
  const [cameFrom, comeFrom] = useState(focus?.from);
  const [steps, setSteps] = useState<readonly number[]>();
  const [dayError, setDayError] = useState('');
  const [travelAt, sampleTravel] = useState<number>();
  const pending = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    pending.current?.abort();
    play(false);
    setSteps(undefined);
    setDayError('');
  }, []);
  useEffect(() => () => pending.current?.abort(), []);
  const [directory, open] = useState<Directory | null>(null);
  const [layer, setLayer] = useState<Layer>('streets');
  const street = isStreet(layer) ? layer : undefined;
  const latest = useRef<TownAtlas | undefined>(undefined);
  const [labels, showLabels] = useState(false);
  const [fallback, flat] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    overlay = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof winterScene> | null>(null);
  const focusBuilding = useRef<string | undefined>(undefined);
  const [scenery, touch] = useState<Scenery | null>(null);
  const select = useCallback(
    (s: Selection | null) => {
      focusBuilding.current = undefined;
      touch(null);
      stop();
      if (s?.kind !== 'person') sampleTravel(undefined);
      remember(undefined);
      pin(undefined);
      comeFrom(undefined);
      setTarget(s);
      publish(null);
      open(null);
      setFollow(s?.kind === 'person');
    },
    [stop],
  );
  const resident = target?.kind === 'person' ? target.id : undefined;
  const current = cursor === null ? frames.length - 1 : Math.floor(cursor);
  const subframe = cursor === null ? 0 : cursor - current;
  const commit = cursor === null ? null : (frames[current]?.commit ?? null);
  /** The commit to show, the last one read where none is chosen. */
  const wanted = commit ?? timeline?.commit;
  const ready = !!data;
  const frameOf = useCallback((c: number) => frameAt(frames, c), [frames]);
  const go = useCallback<GoTo>(
    (step, from, person, thread) => {
      if (step.town !== undefined) {
        const story = thread === undefined ? {} : { thread };
        travel(step.town, {
          commit: step.commit,
          ...(person === undefined ? {} : { resident: person }),
          ...story,
          from: {
            town,
            focus: { commit: from, ...(resident === undefined ? {} : { resident }), ...story },
          },
        });
        return;
      }
      if (person !== undefined && person !== resident) select({ kind: 'person', id: person });
      stop();
      sampleTravel(undefined);
      pin((before) => ({
        commit: before?.commit ?? from,
        ...((thread ?? before?.thread) ? { thread: thread ?? before!.thread! } : {}),
      }));
      seek(frameOf(step.commit));
      if (person !== undefined) setFollow(true);
    },
    [frameOf, resident, select, stop, town, travel],
  );
  // A completed project gains a street address. Keep the camera on its building across that boundary.
  useEffect(() => {
    if (target?.kind !== 'site' || !data) return;
    const project = data.sites.find((s) => s.id === target.id)?.building;
    if (project) focusBuilding.current = project.id;
    else if (focusBuilding.current) {
      const replacement = data.sites.find((s) => s.building?.id === focusBuilding.current);
      if (replacement) setTarget({ kind: 'site', id: replacement.id });
    }
  }, [data, target]);
  const at =
    travelAt ??
    (data
      ? cursor === null
        ? Math.max(data.at, timeline?.at ?? 0)
        : data.commit === commit
          ? playbackTime(data, frames[current + 1], subframe)
          : data.at
      : 0);
  const light = winterLight(at);
  const day = simClock(data?.at ?? 0).day + 1;
  const days = useMemo(() => dates(frames, day), [frames, day]);
  /** Whether somebody has chosen what to look at; until then the town opens where it is liveliest. */
  const placed = useRef(false);
  useEffect(() => {
    document.title = nameOf(town) + ' · AIvilization';
    document.documentElement.lang = 'zh-CN';
    const url = new URL(location.href);
    url.searchParams.delete('token');
    history.replaceState(null, '', url);
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) select(null);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [select, town]);

  // The timeline comes by itself: as far as it is read now, and the rest once everything is.
  const have = useRef(timeline);
  const standing = useRef(cursor);
  standing.current = cursor;
  useEffect(() => {
    if (!token) return;
    keepToken(token);
    const abort = new AbortController();
    void readFrames(token, town, have.current?.frames.at(-1)?.commit, abort.signal)
      .then((next) => {
        const before = have.current;
        const whole = { ...next, frames: [...(before?.frames ?? []), ...next.frames] };
        const all = framesThrough(whole.frames, whole.commit, whole.at);
        have.current = whole;
        cache.set(town, whole);
        setTimeline(whole);
        fail('');
        if (!placed.current) {
          const to = focus?.commit ?? (loading ? undefined : next.opening);
          // A moment that is not read yet is waited for.
          if (to !== undefined && (to <= whole.commit || !loading)) {
            seek(frameAt(all, to));
            placed.current = true;
          }
        } else if (before && standing.current === null)
          // The end has moved on; whoever was looking at it stays where they were.
          seek(all.findIndex((f) => f.commit >= before.commit));
      })
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        fail(e instanceof Error ? e.message : String(e));
        connect('');
      });
    return () => abort.abort();
  }, [token, town, loading, focus, cache]);
  // What somebody does in the meantime is theirs to keep.
  useEffect(() => {
    if (cursor !== null || (target && !focus)) placed.current = true;
  }, [cursor, target, focus]);

  useEffect(() => {
    if (!token || wanted === undefined) return;
    const commitOfNow = wanted;
    const abort = new AbortController();
    async function load() {
      try {
        const next = await readAtlas(token, commitOfNow, resident, abort.signal, town, street);
        if (abort.signal.aborted) return;
        const keyframes = framesThrough(frames, next.commit, next.at);
        setData((previous) =>
          previous?.commit === next.commit &&
          previous.street?.layer === next.street?.layer &&
          previous.resident?.residentId === next.resident?.residentId &&
          JSON.stringify(previous.activityDay?.subject) ===
            JSON.stringify(next.activityDay?.subject)
            ? previous
            : { ...next, keyframes },
        );
        fail('');
      } catch (e) {
        if (!abort.signal.aborted) {
          fail(e instanceof Error ? e.message : String(e));
          play(false);
          setData(undefined);
          connect('');
          seek(null);
          setTimeline(undefined);
          have.current = undefined;
          select(null);
          showLabels(false);
        }
      }
    }
    const timer = window.setTimeout(() => void load(), commit === null ? 0 : 45);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [token, commit, wanted, frames, resident, select, town, street]);

  useEffect(() => {
    if (!playing || !data || data.commit !== commit) return;
    if (steps) {
      if (!steps.length) return;
      const next = steps.find((index) => index > current);
      if (next === undefined) {
        stop();
        return;
      }
      const trip = data.people.find((p) => p.residentId === resident)?.journey;
      const start = travelAt ?? data.at;
      const until = trip ? Math.min(frames[next]!.at, trip.arrivesAt) : start;
      const duration =
        (until > start ? Math.min(6000, 1200 + (until - start) / 1000) : 1700) / speed;
      const since = performance.now();
      const timer = window.setInterval(() => {
        const fraction = (performance.now() - since) / duration;
        if (fraction >= 1) {
          clearInterval(timer);
          sampleTravel(undefined);
          seek(next);
        } else if (until > start) sampleTravel(Math.floor(start + (until - start) * fraction));
      }, 50);
      return () => clearInterval(timer);
    }
    if (current >= frames.length - 1) {
      play(false);
      return;
    }
    const duration =
      playbackDuration(data, frames[current + 1]!, follow ? resident : undefined) / speed;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const elapsed = now - last;
      last = now;
      seek((index) => (index === null ? null : Math.min(current + 1, index + elapsed / duration)));
    }, 50);
    return () => clearInterval(timer);
  }, [current, playing, speed, frames, data, commit, follow, resident, steps, stop]);

  useEffect(() => {
    if (!ready || !canvas.current || !overlay.current) return;
    if (
      !canvas.current.getContext('webgl2', {
        antialias: false,
        powerPreference: 'high-performance',
      })
    ) {
      flat(true);
      publish(null);
      open('地点');
      return;
    }
    // A building on a granted parcel opens as its parcel, so dragging time never loses it.
    const pick = (s: Selection | null) => {
      const parcel =
        s?.kind === 'site'
          ? latest.current?.sites.find((x) => x.id === s.id)?.building?.parcel
          : '';
      select(parcel ? { kind: 'parcel', id: parcel } : s);
    };
    const view = winterScene(canvas.current, overlay.current, town, pick, touch, () =>
      setFollow(false),
    );
    scene.current = view;
    return () => {
      view.dispose();
      scene.current = null;
    };
  }, [ready, select, town]);
  useEffect(() => {
    if (data && news && (commit === null || data.commit === commit))
      scene.current?.update(data, target, follow, news, !!edition || !!street, layer);
  }, [data, target, follow, commit, news, edition, layer, street]);

  useEffect(() => {
    if (data) scene.current?.sample(at);
  }, [at, data, target, follow]);
  latest.current = data;
  const head = frames.at(-1)?.commit ?? data?.commit ?? 0;
  const lots = useMemo<Lots>(() => {
    return {
      head,
      read: (subject, until, signal) =>
        readLot(token, subject, simClock(latest.current?.at ?? 0).day + 1, until, signal, town),
      jump: (c) => {
        pending.current?.abort();
        play(false);
        setSteps(undefined);
        sampleTravel(undefined);
        seek(frameOf(c));
      },
      visit: (id, c) => {
        select({ kind: 'person', id });
        seek(frameOf(c));
        setFollow(true);
      },
    };
    // The day only labels the request; the history spans every day up to `head`.
  }, [frameOf, head, token, town, select]);
  if (!data || !news)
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
          <h1>{nameOf(town)}</h1>
          {error ? <p role="alert">{error}</p> : null}
          {token && !error ? (
            <p>正在读取小镇记录…{member.reading && loading ? readingText(member.reading) : ''}</p>
          ) : (
            <>
              <p>输入本次启动时打印的只读观察凭据。</p>
              <input
                name="token"
                type="password"
                autoComplete="off"
                placeholder="Observer token"
                required
              />
              <button>进入小镇</button>
            </>
          )}
        </form>
      </main>
    );

  const clock = simClock(commit !== null && data.commit > commit ? frames[current]!.at : at);
  const overview = data.overview;
  const show = (mode: Directory) => {
    select(null);
    open(directory === mode ? null : mode);
  };
  const paper = (mode: Edition | '统计') => {
    select(null);
    publish(edition === mode ? null : mode);
  };
  const jump = (index: number | null) => {
    stop();
    pin(undefined);
    sampleTravel(undefined);
    seek(index);
  };
  const togglePlay = () => {
    if (playing) {
      stop();
      return;
    }
    if (resident && data.activityDay && days.end >= 0) {
      if (cursor === null) seek(current);
      const abort = new AbortController();
      pending.current = abort;
      setDayError('');
      play(true);
      setSteps([]);
      const last = frames[days.end]!.commit;
      void readSteps(token, resident, day, last, abort.signal, town)
        .then((commits) => {
          if (abort.signal.aborted) return;
          const ids = new Set(commits);
          const nodes = frames.flatMap((f, i) => (ids.has(f.commit) ? [i] : []));
          if (!nodes.length) {
            stop();
            setDayError('这一天还没有活动记录。');
            return;
          }
          const start = current >= nodes.at(-1)! ? nodes[0]! : current;
          if (start !== current) sampleTravel(undefined);
          seek(start);
          setSteps(nodes);
          setFollow(true);
        })
        .catch(() => {
          if (!abort.signal.aborted) {
            stop();
            setDayError('读取回放节点失败。');
          }
        });
      return;
    }
    if (current >= frames.length - 1) seek(0);
    sampleTravel(undefined);
    play(!playing);
  };
  return (
    <main
      className={commit !== null && data.commit > commit ? 'atlas at-rewinding' : 'atlas'}
      data-style={styleOf(town)}
    >
      <canvas
        ref={canvas}
        className="at-scene"
        aria-label="三维小镇，拖动平移，滚轮缩放。可从名录选择任意居民或地点。"
      />
      <canvas ref={overlay} className="at-overlay" aria-hidden="true" />
      {scenery && typeof scenery.what !== 'string' && 'house' in scenery.what && (
        <p className="at-scenery at-glass" style={{ left: scenery.x, top: scenery.y }}>
          <b>普通住户</b>
          {houseStory(scenery.what.house)}
        </p>
      )}
      {scenery && typeof scenery.what !== 'string' && 'trip' in scenery.what && (
        <p className="at-scenery at-glass" style={{ left: scenery.x, top: scenery.y }}>
          <b>{tripStory(data, scenery.what.trip, news.name).title}</b>
          {tripStory(data, scenery.what.trip, news.name).text}
        </p>
      )}
      {scenery && typeof scenery.what !== 'string' && 'text' in scenery.what && (
        <Heard
          said={scenery.what}
          x={scenery.x}
          y={scenery.y}
          name={news.name}
          close={() => touch(null)}
          visit={(id) => select({ kind: 'person', id })}
        />
      )}
      {scenery && typeof scenery.what === 'string' && (
        <p className="at-scenery at-glass" style={{ left: scenery.x, top: scenery.y }}>
          <b>布景</b>
          {scenery.what}是为了好看加的背景，不在镇上的记录里。
        </p>
      )}
      <header className="at-top">
        <div className="at-stats at-glass">
          <button onClick={() => show('居民')}>
            <Users />
            <span>
              在镇居民<b>{data.people.length}</b>
            </span>
          </button>
          <section className="at-growth" aria-label="建镇以来">
            <small>建镇以来</small>
            {growth.map((topic) => (
              <button key={topic} aria-pressed={edition === topic} onClick={() => paper(topic)}>
                <span>
                  {topic}
                  <b>{news.counts[topic]}</b>
                </span>
              </button>
            ))}
          </section>
          <button onClick={() => show('商户')}>
            <Store />
            <span>
              营业企业<b>{overview.enterprises.open}</b>
            </span>
          </button>
        </div>
        <div className="at-links at-glass">
          <button
            className="at-read"
            aria-label="日报"
            title="日报"
            aria-pressed={!!edition && edition !== '统计'}
            onClick={() => paper('日报')}
          >
            <Newspaper />
            <span>日报</span>
          </button>
          <button title="小镇名录" aria-label="小镇名录" onClick={() => show('居民')}>
            <Search />
            <span>名录</span>
          </button>
        </div>
      </header>
      {fallback ? (
        <p className="at-fallback">此浏览器无法使用 WebGL 2，请用名录查阅记录。</p>
      ) : null}
      {member.reading && loading && (
        <p className="at-reading at-glass" role="status">
          <b>正在读这个镇的记录</b> {readingText(member.reading)}
          <progress max={member.reading.total} value={member.reading.read} />
          读完的部分已经可以看了
        </p>
      )}
      <TownWire
        data={data}
        open={() => {
          stop();
          setLens({ frame: data, mode: '镇上动态' });
        }}
      />
      {lens && (
        <Perspectives
          initial={lens.frame}
          mode={lens.mode}
          pair={lens.pair}
          token={token}
          town={town}
          person={resident}
          close={() => setLens(undefined)}
          locate={(id, c) => {
            setLens(undefined);
            select({ kind: 'site', id });
            lots.jump(c);
          }}
        />
      )}
      <Bulletin
        issues={data.townStats?.bulletins ?? []}
        open={edition === '统计'}
        toggle={() => paper('统计')}
      />
      {edition && edition !== '统计' && (
        <Gazette
          key={edition + news.today}
          data={data}
          news={news}
          mode={edition}
          open={publish}
          select={select}
          frames={frames}
          jump={jump}
          token={token}
          town={town}
          still={!playing}
          go={go}
          visit={(story) => {
            const index = frames.findIndex((f) => f.commit === story.commit);
            if (index >= 0) jump(index);
            select(story.target);
            if (story.topic === '公报' && story.target.kind === 'site') {
              select(null);
              publish('统计');
            }
          }}
        />
      )}
      {directory ? (
        <DirectoryList news={news} data={data} select={select} mode={directory} change={open} />
      ) : null}
      {resident && (
        <Person
          key={resident}
          id={resident}
          data={data}
          news={news}
          at={pinned?.commit ?? data.commit}
          still={!playing}
          token={token}
          town={town}
          thread={pinned?.thread ?? focus?.thread}
          follow={follow}
          toggle={() => setFollow((v) => !v)}
          select={select}
          go={go}
          back={
            pinned && data.commit !== pinned.commit
              ? () => {
                  seek(frameOf(pinned.commit));
                  pin(undefined);
                }
              : undefined
          }
          cameFrom={
            cameFrom && !pinned
              ? {
                  name: nameOf(cameFrom.town),
                  back: () => travel(cameFrom.town, cameFrom.focus),
                }
              : undefined
          }
          mind={() => {
            stop();
            setLens({ frame: data, mode: '内心世界' });
          }}
        />
      )}
      {resident && data.people.some((p) => p.residentId === resident) ? (
        <DayStrip
          id={resident}
          news={news}
          data={data}
          back={back}
          days={days}
          jump={jump}
          error={dayError}
          follow={follow}
          toggle={() => setFollow((v) => !v)}
          compare={(commit, other) => {
            stop();
            setLens({ frame: data, mode: '多方视角', pair: { commit, other } });
          }}
          mind={() => {
            stop();
            setLens({ frame: data, mode: '内心世界' });
          }}
          close={() => select(null)}
          select={(id) => {
            if (cursor === null) seek(current);
            select({ kind: 'person', id });
            remember(resident);
          }}
          go={(seq) => {
            const index = frames.findIndex((f) => f.commit === seq);
            if (index >= 0) {
              jump(index);
              setFollow(true);
            }
          }}
        />
      ) : target && !resident ? (
        <Details
          lots={lots}
          news={news}
          key={target.kind + target.id}
          data={data}
          select={select}
          target={target}
          books={{
            token,
            town,
            at: pinned?.commit ?? data.commit,
            shown: data.commit,
            go,
          }}
        />
      ) : null}
      {!edition && !directory && !target && street && (
        <StreetPanel
          data={data}
          news={news}
          layer={street}
          select={select}
          visit={lots.visit}
          close={() => setLayer('streets')}
        />
      )}
      {!edition && !directory && !target && !street && (
        <StreetNotes
          name={news.name}
          data={data}
          time={at}
          target={target}
          select={(s) => {
            select(s);
            if (s.kind === 'person') setFollow(true);
          }}
          revisit={(index) => {
            setFollow(true);
            seek(index);
            play(true);
          }}
        />
      )}
      <nav className="at-tools at-glass" aria-label="视角">
        <button aria-label="放大" title="放大" onClick={() => scene.current?.command('in')}>
          <Plus />
        </button>
        <button aria-label="缩小" title="缩小" onClick={() => scene.current?.command('out')}>
          <Minus />
        </button>
        <button aria-label="旋转" title="旋转" onClick={() => scene.current?.command('rotate')}>
          <Rotate3d />
        </button>
        <button
          aria-label="全镇"
          title="全镇"
          onClick={() => {
            select(null);
            scene.current?.command('reset');
          }}
        >
          <Scan />
        </button>
        <button
          aria-label="地名"
          title="地名"
          aria-pressed={labels}
          onClick={() => {
            showLabels(!labels);
            scene.current?.command('labels');
          }}
        >
          <Tags />
        </button>
        {data.map && (
          <>
            <button
              aria-label="镇中心"
              title="镇中心"
              onClick={() => {
                select(null);
                scene.current?.command('core');
              }}
            >
              <Building2 />
            </button>
            <button
              aria-label="公交线路"
              title="公交线路"
              aria-pressed={layer === 'bus'}
              onClick={() => setLayer(layer === 'bus' ? 'streets' : 'bus')}
            >
              <Bus />
            </button>
            <button
              aria-label="谁住进来"
              title="谁住进来"
              aria-pressed={layer === 'homes'}
              onClick={() => setLayer(layer === 'homes' ? 'streets' : 'homes')}
            >
              <House />
            </button>
            <button
              aria-label="谁来做买卖"
              title="谁来做买卖"
              aria-pressed={layer === 'shops'}
              onClick={() => setLayer(layer === 'shops' ? 'streets' : 'shops')}
            >
              <Store />
            </button>
            <button
              aria-label="钱花到哪"
              title="钱花到哪"
              aria-pressed={layer === 'money'}
              onClick={() => setLayer(layer === 'money' ? 'streets' : 'money')}
            >
              <Coins />
            </button>
            <button
              aria-label="这一小时的路况"
              title="这一小时的路况"
              aria-pressed={layer === 'roads'}
              onClick={() => setLayer(layer === 'roads' ? 'streets' : 'roads')}
            >
              <TrafficCone />
            </button>
            {data.sites.some((s) => s.footfall) && (
              <button
                aria-label="今日客流"
                title="今日客流"
                aria-pressed={layer === 'heat'}
                onClick={() => setLayer(layer === 'heat' ? 'streets' : 'heat')}
              >
                <Flame />
              </button>
            )}
          </>
        )}
      </nav>
      {data.map && layer !== 'streets' && (
        <div className="at-map-key at-glass">
          {street ? (
            <div className="at-key">
              <b>{layerTitle[street]}</b>
              {street === 'homes'
                ? ' · 青色有搬入记录，橙色今天搬入，灰色开镇即住或未见搬入'
                : street === 'shops'
                  ? ' · 过＝路过 进＝进店 成＝成交单数'
                  : ' · 青镇内 橙邻镇 紫县外 · 线宽按金额'}
            </div>
          ) : layer === 'heat' ? (
            '今日经过人数 · 按地点去重'
          ) : layer === 'roads' ? (
            '这一小时的路况 · 绿不堵 黄稍慢 橙慢 红很慢 · 越粗人车越多'
          ) : (
            data.map.transitLines.map((l) => (
              <div key={l.name}>
                {l.name} · 每 {l.headwayMs / 60000} 分钟
              </div>
            ))
          )}
        </div>
      )}
      <section className="at-timeline at-glass" aria-label="回放控制">
        <div className="at-clock">
          {light.label === '夜晚' ? (
            <MoonStar />
          ) : light.label === '白昼' ? (
            <SunSnow />
          ) : (
            <Sunset />
          )}
          <div>
            <small>
              第 {clock.day + 1} 天 · {light.label}
            </small>
            <b>{clock.short}</b>
          </div>
        </div>
        <button
          className="at-play"
          aria-label={playing ? '暂停' : resident ? '连播当天' : '播放'}
          title={resident ? '按当天变化连播' : '播放'}
          disabled={frames.length < 2 || (commit !== null && data.commit !== commit && !playing)}
          onClick={togglePlay}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          className="at-step"
          aria-label="下一帧"
          onClick={() => jump(Math.min(current + 1, frames.length - 1))}
        >
          <StepForward />
        </button>
        <div className="at-track">
          <div>
            <span>
              {commit !== null && data.commit > commit
                ? '正在回到'
                : cursor === null
                  ? '最新记录'
                  : '回放 ' + clock.label}{' '}
              · #{commit ?? data.commit}
            </span>
            <span>
              {current + 1} / {frames.length} 帧
            </span>
          </div>
          <input
            type="range"
            aria-label="提交时间轴"
            min="0"
            max={frames.length - 1}
            step={0.001}
            value={cursor ?? current}
            onChange={(e) => jump(+e.target.value)}
          />
        </div>
        <button
          className="at-speed"
          aria-label="回放速度"
          onClick={() => setSpeed(speed === 4 ? 1 : speed * 2)}
        >
          {speed}×
        </button>
        <button className="at-live" aria-pressed={cursor === null} onClick={() => jump(null)}>
          <Radio />
          末帧
        </button>
      </section>
      <footer>
        {data.map
          ? '居民、店铺、街上的人和车都来自镇上记录，点开看从哪来去哪 · 船、火车、停着的车、牲口和摆设是布景'
          : '路线为示意'}{' '}
        · 只读
      </footer>
    </main>
  );
}
