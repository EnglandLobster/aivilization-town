import { describe, expect, test } from 'vitest';
import {
  PUBLIC_TOWN_RULE_PARAMETER_VERSION,
  assertPublicAction,
  assertPublicTownRuleTerms,
  isPublicParameterKind,
  type PublicJurisdictionGrant,
  type PublicTownRuleTerms,
} from './index';

const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'fixture-v1',
    description: 'Explicit scenario public authority, not resident consent.',
  },
  residents: ['a'],
  actions: ['set-town-rule'],
};

const terms: PublicTownRuleTerms = {
  version: PUBLIC_TOWN_RULE_PARAMETER_VERSION,
  ruleId: 'leisure.stakes',
  value: { mode: 'capped', maxStakeCents: 500 },
};

describe('generic public-town-rule-v1 action', () => {
  test('accepts a named structured rule through the sealed action validator', () => {
    expect(isPublicParameterKind('set-town-rule')).toBe(true);
    expect(() => assertPublicTownRuleTerms(terms)).not.toThrow();
    expect(() =>
      assertPublicAction({ kind: 'set-town-rule', expectedRevision: 1, terms }, grant),
    ).not.toThrow();
  });

  test('rejects malformed ids, values and action shapes', () => {
    expect(() => assertPublicTownRuleTerms({ ...terms, version: 'v0' as never })).toThrow(
      /invalid-public-town-rule:version/u,
    );
    expect(() => assertPublicTownRuleTerms({ ...terms, ruleId: 'bad id' })).toThrow(
      /invalid-public-town-rule:id/u,
    );
    expect(() => assertPublicTownRuleTerms({ ...terms, ruleId: 'x'.repeat(97) })).toThrow(
      /invalid-public-town-rule:id/u,
    );
    expect(() =>
      assertPublicTownRuleTerms({ ...terms, value: { nested: { deep: 1 } } as never }),
    ).toThrow(/invalid-public-town-rule:value/u);
    expect(() => assertPublicTownRuleTerms({ ...terms, value: 'x'.repeat(241) })).toThrow(
      /invalid-public-town-rule:value/u,
    );
    expect(() =>
      assertPublicAction({ kind: 'set-town-rule', expectedRevision: 0, terms }, grant),
    ).toThrow();
    expect(() =>
      assertPublicAction(
        { kind: 'set-town-rule', expectedRevision: 1, terms, extra: true } as never,
        grant,
      ),
    ).toThrow();
  });
});
