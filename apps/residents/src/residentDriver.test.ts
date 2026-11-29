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
    promptVersion: 'resident-agent-prompt-v4',
    townReference: 'on',
  });
  expect(JSON.stringify(flagged)).not.toContain('provider-secret');
  expect(createResidentDriver(flagged, { connection, directory: '/tmp/unused' }).id).toBe(
    'agent:flag-model',
  );
  expect(() =>
    resolveResidentDriver({}, { ...env, AIVILIZATION_LLM_MAX_ATTEMPTS: 'zero' }),
  ).toThrow('AIVILIZATION_LLM_MAX_ATTEMPTS must be a positive integer');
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
