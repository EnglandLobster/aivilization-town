import { expect, test } from 'vitest';
import {
  describeResidentDriver,
  resolveBackendCompactionLimits,
  resolveResidentDriver,
} from './residentDriver';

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

test('brain providers use the same resident run settings (compaction, memory, prompt policy) as model runs', () => {
  const brain = resolveResidentDriver(
    { brain: 'heuristic-v1', brainSeed: 'preflight' },
    {
      AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: '131072',
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '32000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '42000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '24000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS: '12000',
      AIVILIZATION_RESIDENT_TAIL_TOKENS: '8000',
      AIVILIZATION_RESIDENT_MEMORY: 'resident-memory-v2',
      AIVILIZATION_RESIDENT_PROMPT_POLICY: 'continuing-v1',
    },
  );
  expect(brain).toMatchObject({
    kind: 'agent',
    model: 'brain:heuristic-v1',
    contextWindowTokens: 131_072,
    compactTokens: 32_000,
    hardLimitTokens: 42_000,
    softCompactTokens: 24_000,
    softCompactLowTokens: 12_000,
    tailTokens: 8_000,
    memory: 'resident-memory-v2',
  });
  expect(describeResidentDriver(brain)).toMatchObject({
    model: 'brain:heuristic-v1',
    promptPolicy: 'continuing-v1',
    compactTokens: 32_000,
    hardLimitTokens: 42_000,
    softCompactTokens: 24_000,
    softCompactLowTokens: 12_000,
    brain: { version: 'brain-providers-v1', kind: 'heuristic-v1', seed: 'preflight' },
  });
  expect(() =>
    resolveResidentDriver(
      { brain: 'heuristic-v1' },
      {
        AIVILIZATION_RESIDENT_COMPACT_TOKENS: '42000',
        AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '42000',
      },
    ),
  ).toThrow(/must be below/u);
});

test('unified soft-compaction parameters: modern large-context defaults, 128k/1M deployment tuning, and validation', () => {
  const defaults = resolveResidentDriver({ model: 'qwen', endpoint: 'http://a.test/v1' }, base);
  expect(describeResidentDriver(defaults)).toMatchObject({
    promptPolicy: 'continuing-v1',
    contextWindowTokens: 1_000_000,
    compactTokens: 160_000,
    hardLimitTokens: 220_000,
    softCompactTokens: 120_000,
    softCompactLowTokens: 60_000,
    softCompactL1: 'on',
    tailTokens: 12_000,
    toolSoftCompactChars: 260,
  });
  const deployment128k = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: '128000',
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '80000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '110000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '60000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS: '24000',
      AIVILIZATION_RESIDENT_TAIL_TOKENS: '8000',
      AIVILIZATION_RESIDENT_TOOL_SOFT_COMPACT_CHARS: '400',
    },
  );
  expect(deployment128k).toMatchObject({
    contextWindowTokens: 128_000,
    compactTokens: 80_000,
    hardLimitTokens: 110_000,
    softCompactTokens: 60_000,
    softCompactLowTokens: 24_000,
    tailTokens: 8_000,
    toolSoftCompactChars: 400,
  });
  expect(describeResidentDriver(deployment128k)).toMatchObject({
    contextWindowTokens: 128_000,
    compactTokens: 80_000,
    hardLimitTokens: 110_000,
    softCompactTokens: 60_000,
    softCompactLowTokens: 24_000,
    tailTokens: 8_000,
    toolSoftCompactChars: 400,
  });
  const deployment1m = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: '1000000',
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '160000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '220000',
    },
  );
  expect(describeResidentDriver(deployment1m)).toMatchObject({
    contextWindowTokens: 1_000_000,
    compactTokens: 160_000,
    hardLimitTokens: 220_000,
    softCompactTokens: 120_000,
  });
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: '128000',
        AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '220000',
        AIVILIZATION_RESIDENT_COMPACT_TOKENS: '160000',
      },
    ),
  ).toThrow(/CONTEXT_WINDOW_TOKENS/u);
  // softCompactTokens >= compactTokens is valid: level 1 stays off before level 2 and only
  // the hard limit can trigger emergency compaction.
  const atCompact = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '80000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '110000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '80000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS: '40000',
    },
  );
  expect(describeResidentDriver(atCompact)).toMatchObject({
    compactTokens: 80_000,
    softCompactTokens: 80_000,
    softCompactLowTokens: 40_000,
    softCompactL1: 'hard-limit-only',
  });
  const aboveCompact = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '80000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '110000',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '90000',
    },
  );
  expect(describeResidentDriver(aboveCompact)).toMatchObject({
    softCompactTokens: 90_000,
    softCompactLowTokens: 45_000,
    softCompactL1: 'hard-limit-only',
  });
  // softCompactTokens = 0 (flag or env) disables level 1 explicitly, with low watermark 0 by
  // default; an explicit low watermark remains accepted as the hard-limit emergency target.
  const off = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1', softCompactTokens: '0' },
    { ...base, AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '60000' },
  );
  expect(describeResidentDriver(off)).toMatchObject({
    softCompactTokens: 0,
    softCompactLowTokens: 0,
    softCompactL1: 'off',
  });
  const offEnv = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '0',
      AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS: '16000',
    },
  );
  expect(describeResidentDriver(offEnv)).toMatchObject({
    softCompactTokens: 0,
    softCompactLowTokens: 16_000,
    softCompactL1: 'off',
  });
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1', softCompactTokens: '-1' },
      base,
    ),
  ).toThrow(/non-negative integer/u);
  const customRatio = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '100000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '140000',
    },
  );
  expect(describeResidentDriver(customRatio)).toMatchObject({
    compactTokens: 100_000,
    softCompactTokens: 75_000,
    softCompactLowTokens: 37_500,
  });
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_SOFT_COMPACT_TOKENS: '60000',
        AIVILIZATION_RESIDENT_SOFT_COMPACT_LOW_TOKENS: '70000',
      },
    ),
  ).toThrow(/SOFT_COMPACT_LOW_TOKENS/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_PROMPT_POLICY: 'dossier-v1',
        AIVILIZATION_RESIDENT_TAIL_TOKENS: '5000',
      },
    ),
  ).toThrow(/need continuing-v1/u);
});

test('AIVILIZATION_LLM_MAX_TOKENS, AIVILIZATION_LLM_PARALLEL_TOOL_CALLS and AIVILIZATION_LLM_SESSION_SCOPE parse, validate and record cleanly', () => {
  const defaults = resolveResidentDriver({ model: 'qwen', endpoint: 'http://a.test/v1' }, base);
  expect(describeResidentDriver(defaults)).not.toHaveProperty('maxTokens');
  expect(describeResidentDriver(defaults)).not.toHaveProperty('parallelToolCalls');
  expect(describeResidentDriver(defaults)).not.toHaveProperty('sessionScope');

  const enabled = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_LLM_MAX_TOKENS: '2048',
      AIVILIZATION_LLM_PARALLEL_TOOL_CALLS: 'on',
      AIVILIZATION_LLM_SESSION_SCOPE: 'resident',
    },
  );
  expect(describeResidentDriver(enabled)).toMatchObject({
    maxTokens: 2048,
    parallelToolCalls: true,
    sessionScope: 'resident',
  });

  const disabledParallel = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_LLM_PARALLEL_TOOL_CALLS: 'false',
      AIVILIZATION_LLM_SESSION_SCOPE: 'conversation',
    },
  );
  expect(describeResidentDriver(disabledParallel)).toMatchObject({
    parallelToolCalls: false,
    sessionScope: 'conversation',
  });

  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      { ...base, AIVILIZATION_LLM_MAX_TOKENS: '0' },
    ),
  ).toThrow(/positive integer/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      { ...base, AIVILIZATION_LLM_PARALLEL_TOOL_CALLS: 'maybe' },
    ),
  ).toThrow(/on, true, off or false/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      { ...base, AIVILIZATION_LLM_SESSION_SCOPE: 'global' },
    ),
  ).toThrow(/conversation or resident/u);
});

test('AIVILIZATION_RESIDENT_BACKEND_COMPACTION parses, validates, describes only when set, and resolves limits', () => {
  const defaults = resolveResidentDriver({ model: 'qwen', endpoint: 'http://a.test/v1' }, base);
  expect(describeResidentDriver(defaults)).not.toHaveProperty('backendCompaction');

  const cloudTier = {
    compactTokens: 256_000,
    hardLimitTokens: 300_000,
    contextWindowTokens: 1_048_576,
  };
  const localTier = {
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    contextWindowTokens: 131_072,
  };
  const configuredMap = {
    'aliyun-tokenplan-qwen4': cloudTier,
    'opencode-hy4-flash': cloudTier,
    'minimax-m31-flash': cloudTier,
    '8259cl-split': localTier,
    'i9-gpu0': localTier,
    'model:hy4-flash': cloudTier,
  };
  const configured = resolveResidentDriver(
    { model: 'qwen', endpoint: 'http://a.test/v1' },
    {
      ...base,
      AIVILIZATION_RESIDENT_COMPACT_TOKENS: '48000',
      AIVILIZATION_RESIDENT_HARD_LIMIT_TOKENS: '64000',
      AIVILIZATION_RESIDENT_CONTEXT_WINDOW_TOKENS: '131072',
      AIVILIZATION_RESIDENT_BACKEND_COMPACTION: JSON.stringify(configuredMap),
    },
  );
  expect(describeResidentDriver(configured)).toMatchObject({
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    contextWindowTokens: 131_072,
    backendCompaction: configuredMap,
  });

  // Pure resolution rules.
  expect(
    resolveBackendCompactionLimits(localTier, undefined, 'aliyun-tokenplan-qwen4', 'hy4-flash'),
  ).toBe(localTier);
  expect(
    resolveBackendCompactionLimits(localTier, configuredMap, 'aliyun-tokenplan-qwen4', 'qwen'),
  ).toEqual(cloudTier);
  expect(
    resolveBackendCompactionLimits(localTier, configuredMap, '8259cl-split', 'hy4-flash'),
  ).toEqual(localTier);
  expect(resolveBackendCompactionLimits(localTier, configuredMap, undefined, 'hy4-flash')).toEqual(
    cloudTier,
  );
  // Explicit unknown backend falls back to baseLimits rather than model:*.
  expect(
    resolveBackendCompactionLimits(localTier, configuredMap, 'unknown-node', 'hy4-flash'),
  ).toEqual(localTier);
  expect(resolveBackendCompactionLimits(localTier, configuredMap, 'toString', undefined)).toEqual(
    localTier,
  );

  // Validation errors.
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      { ...base, AIVILIZATION_RESIDENT_BACKEND_COMPACTION: '[]' },
    ),
  ).toThrow(/JSON object/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_BACKEND_COMPACTION: JSON.stringify({
          'bad-tier': {
            compactTokens: 64_000,
            hardLimitTokens: 64_000,
            contextWindowTokens: 131_072,
          },
        }),
      },
    ),
  ).toThrow(/below hardLimitTokens/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_BACKEND_COMPACTION: JSON.stringify({
          'bad-window': {
            compactTokens: 48_000,
            hardLimitTokens: 140_000,
            contextWindowTokens: 131_072,
          },
        }),
      },
    ),
  ).toThrow(/contextWindowTokens/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_BACKEND_COMPACTION: JSON.stringify({
          'extra-key': { ...localTier, extra: 1 },
        }),
      },
    ),
  ).toThrow(/unexpected keys/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_BACKEND_COMPACTION: JSON.stringify({
          ' padded ': localTier,
        }),
      },
    ),
  ).toThrow(/trimmed/u);
  expect(() =>
    resolveResidentDriver(
      { model: 'qwen', endpoint: 'http://a.test/v1' },
      {
        ...base,
        AIVILIZATION_RESIDENT_PROMPT_POLICY: 'dossier-v1',
        AIVILIZATION_RESIDENT_BACKEND_COMPACTION: JSON.stringify(configuredMap),
      },
    ),
  ).toThrow(/need continuing-v1/u);
});
