import { useCallback, useEffect, useRef, useState } from 'react';
import type { TownAtlas } from '@aivilization/observability';
import {
  Snowflake,
  Coins,
  Users,
  Store,
  ChartNoAxesCombined,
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
  ArrowLeftRight,
} from 'lucide-react';
import { OBSERVER_TOKEN_KEY, readSourceConfig } from '../source';
import { formatAmount, simClock } from '../logic/format';
import { Details, DirectoryList, type Directory } from './Details';
import { winterScene } from './scene';
import { readAtlas } from './source';
import type { Selection } from './layout';
import './atlas.css';

export default function AtlasApp() {
  const [config] = useState(() => readSourceConfig(new URL(location.href), sessionStorage).config);
  const [token, connect] = useState(config.token);
  const [error, fail] = useState('');
  const [data, setData] = useState<TownAtlas>();
  const [frames, setFrames] = useState<TownAtlas['keyframes']>([]);
  const [cursor, seek] = useState<number | null>(null);
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [target, setTarget] = useState<Selection | null>(null);
  const [follow, setFollow] = useState(false);
  const [directory, open] = useState<Directory | null>(null);
  const [labels, showLabels] = useState(false);
  const [fallback, flat] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    airCanvas = useRef<HTMLCanvasElement>(null),
    overlay = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof winterScene> | null>(null);
  const select = useCallback((s: Selection | null) => {
    setTarget(s);
    open(null);
    setFollow(false);
  }, []);
  const resident = target?.kind === 'person' ? target.id : undefined;
  const current = cursor ?? frames.length - 1;
  const commit = cursor === null ? null : (frames[cursor]?.commit ?? null);
  const ready = !!data;
  const startPaused = useRef(config.mode === 'replay');
  useEffect(() => {
    document.title = '冬日小镇 · AIvilization';
    document.documentElement.lang = 'zh-CN';
    const url = new URL(location.href);
    url.searchParams.delete('token');
    history.replaceState(null, '', url);
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') select(null);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [select]);

  useEffect(() => {
    if (!token) return;
    sessionStorage.setItem(OBSERVER_TOKEN_KEY, token);
    const abort = new AbortController();
    let timer: number;
    async function load() {
      try {
        const next = await readAtlas(token, commit, resident, abort.signal);
        if (abort.signal.aborted) return;
        setData((previous) =>
          previous?.commit === next.commit &&
          previous.resident?.residentId === next.resident?.residentId
            ? previous
            : next,
        );
        fail('');
        if (commit === null) {
          setFrames(next.keyframes);
          if (startPaused.current) {
            startPaused.current = false;
            seek(next.keyframes.length - 1);
          }
        }
        if (commit === null) timer = window.setTimeout(() => void load(), config.pollIntervalMs);
      } catch (e) {
        if (!abort.signal.aborted) {
          fail(e instanceof Error ? e.message : String(e));
          play(false);
          setData(undefined);
          connect('');
          seek(null);
          setFrames([]);
          select(null);
          showLabels(false);
        }
      }
    }
    timer = window.setTimeout(() => void load(), commit === null ? 0 : 45);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [token, commit, resident, config, select]);

  useEffect(() => {
    if (!playing || data?.commit !== commit) return;
    if (current >= frames.length - 1) {
      play(false);
      return;
    }
    const timer = setTimeout(() => seek(current + 1), 900 / speed);
    return () => clearTimeout(timer);
  }, [current, playing, speed, frames.length, data, commit]);

  useEffect(() => {
    if (!ready || !canvas.current || !overlay.current || !airCanvas.current) return;
    if (!canvas.current.getContext('webgl2', { antialias: true })) {
      flat(true);
      open('地点');
      return;
    }
    const view = winterScene(canvas.current, overlay.current, airCanvas.current, select, () =>
      setFollow(false),
    );
    scene.current = view;
    return () => {
      view.dispose();
      scene.current = null;
    };
  }, [ready, select]);
  useEffect(() => {
    if (data) scene.current?.update(data, target, follow);
  }, [data, target, follow]);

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
          <h1>冬日小镇</h1>
          {error ? <p role="alert">{error}</p> : null}
          {token && !error ? (
            <p>正在读取小镇记录…</p>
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

  const clock = simClock(data.at);
  const overview = data.overview;
  const show = (mode: Directory) => {
    select(null);
    open(directory === mode ? null : mode);
  };
  const jump = (index: number | null) => {
    play(false);
    seek(index);
  };
  const togglePlay = () => {
    if (!playing && current >= frames.length - 1) seek(0);
    play(!playing);
  };
  return (
    <main className="atlas">
      <canvas
        ref={canvas}
        className="at-scene"
        aria-label="三维小镇，拖动平移，滚轮缩放。可从名录选择任意居民或地点。"
      />
      <canvas ref={airCanvas} className="at-air" aria-hidden="true" />
      <canvas ref={overlay} className="at-overlay" aria-hidden="true" />
      <div className="at-flakes" aria-hidden="true" />
      <header className="at-top">
        <div className="at-brand at-glass">
          <span>
            <Snowflake />
          </span>
          <div>
            <h1>冬日小镇</h1>
            <small>AIVILIZATION</small>
          </div>
        </div>
        <div className="at-stats at-glass">
          <button onClick={() => show('居民')}>
            <Users />
            <span>
              在镇居民<b>{data.people.length}</b>
            </span>
          </button>
          <div>
            <Coins />
            <span>
              流通货币<b>{formatAmount(overview.moneySupply, overview.currency)}</b>
            </span>
          </div>
          <button onClick={() => show('商户')}>
            <Store />
            <span>
              营业企业<b>{overview.enterprises.open}</b>
            </span>
          </button>
          <div>
            <ArrowLeftRight />
            <span>
              累计成交<b>{overview.trades.total} 笔</b>
            </span>
          </div>
        </div>
        <div className="at-links at-glass">
          <button title="小镇名录" aria-label="小镇名录" onClick={() => show('居民')}>
            <Search />
            <span>名录</span>
          </button>
          <a href="/ui/society" title="社会显微镜">
            <ChartNoAxesCombined />
            <span>分析</span>
          </a>
        </div>
      </header>
      {fallback ? (
        <p className="at-fallback">此浏览器无法使用 WebGL 2，请用名录查阅记录。</p>
      ) : null}
      {directory ? (
        <DirectoryList data={data} select={select} mode={directory} change={open} />
      ) : null}
      {target ? (
        <Details
          key={target.kind + target.id}
          data={data}
          select={select}
          target={target}
          follow={follow}
          toggle={() => setFollow((v) => !v)}
        />
      ) : null}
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
      </nav>
      <section className="at-timeline at-glass" aria-label="回放控制">
        <div className="at-clock">
          <SunSnow />
          <div>
            <small>第 {clock.day + 1} 天</small>
            <b>{clock.short}</b>
          </div>
        </div>
        <button
          className="at-play"
          aria-label={playing ? '暂停' : '播放'}
          disabled={frames.length < 2}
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
              {cursor === null ? '最新记录' : '历史回放'} · #{data.commit}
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
            value={current}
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
          实时
        </button>
      </section>
      <footer>雪夜灯光与站位为示意 · 只读</footer>
    </main>
  );
}
