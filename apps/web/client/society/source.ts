/**
 * Read-only data sources for the microscope.
 *
 * Three modes, one document contract:
 *
 * - `live` polls `GET /observer/v1/observation?mode=live` with the observer bearer token;
 * - `replay` asks the same endpoint for `mode=replay`, which returns the committed keyframes in
 *   commit order (the timeline then scrubs locally — no per-scrub request);
 * - `fixture` reads a `society-observation-v1` JSON document from a same-origin URL or a file the
 *   viewer picks, so the map can be exercised without a town.
 *
 * Only GETs, only same-origin URLs, no token in a URL, no write route. The observer token is kept
 * in `sessionStorage` (never `localStorage`, never a cookie) and sent as `Authorization: Bearer`.
 * A response that fails the published contract is rejected, not rendered.
 */
import { parseSocietyObservationDocument } from '@aivilization/observability';
import type { SocietyDocument, SocietySourceMode } from './model';
import { assertDocumentQuotes } from './logic/card';

export const OBSERVER_BASE = '/observer/v1';
export const OBSERVER_TOKEN_KEY = 'aivilization.observer-token';
export const DEFAULT_POLL_MS = 5_000;
export const MIN_POLL_MS = 1_000;
export const MAX_POLL_MS = 60_000;

export type SocietyStorage = {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
};

export type SocietySourceConfig = {
  readonly mode: SocietySourceMode;
  /** Same-origin path prefix, e.g. `/observer/v1`. */
  readonly baseUrl: string;
  readonly token: string;
  readonly pollIntervalMs: number;
  /** Same-origin URL of a committed fixture document, or '' when none was named. */
  readonly fixtureUrl: string;
  readonly origin: string;
  readonly fixtureName?: string;
};

export type SocietyConfigIssue = { readonly kind: string; readonly message: string };

export function isSourceMode(value: string | null | undefined): value is SocietySourceMode {
  return value === 'live' || value === 'replay' || value === 'fixture';
}

/**
 * Keep the base URL on this origin. A viewer must never be pointed at another host: that would leak
 * the observer token and turn a read-only microscope into an exfiltration path.
 */
export function normalizeObserverBase(
  value: string,
  origin: string,
): { baseUrl: string } | { error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { error: '观察者接口地址为空。' };
  if (trimmed.startsWith('//')) return { error: '观察者接口必须与页面同源（拒绝协议相对地址）。' };
  if (trimmed.startsWith('/')) return { baseUrl: trimmed.replace(/\/+$/, '') || '/' };
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== origin)
      return { error: `观察者接口必须与页面同源（拒绝 ${parsed.origin}）。` };
    return { baseUrl: parsed.pathname.replace(/\/+$/, '') || '/' };
  } catch {
    return { error: '观察者接口必须是同源路径（例如 /observer/v1）。' };
  }
}

export function clampPollInterval(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_POLL_MS;
  return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, Math.round(value)));
}

export type ReadConfigResult = {
  readonly config: SocietySourceConfig;
  readonly issues: readonly SocietyConfigIssue[];
};

/** Parse the viewer's URL and storage without touching globals outside the arguments. */
export function readSourceConfig(url: URL, storage?: SocietyStorage): ReadConfigResult {
  const params = url.searchParams;
  const issues: SocietyConfigIssue[] = [];
  const fixtureUrl = params.get('fixture') ?? '';
  const requestedMode = params.get('mode');
  const mode: SocietySourceMode = isSourceMode(requestedMode)
    ? requestedMode
    : fixtureUrl
      ? 'fixture'
      : 'live';
  const normalized = normalizeObserverBase(params.get('observer') ?? OBSERVER_BASE, url.origin);
  if ('error' in normalized) issues.push({ kind: 'observer-base', message: normalized.error });
  const storedToken = storage?.getItem(OBSERVER_TOKEN_KEY) ?? '';
  const token = params.get('token') || storedToken || '';
  const poll = params.get('pollMs');
  const pollIntervalMs = poll === null ? DEFAULT_POLL_MS : clampPollInterval(Number(poll));
  if (poll !== null && String(pollIntervalMs) !== poll)
    issues.push({
      kind: 'poll-interval',
      message: `轮询间隔已收敛到 ${pollIntervalMs} ms（允许 ${MIN_POLL_MS}–${MAX_POLL_MS}）。`,
    });
  return {
    config: {
      mode,
      baseUrl: 'error' in normalized ? OBSERVER_BASE : normalized.baseUrl,
      token,
      pollIntervalMs,
      fixtureUrl,
      origin: url.origin,
    },
    issues,
  };
}

/** Same-origin URL for a fixture; an empty value is "not selected", not an error. */
export function fixtureDocumentUrl(config: SocietySourceConfig): string {
  if (!config.fixtureUrl) return '';
  const normalized = normalizeObserverBase(config.fixtureUrl, config.origin);
  if ('error' in normalized) throw new Error(`fixture-url:${normalized.error}`);
  return config.fixtureUrl;
}

/** Build a request URL with an explicit, stable query order. */
export function observerUrl(
  config: SocietySourceConfig,
  endpoint: '/observation',
  params: Record<string, string> = {},
): string {
  const query = new URLSearchParams(params);
  const suffix = query.toString();
  return `${config.baseUrl}${endpoint}${suffix ? `?${suffix}` : ''}`;
}

export function extractObservationDocument(payload: unknown): SocietyDocument {
  const candidate =
    payload !== null && typeof payload === 'object' && 'document' in payload
      ? payload.document
      : payload;
  let document: SocietyDocument;
  try {
    document = parseSocietyObservationDocument(candidate);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`observer-response:invalid-contract:${detail}`);
  }
  assertDocumentQuotes(document.residents);
  return document;
}

export function parseFixtureText(text: string): SocietyDocument {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    throw new Error(`fixture-json:${error instanceof Error ? error.message : '无法解析 JSON'}`);
  }
  return extractObservationDocument(payload);
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SocietySource = {
  readonly config: SocietySourceConfig;
  describe(): { readonly label: string; readonly detail: string };
  load(signal?: AbortSignal): Promise<SocietyDocument>;
  /** Parse a fixture the viewer picked locally; does not touch the network. */
  loadText(text: string, name?: string): SocietyDocument;
};

export function describeMode(config: SocietySourceConfig): {
  readonly label: string;
  readonly detail: string;
} {
  if (config.mode === 'fixture')
    return {
      label: '离线夹具',
      detail: config.fixtureUrl || config.fixtureName || '尚未选择 society-observation-v1 JSON',
    };
  if (config.mode === 'replay')
    return { label: '提交序回放', detail: `${config.baseUrl}/observation?mode=replay` };
  return { label: '实时轮询', detail: `${config.baseUrl}/observation?mode=live` };
}

async function describeFailure(response: Response): Promise<string> {
  let detail = '';
  try {
    const text = await response.text();
    if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed !== null && typeof parsed === 'object') {
          const record = parsed as Record<string, unknown>;
          if (typeof record.error === 'string') detail = record.error;
          else if (typeof record.message === 'string') detail = record.message;
        }
      } catch {
        detail = text.slice(0, 120);
      }
    }
  } catch {
    detail = '';
  }
  const suffix = detail ? `（${detail}）` : '';
  if (response.status === 401) return `observer-token-required: 观察者凭据缺失或无效${suffix}`;
  if (response.status === 403) return `observer-forbidden: 该凭据不能读取观察接口${suffix}`;
  if (response.status === 404) return `observer-not-found: 观察接口尚未挂载${suffix}`;
  return `observer-request-failed-${response.status}${suffix}`;
}

export function createSocietySource(
  config: SocietySourceConfig,
  deps: { readonly fetchImpl?: FetchLike } = {},
): SocietySource {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const headers: Record<string, string> = { accept: 'application/json' };
  if (config.token) headers.authorization = `Bearer ${config.token}`;

  async function request(url: string, signal?: AbortSignal): Promise<SocietyDocument> {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw new Error(await describeFailure(response));
    const payload: unknown = await response.json();
    return extractObservationDocument(payload);
  }

  return {
    config,
    describe: () => describeMode(config),
    async load(signal) {
      if (config.mode === 'fixture') {
        const url = fixtureDocumentUrl(config);
        if (!url) throw new Error('fixture-not-selected: 请选择一份 society-observation-v1 JSON');
        return request(url, signal);
      }
      return request(
        observerUrl(config, '/observation', { mode: config.mode === 'replay' ? 'replay' : 'live' }),
        signal,
      );
    },
    loadText(text, name) {
      const document = parseFixtureText(text);
      void name;
      return document;
    },
  };
}
