import { TOWN_DEFINITION_V0, type TownDefinition } from '@aivilization/worker';
import { describe, expect, test } from 'vitest';
import { assertDefinitionAuditGate } from './definitionAuditGate';
import { failingDefinition, gatedDefinition } from './testFixtures/w1GatedDefinition';

describe('init definition-audit-v2 gate', () => {
  test('v0 declares no gate and is never blocked', () => {
    expect(() => assertDefinitionAuditGate(TOWN_DEFINITION_V0)).not.toThrow();
  });

  test('a gated definition with zero errors is founded', () => {
    expect(() => assertDefinitionAuditGate(gatedDefinition())).not.toThrow();
  });

  test('a gated definition with an error is refused and prints the full witness', () => {
    const definition = failingDefinition();
    expect(() => assertDefinitionAuditGate(definition)).toThrow(
      /definition-audit-gate-failed:.*-error\(s\)/,
    );
    try {
      assertDefinitionAuditGate(definition);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain('recipe-cost-covering');
      expect(message).toContain('profit');
      expect(message).toContain('report digest:');
    }
  });

  test('a definition without the gate field is not blocked even with errors', () => {
    const definition = failingDefinition();
    const { auditGate: _gate, ...ungated } = definition.w1!;
    void _gate;
    const noGate: TownDefinition = { ...definition, w1: ungated };
    expect(() => assertDefinitionAuditGate(noGate)).not.toThrow();
  });
});
