/**
 * The microscope's own store. Independent of the canonical town client: it reads only the
 * observer document, never the town projection, and it exposes no write command.
 *
 * Playback is the only clock here. It advances *simulated* time by wall-clock ticks for the replay
 * cursor; it never touches the town's simulation clock and never posts anything. Rate `1×` means
 * one simulated hour per real second, so a day of a fixture town replays in about 24 seconds.
 */
import type {
  SocietyDocument,
  SocietyError,
  SocietyFrame,
  SocietyLayer,
  SocietySourceMode,
  SocietyTheme,
} from './model';
import {
  OBSERVER_TOKEN_KEY,
  createSocietySource,
  describeMode,
  parseFixtureText,
  readSourceConfig,
} from './source';
import type { FetchLike, SocietySource, SocietySourceConfig, SocietyStorage } from './source';
import { advanceCursor, clampFrameIndex, frameBounds, orderedFrames } from './logic/timeline';

export const SOCIETY_SPEEDS = [0.5, 1, 2, 4] as const;
export type SocietySpeed = (typeof SOCIETY_SPEEDS)[number];
/** Simulated milliseconds per real second at 1× (one hour of town time per second). */
export const SIM_MS_PER_REAL_SECOND = 3_600_000;
const TICK_MS = 120;

export type SocietySnapshot = {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly loading: boolean;
  readonly mode: SocietySourceMode;
  readonly document: SocietyDocument | null;
  readonly frames: readonly SocietyFrame[];
  readonly cursorAt: number;
  readonly playing: boolean;
  readonly speed: number;
  readonly loop: boolean;
  readonly layer: SocietyLayer;
  readonly selectedResidentId: string | null;
  readonly selectedEnterpriseId: string | null;
  readonly drawerOpen: boolean;
  readonly theme: SocietyTheme;
  readonly sourceLabel: string;
  readonly sourceDetail: string;
  readonly tokenSet: boolean;
  readonly errors: readonly SocietyError[];
  readonly notices: readonly string[];
  readonly lastLoadedAt: number;
};

export type SocietyActions = {
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  setLayer(layer: SocietyLayer): void;
  selectResident(residentId: string | null): void;
  selectEnterprise(enterpriseId: string | null): void;
  setDrawer(open: boolean): void;
  setCursorIndex(index: number): void;
  setPlaying(playing: boolean): void;
  togglePlaying(): void;
  setSpeed(speed: number): void;
  toggleLoop(): void;
  setMode(mode: SocietySourceMode): void;
  setToken(token: string): void;
  setFixtureUrl(url: string): void;
  loadFixtureText(text: string, name?: string): void;
  toggleTheme(): void;
};

export type SocietyClient = SocietyActions & {
  subscribe(listener: () => void): () => void;
  getSnapshot(): SocietySnapshot;
  getConfig(): SocietySourceConfig;
};

export type SocietyClientDeps = {
  readonly url?: URL;
  readonly storage?: SocietyStorage;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
  readonly setIntervalImpl?: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearIntervalImpl?: (handle: ReturnType<typeof setInterval>) => void;
};

function browserUrl(): URL {
  if (typeof window === 'undefined') return new URL('http://localhost/ui/society');
  return new URL(window.location.href);
}

function browserStorage(): SocietyStorage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function currentTheme(): SocietyTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function clampCursor(frames: readonly SocietyFrame[], at: number): number {
  if (frames.length === 0) return 0;
  const bounds = frameBounds(frames);
  return Math.min(bounds.to, Math.max(bounds.from, Number.isFinite(at) ? at : bounds.from));
}

export function createSocietyClient(deps: SocietyClientDeps = {}): SocietyClient {
  const now = deps.now ?? (() => Date.now());
  const setIntervalImpl = deps.setIntervalImpl ?? ((callback, ms) => setInterval(callback, ms));
  const clearIntervalImpl = deps.clearIntervalImpl ?? ((handle) => clearInterval(handle));
  const storage = deps.storage ?? browserStorage();
  const { config: initialConfig, issues } = readSourceConfig(deps.url ?? browserUrl(), storage);
  let config: SocietySourceConfig = initialConfig;
  let source: SocietySource = createSocietySource(config, {
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
  let snapshot: SocietySnapshot = {
    status: 'idle',
    loading: false,
    mode: config.mode,
    document: null,
    frames: [],
    cursorAt: 0,
    playing: false,
    speed: 1,
    loop: false,
    layer: 'life',
    selectedResidentId: null,
    selectedEnterpriseId: null,
    drawerOpen: false,
    theme: currentTheme(),
    sourceLabel: source.describe().label,
    sourceDetail: source.describe().detail,
    tokenSet: config.token.length > 0,
    errors: [],
    notices: issues.map((issue) => issue.message),
    lastLoadedAt: 0,
  };
  const listeners = new Set<() => void>();
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let stopped = true;
  let loading = false;
  let lastTick = 0;

  const publish = (patch: Partial<SocietySnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener());
  };

  const stopTimers = () => {
    if (pollTimer !== undefined) {
      clearIntervalImpl(pollTimer);
      pollTimer = undefined;
    }
    if (tickTimer !== undefined) {
      clearIntervalImpl(tickTimer);
      tickTimer = undefined;
    }
  };

  const restartSource = () => {
    source = createSocietySource(config, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });
    const described = describeMode(config);
    publish({
      mode: config.mode,
      sourceLabel: described.label,
      sourceDetail: described.detail,
      tokenSet: config.token.length > 0,
    });
  };

  const applyDocument = (document: SocietyDocument) => {
    const frames = orderedFrames(document.frames);
    const bounds = frameBounds(frames);
    const mode = config.mode;
    const firstLoad = snapshot.document === null;
    const at =
      mode === 'live'
        ? bounds.to
        : firstLoad
          ? bounds.from
          : clampCursor(frames, snapshot.cursorAt);
    const stillPresent =
      snapshot.selectedResidentId !== null &&
      (document.residents.some((card) => card.residentId === snapshot.selectedResidentId) ||
        frames.some((frame) =>
          frame.people.some((person) => person.residentId === snapshot.selectedResidentId),
        ));
    const firstResident =
      document.residents[0]?.residentId ?? frames[0]?.people[0]?.residentId ?? null;
    const selected = stillPresent ? snapshot.selectedResidentId : firstLoad ? firstResident : null;
    const enterpriseStillPresent =
      snapshot.selectedEnterpriseId !== null &&
      document.w1?.enterprises.some(
        (enterprise) => enterprise.enterpriseId === snapshot.selectedEnterpriseId,
      ) === true;
    const selectedEnterprise = enterpriseStillPresent
      ? snapshot.selectedEnterpriseId
      : (document.w1?.enterprises[0]?.enterpriseId ?? null);
    publish({
      status: 'ready',
      loading: false,
      document,
      frames,
      cursorAt: at,
      selectedResidentId: selected,
      selectedEnterpriseId: selectedEnterprise,
      errors: [],
      lastLoadedAt: now(),
    });
  };

  const refresh = async () => {
    if (loading) return;
    // A locally picked fixture has no URL to re-read; the loaded document is the current one.
    if (config.mode === 'fixture' && !config.fixtureUrl && snapshot.document !== null) return;
    loading = true;
    publish({ loading: true, status: snapshot.document ? 'ready' : 'loading' });
    try {
      const document = await source.load();
      applyDocument(document);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      publish({
        loading: false,
        status: snapshot.document ? 'ready' : 'error',
        errors: [{ kind: 'load', message }],
      });
    } finally {
      loading = false;
    }
  };

  const startTicker = () => {
    if (tickTimer !== undefined) return;
    lastTick = now();
    tickTimer = setIntervalImpl(() => {
      const current = snapshot;
      if (!current.playing || current.frames.length < 2) return;
      const tick = now();
      const elapsed = Math.min(1_000, Math.max(0, tick - lastTick));
      lastTick = tick;
      const bounds = frameBounds(current.frames);
      const advanced = advanceCursor(
        current.cursorAt,
        elapsed * current.speed * (SIM_MS_PER_REAL_SECOND / 1_000),
        bounds,
        current.loop,
      );
      publish({
        cursorAt: advanced.at,
        ...(advanced.ended && !current.loop ? { playing: false } : {}),
      });
    }, TICK_MS);
  };

  const startPolling = () => {
    if (config.mode !== 'live' || pollTimer !== undefined) return;
    pollTimer = setIntervalImpl(() => {
      void refresh();
    }, config.pollIntervalMs);
  };

  const stopPolling = () => {
    if (pollTimer === undefined) return;
    clearIntervalImpl(pollTimer);
    pollTimer = undefined;
  };

  const clampSpeed = (speed: number): number => {
    if (!Number.isFinite(speed)) return 1;
    return Math.min(8, Math.max(0.25, speed));
  };

  const setPlaying = (playing: boolean) => {
    if (playing) {
      const bounds = frameBounds(snapshot.frames);
      if (snapshot.frames.length < 2 || bounds.to <= bounds.from) return;
      const at = snapshot.cursorAt >= bounds.to ? bounds.from : snapshot.cursorAt;
      lastTick = now();
      publish({ playing: true, cursorAt: at });
      startTicker();
    } else publish({ playing: false });
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getConfig: () => config,
    start() {
      if (!stopped) return;
      stopped = false;
      startTicker();
      if (config.mode === 'fixture' && !config.fixtureUrl && snapshot.document === null) {
        publish({
          status: 'idle',
          loading: false,
          notices: [
            ...snapshot.notices,
            '离线夹具模式：请选择一份 society-observation-v1 JSON，或在 URL 上指定 ?fixture=<同源路径>。',
          ],
        });
        return;
      }
      void refresh();
      startPolling();
    },
    stop() {
      stopped = true;
      stopTimers();
    },
    refresh,
    setLayer(layer) {
      if (layer === snapshot.layer) return;
      publish({ layer });
    },
    selectResident(residentId) {
      publish({ selectedResidentId: residentId, drawerOpen: residentId !== null });
    },
    selectEnterprise(enterpriseId) {
      publish({ selectedEnterpriseId: enterpriseId });
    },
    setDrawer(open) {
      publish({ drawerOpen: open });
    },
    setCursorIndex(index) {
      const next = clampFrameIndex(snapshot.frames, index);
      const frame = snapshot.frames[next];
      if (!frame) return;
      publish({ cursorAt: frame.at, playing: false });
    },
    setPlaying,
    togglePlaying() {
      setPlaying(!snapshot.playing);
    },
    setSpeed(speed) {
      publish({ speed: clampSpeed(speed) });
    },
    toggleLoop() {
      publish({ loop: !snapshot.loop });
    },
    setMode(mode) {
      if (mode === config.mode) return;
      config = { ...config, mode };
      restartSource();
      publish({
        playing: false,
        selectedResidentId: null,
        selectedEnterpriseId: null,
        drawerOpen: false,
        errors: [],
      });
      if (mode === 'fixture' && !config.fixtureUrl) {
        publish({
          status: snapshot.document ? 'ready' : 'idle',
          notices: [
            '离线夹具模式：请选择一份 society-observation-v1 JSON，或使用 ?fixture=<同源路径>。',
          ],
        });
        return;
      }
      void refresh();
      if (mode === 'live') startPolling();
      else stopPolling();
    },
    setToken(token) {
      const trimmed = token.trim();
      storage?.setItem?.(OBSERVER_TOKEN_KEY, trimmed);
      config = { ...config, token: trimmed };
      restartSource();
      void refresh();
    },
    setFixtureUrl(url) {
      const trimmed = url.trim();
      config = { ...config, mode: 'fixture', fixtureUrl: trimmed };
      stopPolling();
      restartSource();
      void refresh();
    },
    loadFixtureText(text, name) {
      try {
        const document = parseFixtureText(text);
        config = { ...config, mode: 'fixture', ...(name ? { fixtureName: name } : {}) };
        stopPolling();
        restartSource();
        applyDocument(document);
        publish({
          playing: false,
          notices: [...snapshot.notices, `已载入离线夹具${name ? `：${name}` : ''}。`],
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        publish({
          status: snapshot.document ? 'ready' : 'error',
          errors: [{ kind: 'fixture', message }],
        });
      }
    },
    toggleTheme() {
      const theme: SocietyTheme = snapshot.theme === 'light' ? 'dark' : 'light';
      if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme;
      publish({ theme });
    },
  };
}
