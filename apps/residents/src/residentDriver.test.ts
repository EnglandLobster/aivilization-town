import { expect, test } from 'vitest';
import { describeResidentDriver, resolveResidentDriver } from './residentDriver';

const base = { AIVILIZATION_LLM_MODEL: 'qwen', AIVILIZATION_LLM_API_KEY: 'k' };

test('one server by default, several from AIVILIZATION_LLM_ENDPOINTS; each its own pool, recorded without the key', () => {
  const one = resolveResidentDriver({}, { ...base, AIVILIZATION_LLM_ENDPOINT: 'http://a.test/v1' });
  expect(describeResidentDriver(one)).toMatchObject({
    endpoints: [{ host: 'a.test', gateway: { maxConcurrent: 16, adaptive: { minConcurrent: 8 } } }],
  });
  const two = resolveResidentDriver(
    {},
    {
      ...base,
      AIVILIZATION_LLM_ENDPOINTS:
        '[{"endpoint":"http://a.test/v1","maxConcurrent":16},{"endpoint":"http://b.test/v1","maxConcurrent":8}]',
      AIVILIZATION_LLM_EXTRA_BODY: '{"chat_template_kwargs":{"enable_thinking":false}}',
    },
  );
  const record = describeResidentDriver(two);
  expect(record).toMatchObject({
    endpoints: [
      { host: 'a.test', gateway: { maxConcurrent: 16 } },
      { host: 'b.test', gateway: { maxConcurrent: 8, adaptive: { minConcurrent: 8 } } },
    ],
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  });
  expect(JSON.stringify(record)).not.toContain('"k"');
  expect(() =>
    resolveResidentDriver(
      { endpoint: 'http://c.test/v1' },
      { ...base, AIVILIZATION_LLM_ENDPOINTS: '[{"endpoint":"http://a.test/v1"}]' },
    ),
  ).toThrow(/exclude each other/);
  expect(() =>
    resolveResidentDriver({}, { ...base, AIVILIZATION_LLM_ENDPOINTS: '[{"url":"x"}]' }),
  ).toThrow(/JSON array/);
});
