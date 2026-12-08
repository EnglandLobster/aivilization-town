import societyObservation from './fixtures/society-observation-v1.json';
import { describe, expect, test } from 'vitest';
import {
  DEFAULT_POLL_MS,
  OBSERVER_TOKEN_KEY,
  clampPollInterval,
  createSocietySource,
  describeMode,
  extractObservationDocument,
  fixtureDocumentUrl,
  normalizeObserverBase,
  observerUrl,
  parseFixtureText,
  readSourceConfig,
} from '../client/society/source';
import type { SocietyStorage } from '../client/society/source';
import { createSocietyClient } from '../client/society/store';
import { isSocietyPath } from '../client/society/route';

const origin = 'http://town.local';
const fixtureUrl = new URL(`${origin}/ui/society?mode=fixture&fixture=/fixture.json`);
const body = JSON.stringify(societyObservation);

function memoryStorage(initial: Record<string, string> = {}): SocietyStorage & {
  values: Record<string, string>;
} {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => {
      values[key] = value;
    },
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('observer source configuration', () => {
  test('reads mode, token and clamped poll interval from the URL and storage', () => {
    const storage = memoryStorage({ [OBSERVER_TOKEN_KEY]: 'stored-token' });
    const { config, issues } = readSourceConfig(
      new URL(
        `${origin}/ui/society?mode=replay&observer=/observer/v1&token=url-token&pollMs=99999`,
      ),
      storage,
    );
    expect(config).toMatchObject({
      mode: 'replay',
      baseUrl: '/observer/v1',
      token: 'url-token',
      pollIntervalMs: 60_000,
      origin,
    });
    expect(issues.map((issue) => issue.kind)).toContain('poll-interval');
    const fallback = readSourceConfig(new URL(`${origin}/ui/society`), storage);
    expect(fallback.config.mode).toBe('live');
    expect(fallback.config.token).toBe('stored-token');
    expect(fallback.config.pollIntervalMs).toBe(DEFAULT_POLL_MS);
  });

  test('infers fixture mode and rejects a foreign observer host', () => {
    const { config, issues } = readSourceConfig(
      new URL(
        `${origin}/ui/society?fixture=/x.json&observer=${encodeURIComponent('https://evil.example/v1')}`,
      ),
    );
    expect(config.mode).toBe('fixture');
    expect(config.baseUrl).toBe('/observer/v1');
    expect(config.fixtureUrl).toBe('/x.json');
    expect(issues.some((issue) => /同源/.test(issue.message))).toBe(true);
  });

  test('normalizes bases and never lets a foreign origin through', () => {
    expect(normalizeObserverBase('/observer/v1/', origin)).toEqual({ baseUrl: '/observer/v1' });
    expect(normalizeObserverBase(`${origin}/observer/v1`, origin)).toEqual({
      baseUrl: '/observer/v1',
    });
    expect(normalizeObserverBase('//evil.example/v1', origin)).toHaveProperty('error');
    expect(normalizeObserverBase('https://evil.example/v1', origin)).toHaveProperty('error');
    expect(normalizeObserverBase('javascript:alert(1)', origin)).toHaveProperty('error');
    expect(normalizeObserverBase('   ', origin)).toHaveProperty('error');
  });

  test('builds explicit GET URLs with a stable query order', () => {
    const config = {
      mode: 'replay' as const,
      baseUrl: '/observer/v1',
      token: 'secret',
      pollIntervalMs: 5_000,
      fixtureUrl: '',
      origin,
    };
    expect(observerUrl(config, '/observation', { mode: 'replay' })).toBe(
      '/observer/v1/observation?mode=replay',
    );
    expect(observerUrl(config, '/observation')).toBe('/observer/v1/observation');
    expect(observerUrl(config, '/observation', { mode: 'live' })).not.toContain('secret');
    expect(clampPollInterval(Number.NaN)).toBe(DEFAULT_POLL_MS);
    expect(clampPollInterval(10)).toBe(1_000);
    expect(clampPollInterval(10_000_000)).toBe(60_000);
    expect(describeMode(config).label).toBe('提交序回放');
    expect(fixtureDocumentUrl(config)).toBe('');
  });
});

describe('document extraction', () => {
  test('accepts a bare document and a { document } envelope', () => {
    expect(extractObservationDocument(societyObservation).meta.townId).toBe('golden-sample-town');
    expect(extractObservationDocument({ document: societyObservation }).residents).toHaveLength(3);
  });

  test('rejects invalid contracts and invalid JSON with explicit reasons', () => {
    expect(() => extractObservationDocument({ version: 'nope' })).toThrow(/observer-response/);
    expect(() => parseFixtureText('{not json')).toThrow(/fixture-json/);
    expect(() =>
      parseFixtureText(JSON.stringify({ ...societyObservation, residents: [] })),
    ).not.toThrow();
  });

  test('a document with an unattributed quote is refused at the boundary', () => {
    const broken = {
      ...societyObservation,
      residents: societyObservation.residents.map((resident, index) =>
        index === 0
          ? {
              ...resident,
              day: {
                ...resident.day,
                quotes: resident.day.quotes.map((quote) => ({ ...quote, attribution: 'summary' })),
              },
            }
          : resident,
      ),
    };
    expect(() => parseFixtureText(JSON.stringify(broken))).toThrow(/attribution/);
  });
});

describe('observer source transport', () => {
  test('sends the bearer token in a header and never in the URL', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const source = createSocietySource(
      {
        mode: 'live',
        baseUrl: '/observer/v1',
        token: 'observer-secret',
        pollIntervalMs: 5_000,
        fixtureUrl: '',
        origin,
      },
      {
        fetchImpl: (input, init) => {
          calls.push({ url: input, ...(init ? { init } : {}) });
          return Promise.resolve(jsonResponse(societyObservation));
        },
      },
    );
    const document = await source.load();
    expect(document.meta.revision).toBe(83);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/observer/v1/observation?mode=live');
    expect(calls[0]!.url).not.toContain('observer-secret');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer observer-secret');
    expect(calls[0]!.init?.method).toBe('GET');
    expect(calls[0]!.init?.cache).toBe('no-store');
  });

  test('asks for replay keyframes with mode=replay', async () => {
    const urls: string[] = [];
    const source = createSocietySource(
      {
        mode: 'replay',
        baseUrl: '/observer/v1',
        token: '',
        pollIntervalMs: 5_000,
        fixtureUrl: '',
        origin,
      },
      {
        fetchImpl: (input) => {
          urls.push(input);
          return Promise.resolve(jsonResponse(societyObservation));
        },
      },
    );
    await source.load();
    expect(urls).toEqual(['/observer/v1/observation?mode=replay']);
  });

  test('turns 401/404 into stable, human-readable failures', async () => {
    const unauthorized = createSocietySource(
      {
        mode: 'live',
        baseUrl: '/observer/v1',
        token: '',
        pollIntervalMs: 5_000,
        fixtureUrl: '',
        origin,
      },
      { fetchImpl: () => Promise.resolve(jsonResponse({ error: 'unauthorized' }, 401)) },
    );
    await expect(unauthorized.load()).rejects.toThrow(/observer-token-required/);
    const missing = createSocietySource(
      {
        mode: 'replay',
        baseUrl: '/observer/v1',
        token: '',
        pollIntervalMs: 5_000,
        fixtureUrl: '',
        origin,
      },
      { fetchImpl: () => Promise.resolve(new Response('', { status: 404 })) },
    );
    await expect(missing.load()).rejects.toThrow(/observer-not-found/);
  });

  test('fixture mode reads a same-origin JSON URL and refuses an empty one', async () => {
    const source = createSocietySource(
      {
        mode: 'fixture',
        baseUrl: '/observer/v1',
        token: '',
        pollIntervalMs: 5_000,
        fixtureUrl: '/fixture.json',
        origin,
      },
      { fetchImpl: () => Promise.resolve(new Response(body, { status: 200 })) },
    );
    expect((await source.load()).frames).toHaveLength(8);
    const empty = createSocietySource({
      mode: 'fixture',
      baseUrl: '/observer/v1',
      token: '',
      pollIntervalMs: 5_000,
      fixtureUrl: '',
      origin,
    });
    await expect(empty.load()).rejects.toThrow(/fixture-not-selected/);
    expect(source.loadText(body, 'fixture.json').meta.seed).toBe('golden-sample-town-v1');
  });
});

describe('microscope store', () => {
  test('loads a fixture, clamps the cursor and exposes read-only navigation', async () => {
    const client = createSocietyClient({
      url: fixtureUrl,
      storage: memoryStorage(),
      fetchImpl: () => Promise.resolve(new Response(body, { status: 200 })),
      now: () => 123,
    });
    await client.refresh();
    let snapshot = client.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.loading).toBe(false);
    expect(snapshot.document?.meta.townId).toBe('golden-sample-town');
    expect(snapshot.frames).toHaveLength(8);
    expect(snapshot.cursorAt).toBe(0);
    expect(snapshot.lastLoadedAt).toBe(123);
    expect(snapshot.errors).toEqual([]);

    client.setCursorIndex(3);
    snapshot = client.getSnapshot();
    expect(snapshot.cursorAt).toBe(snapshot.frames[3]!.at);
    client.setCursorIndex(999);
    expect(client.getSnapshot().cursorAt).toBe(snapshot.frames[7]!.at);
    expect(client.getSnapshot().playing).toBe(false);

    client.selectResident('resident-0002');
    expect(client.getSnapshot().selectedResidentId).toBe('resident-0002');
    expect(client.getSnapshot().drawerOpen).toBe(true);
    client.setDrawer(false);
    expect(client.getSnapshot().drawerOpen).toBe(false);

    client.setLayer('flows');
    expect(client.getSnapshot().layer).toBe('flows');
    client.setSpeed(4);
    expect(client.getSnapshot().speed).toBe(4);
    client.toggleLoop();
    expect(client.getSnapshot().loop).toBe(true);
    client.stop();
  });

  test('loads a picked fixture without the network and records the name', () => {
    const client = createSocietyClient({
      url: new URL(`${origin}/ui/society`),
      storage: memoryStorage(),
      fetchImpl: () => Promise.reject(new Error('network must not be used')),
      now: () => 7,
    });
    client.loadFixtureText(body, 'picked.json');
    const snapshot = client.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.mode).toBe('fixture');
    expect(snapshot.document?.meta.seed).toBe('golden-sample-town-v1');
    expect(snapshot.sourceDetail).toContain('picked.json');
    expect(snapshot.notices.some((notice) => notice.includes('picked.json'))).toBe(true);
  });

  test('surfaces a failed load without dropping a previously loaded document', async () => {
    let fail = false;
    const client = createSocietyClient({
      url: new URL(`${origin}/observer/v1/observation?mode=live`),
      storage: memoryStorage(),
      fetchImpl: () =>
        Promise.resolve(
          fail ? jsonResponse({ error: 'unauthorized' }, 401) : jsonResponse(societyObservation),
        ),
      now: () => 9,
    });
    client.setMode('live');
    await client.refresh();
    expect(client.getSnapshot().status).toBe('ready');
    fail = true;
    await client.refresh();
    const snapshot = client.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.errors[0]?.message).toContain('observer-token-required');
    expect(snapshot.document).not.toBeNull();
    client.stop();
  });

  test('route detection accepts the real path and the hash fallback only', () => {
    expect(isSocietyPath('/ui/society')).toBe(true);
    expect(isSocietyPath('/ui/society/')).toBe(true);
    expect(isSocietyPath('/ui/')).toBe(false);
    expect(isSocietyPath('/ui', '#society')).toBe(true);
    expect(isSocietyPath('/ui', '#market')).toBe(false);
  });
});
