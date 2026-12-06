import { expect, test } from 'vitest';
import {
  DEFAULT_OPENCODE_MODEL,
  createResidentDriver,
  describeResidentDriver,
  resolveResidentDriver,
} from './residentDriver';

const env = {
  AIVILIZATION_LLM_MODEL: 'env-model',
  AIVILIZATION_LLM_ENDPOINT: 'https://llm.example.test/v1',
  AIVILIZATION_LLM_API_KEY: 'provider-secret',
};
const connection = { endpoint: 'http://127.0.0.1:1', token: 't' };

test('the agent driver is the default and fails up front, naming what is missing', () => {
  expect(() => resolveResidentDriver({}, {})).toThrow(
    'the agent driver needs --model (or AIVILIZATION_LLM_MODEL), --endpoint (or AIVILIZATION_LLM_ENDPOINT), AIVILIZATION_LLM_API_KEY; or choose --driver opencode',
  );
  expect(() => resolveResidentDriver({ model: 'm', endpoint: 'https://x.test/v1' }, {})).toThrow(
    /needs AIVILIZATION_LLM_API_KEY;/,
  );
  const config = resolveResidentDriver({}, env);
  expect(config).toMatchObject({ kind: 'agent', model: 'env-model' });
  expect(config.kind === 'agent' && config.client.url).toBe(
    'https://llm.example.test/v1/chat/completions',
  );
  // Flags win over the environment; the description never carries the key.
  const flagged = resolveResidentDriver(
    { model: 'flag-model', endpoint: 'http://127.0.0.1:9' },
    env,
  );
  expect(describeResidentDriver(flagged)).toEqual({
    driver: 'agent',
    model: 'flag-model',
    endpointHost: '127.0.0.1:9',
    driverVersion: 'resident-agent-v2',
    promptVersion: 'resident-agent-prompt-v16',
    townReference: 'on',
    compactTokens: 160_000,
    hardLimitTokens: 220_000,
    reasoningAcrossWakes: 'keep',
  });
  expect(JSON.stringify(flagged)).not.toContain('provider-secret');
  expect(createResidentDriver(flagged, { connection, directory: '/tmp/unused' }).id).toBe(
    'agent:flag-model',
  );
  expect(() =>
    resolveResidentDriver({}, { ...env, AIVILIZATION_LLM_MAX_ATTEMPTS: 'zero' }),
  ).toThrow('AIVILIZATION_LLM_MAX_ATTEMPTS must be a positive integer');
  // The conversation thresholds are configurable; compaction comes before the hard limit.
  const sized = resolveResidentDriver(
    {},
    {
      ...env,
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '32000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '60000',
    },
  );
  expect(describeResidentDriver(sized)).toMatchObject({
    compactTokens: 32_000,
    hardLimitTokens: 60_000,
  });
  expect(() =>
    resolveResidentDriver({}, { ...env, AIVILIZATION_RESIDENT_COMPACT_TOKENS: '300000' }),
  ).toThrow('AIVILIZATION_RESIDENT_COMPACT_TOKENS must be below');
});

test('the town reference is on by default and can be switched off by flag or environment', () => {
  const off = resolveResidentDriver({ townReference: 'off' }, env);
  expect(off).toMatchObject({ kind: 'agent', townReference: false });
  expect(describeResidentDriver(off)).toMatchObject({ townReference: 'off' });
  expect(resolveResidentDriver({}, { ...env, AIVILIZATION_TOWN_REFERENCE: 'off' })).toMatchObject({
    townReference: false,
  });
  expect(resolveResidentDriver({}, env)).not.toHaveProperty('townReference');
  expect(() => resolveResidentDriver({ townReference: 'maybe' }, env)).toThrow(
    '--town-reference (or AIVILIZATION_TOWN_REFERENCE) must be on or off',
  );
  expect(() => resolveResidentDriver({ driver: 'opencode', townReference: 'off' }, {})).toThrow(
    '--town-reference is only for --driver agent',
  );
});

test('reasoning text of finished wakes is kept by default and can be dropped by environment', () => {
  expect(resolveResidentDriver({}, env)).not.toHaveProperty('reasoningAcrossWakes');
  const dropped = resolveResidentDriver(
    {},
    { ...env, AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES: 'drop' },
  );
  expect(dropped).toMatchObject({ kind: 'agent', reasoningAcrossWakes: 'drop' });
  expect(describeResidentDriver(dropped)).toMatchObject({ reasoningAcrossWakes: 'drop' });
  expect(
    resolveResidentDriver({}, { ...env, AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES: 'keep' }),
  ).not.toHaveProperty('reasoningAcrossWakes');
  expect(() =>
    resolveResidentDriver({}, { ...env, AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES: 'off' }),
  ).toThrow('AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES must be keep or drop');
});

test('opencode stays selectable with its pinned default model; options cannot be mixed up', () => {
  const config = resolveResidentDriver({ driver: 'opencode' }, {});
  expect(config).toEqual({ kind: 'opencode', model: DEFAULT_OPENCODE_MODEL });
  expect(
    createResidentDriver(resolveResidentDriver({ driver: 'opencode', opencode: '/bin/oc' }, {}), {
      connection,
      directory: '/tmp/unused',
    }).id,
  ).toBe(`opencode:${DEFAULT_OPENCODE_MODEL}`);
  expect(() => resolveResidentDriver({ opencode: '/bin/oc' }, env)).toThrow(
    '--opencode requires --driver opencode',
  );
  expect(() =>
    resolveResidentDriver({ driver: 'opencode', endpoint: 'https://x.test' }, {}),
  ).toThrow('--endpoint is only for --driver agent');
  expect(() => resolveResidentDriver({ driver: 'codex' }, env)).toThrow(/unknown driver codex/);
});

test('limits on requests per minute and in flight are off by default and set by environment', () => {
  expect(describeResidentDriver(resolveResidentDriver({}, env))).not.toHaveProperty(
    'requestLimits',
  );
  const limited = resolveResidentDriver(
    {},
    { ...env, AIVILIZATION_LLM_MAX_RPM: '120', AIVILIZATION_LLM_MAX_CONCURRENCY: '8' },
  );
  expect(describeResidentDriver(limited)).toMatchObject({
    requestLimits: { requestsPerMinute: 120, maxConcurrent: 8 },
  });
  expect(
    describeResidentDriver(resolveResidentDriver({}, { ...env, AIVILIZATION_LLM_MAX_RPM: '30' })),
  ).toMatchObject({ requestLimits: { requestsPerMinute: 30 } });
  expect(() => resolveResidentDriver({}, { ...env, AIVILIZATION_LLM_MAX_RPM: '0' })).toThrow(
    'AIVILIZATION_LLM_MAX_RPM must be a positive integer',
  );
  expect(() =>
    resolveResidentDriver({}, { ...env, AIVILIZATION_LLM_MAX_CONCURRENCY: 'many' }),
  ).toThrow('AIVILIZATION_LLM_MAX_CONCURRENCY must be a positive integer');
});
