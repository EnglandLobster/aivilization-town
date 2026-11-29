import { expect, test } from 'vitest';
import {
  assertOpenAgentPolicy,
  DEFAULT_OPEN_AGENT_POLICY,
  RESIDENT_ADDRESSED_WAKE_POLICY,
  RESIDENT_MESSAGE_PACING_POLICY,
  RESIDENT_WAKE_GRID_POLICY,
  validateOpenToolArguments,
  type OpenToolDefinition,
} from './openAgent';
test('policy rejects missing or invalid budgets and accepts legacy cadence defaults', () => {
  const { opportunityCadenceMs: _cadence, ...legacy } = DEFAULT_OPEN_AGENT_POLICY;
  expect(_cadence).toBe(1000);
  expect(() => assertOpenAgentPolicy(legacy)).not.toThrow();
  expect(() => assertOpenAgentPolicy({ ...legacy, maxCallsPerTurn: 0 })).toThrow(
    'invalid-open-agent-policy',
  );
  const corrupted = { ...legacy };
  Reflect.deleteProperty(corrupted, 'maxCallsPerTurn');
  expect(() => assertOpenAgentPolicy(corrupted)).toThrow('invalid-open-agent-policy');
});

test('a wake grid must be versioned and divide a day', () => {
  const grid = (quantumMs: number) => ({
    ...DEFAULT_OPEN_AGENT_POLICY,
    wakeGrid: { ...RESIDENT_WAKE_GRID_POLICY, quantumMs },
  });
  expect(() => assertOpenAgentPolicy(grid(300_000))).not.toThrow();
  for (const quantumMs of [0, 999, 7_000, 1.5e6 + 0.5])
    expect(() => assertOpenAgentPolicy(grid(quantumMs))).toThrow('invalid-open-agent-policy');
  const other = { ...grid(300_000), wakeGrid: { version: 'resident-wake-grid-v0', quantumMs: 1 } };
  expect(() => assertOpenAgentPolicy(other as never)).toThrow('invalid-open-agent-policy');
});

test('addressed wakes are versioned, capped and need message pacing', () => {
  const paced = { ...DEFAULT_OPEN_AGENT_POLICY, messageWake: RESIDENT_MESSAGE_PACING_POLICY };
  const wake = (maxAddressees: number) => ({
    ...paced,
    addressedWake: { ...RESIDENT_ADDRESSED_WAKE_POLICY, maxAddressees },
  });
  expect(() => assertOpenAgentPolicy(wake(8))).not.toThrow();
  for (const cap of [0, 1.5, 1001])
    expect(() => assertOpenAgentPolicy(wake(cap))).toThrow('invalid-open-agent-policy');
  const unpaced = { ...wake(8) };
  Reflect.deleteProperty(unpaced, 'messageWake');
  expect(() => assertOpenAgentPolicy(unpaced)).toThrow('invalid-open-agent-policy');
});

test('array cardinality is enforced at the authority boundary without changing unconstrained empty lists', () => {
  const definition: OpenToolDefinition = {
    name: 'production.gather',
    category: 'production',
    description: '',
    mutates: true,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['workers', 'readers'],
      properties: {
        workers: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 2 },
        readers: { type: 'array', items: { type: 'string' } },
      },
    },
  };
  expect(validateOpenToolArguments(definition, { readers: [] })).toBe('missing-argument:workers');
  expect(validateOpenToolArguments(definition, { workers: [], readers: [] })).toBe(
    'array-too-short:workers',
  );
  expect(validateOpenToolArguments(definition, { workers: ['a'], readers: [] })).toBeUndefined();
  expect(
    validateOpenToolArguments(definition, { workers: ['a', 'b'], readers: [] }),
  ).toBeUndefined();
  expect(validateOpenToolArguments(definition, { workers: ['a', 'b', 'c'], readers: [] })).toBe(
    'array-too-long:workers',
  );
  expect(validateOpenToolArguments(definition, { workers: [1], readers: [] })).toBe(
    'invalid-array:workers',
  );
});
test('the capability boundary rejects identity injection, nonfinite values, and extra fields', () => {
  const tool = {
    name: 'transfer',
    category: 'world',
    description: '',
    mutates: true,
    inputSchema: {
      type: 'object' as const,
      properties: { amount: { type: 'number' as const, minimum: 1 } },
      required: ['amount'],
      additionalProperties: false as const,
    },
  };
  expect(validateOpenToolArguments(tool, { amount: 10 })).toBeUndefined();
  expect(validateOpenToolArguments(tool, { amount: Infinity })).toBe('invalid-number:amount');
  expect(validateOpenToolArguments(tool, { amount: 10, actorId: 'other' })).toBe(
    'unknown-argument:actorId',
  );
});
