import { describe, expect, test } from 'vitest';
import { EXPERIMENT_VERSION, MAX_RUN_CONCURRENCY, parseExperiment } from './experiment';

const arm = (name: string, overrides: Record<string, unknown> = {}) => ({
  name,
  root: `.local/experiments/${name}`,
  profile: 'town-v1',
  count: 4,
  initialization: 'settled',
  ...overrides,
});
const definition = (overrides: Record<string, unknown> = {}) => ({
  version: EXPERIMENT_VERSION,
  name: 'free-run',
  model: 'model-a',
  timeoutMs: 60_000,
  concurrency: 2,
  targetOpportunities: 100,
  maxOutageMinutes: 30,
  arms: [arm('settled'), arm('newcomers', { initialization: 'newcomers' })],
  ...overrides,
});
const refusal = (value: unknown) => {
  try {
    parseExperiment(value);
  } catch (error) {
    return (error as Error).message;
  }
  return 'accepted';
};

describe('an experiment definition', () => {
  test('defaults to the native agent driver and keeps optional settings only when given', () => {
    expect(parseExperiment(definition())).toEqual({ ...definition(), driver: 'agent' });
    expect(parseExperiment(definition({ endpoint: 'http://127.0.0.1:9/v1' }))).toMatchObject({
      driver: 'agent',
      endpoint: 'http://127.0.0.1:9/v1',
    });
    expect(
      parseExperiment(definition({ driver: 'opencode', opencode: '/bin/opencode' })),
    ).toMatchObject({ driver: 'opencode', opencode: '/bin/opencode' });
  });

  test('refuses anything that is not exactly an experiment object', () => {
    for (const value of [null, 'experiment', [definition()]])
      expect(refusal(value)).toBe('invalid-experiment:object');
    expect(refusal(definition({ goal: 'grow' }))).toBe('invalid-experiment:goal');
    expect(refusal(definition({ version: 'open-society-experiment-v0' }))).toBe(
      'invalid-experiment:version',
    );
  });

  test('every top-level setting is typed and bounded', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ name: '  ' }, 'name'],
      [{ model: 'x'.repeat(501) }, 'model'],
      [{ timeoutMs: 999 }, 'timeoutMs'],
      [{ timeoutMs: 1.5 }, 'timeoutMs'],
      [{ concurrency: MAX_RUN_CONCURRENCY + 1 }, 'concurrency'],
      [{ targetOpportunities: 0 }, 'targetOpportunities'],
      [{ maxOutageMinutes: -1 }, 'maxOutageMinutes'],
      [{ driver: 'shell' }, 'driver'],
      [{ opencode: '/bin/opencode' }, 'opencode-requires-driver-opencode'],
      [{ driver: 'opencode', endpoint: 'http://x/v1' }, 'endpoint-requires-driver-agent'],
      [{ endpoint: 7 }, 'endpoint'],
      [{ driver: 'opencode', opencode: '' }, 'opencode'],
    ];
    for (const [overrides, field] of cases)
      expect(refusal(definition(overrides)), field).toBe(`invalid-experiment:${field}`);
  });

  test('arms are one to eight distinct, well-formed towns', () => {
    expect(refusal(definition({ arms: [] }))).toBe('invalid-experiment:arms');
    expect(refusal(definition({ arms: 'one' }))).toBe('invalid-experiment:arms');
    expect(refusal(definition({ arms: Array.from({ length: 9 }, (_, i) => arm(`a${i}`)) }))).toBe(
      'invalid-experiment:arms',
    );
    const cases: [unknown, string][] = [
      [null, 'arms[0]'],
      [arm('a', { seed: 1 }), 'arms[0].seed'],
      [arm('a', { profile: 'society-integrated-v1' }), 'arms[0].profile'],
      [arm('a', { initialization: 'random' }), 'arms[0].initialization'],
      [arm('a', { name: '' }), 'arms[0].name'],
      [arm('a', { root: 3 }), 'arms[0].root'],
      [arm('a', { count: 51 }), 'arms[0].count'],
    ];
    for (const [first, field] of cases)
      expect(refusal(definition({ arms: [first] })), field).toBe(`invalid-experiment:${field}`);
    expect(refusal(definition({ arms: [arm('a'), arm('b', { root: arm('a').root })] }))).toBe(
      'invalid-experiment:arms.root-duplicate',
    );
    expect(refusal(definition({ arms: [arm('a'), arm('a', { root: 'elsewhere' })] }))).toBe(
      'invalid-experiment:arms.name-duplicate',
    );
  });
});
