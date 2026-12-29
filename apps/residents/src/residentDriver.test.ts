import { expect, test } from 'vitest';
import { describeResidentDriver, resolveResidentDriver } from './residentDriver';

const base = { AIVILIZATION_LLM_MODEL: 'qwen', AIVILIZATION_LLM_API_KEY: 'k' };

test('the record of a run names its server and pool, never the key', () => {
  const record = describeResidentDriver(
    resolveResidentDriver(
      {},
      {
        ...base,
        AIVILIZATION_LLM_ENDPOINT: 'http://a.test/v1',
        AIVILIZATION_LLM_EXTRA_BODY: '{"chat_template_kwargs":{"enable_thinking":false}}',
      },
    ),
  );
  expect(record).toMatchObject({
    endpointHost: 'a.test',
    gateway: { maxConcurrent: 16, adaptive: { minConcurrent: 8 } },
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  });
  expect(JSON.stringify(record)).not.toContain('"k"');
});
