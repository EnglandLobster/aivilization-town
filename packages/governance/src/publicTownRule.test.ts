import { describe, expect, test } from 'vitest';
import {
  TOWN_RULE_SET_VERSION,
  assertPublicAction,
  assertTownRuleSetTerms,
  isPublicParameterKind,
  type PublicJurisdictionGrant,
  type TownRuleSetTerms,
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

describe('set-town-rule action', () => {
  const canonical: TownRuleSetTerms = {
    version: TOWN_RULE_SET_VERSION,
    values: { 'leisure.stakes': { mode: 'capped', maxStakeCents: 500 } },
  };

  test('accepts the complete values map from the town-rules registry', () => {
    expect(isPublicParameterKind('set-town-rule')).toBe(true);
    expect(() => assertTownRuleSetTerms(canonical)).not.toThrow();
    expect(() =>
      assertPublicAction({ kind: 'set-town-rule', expectedRevision: 1, terms: canonical }, grant),
    ).not.toThrow();
    expect(() => assertTownRuleSetTerms({ ...canonical, version: 'v0' as never })).toThrow(
      /invalid-town-rule-set:version/u,
    );
    expect(() => assertTownRuleSetTerms({ ...canonical, values: {} })).toThrow(
      /invalid-town-rule-set:empty/u,
    );
    expect(() =>
      assertPublicAction({ kind: 'set-town-rule', expectedRevision: 0, terms: canonical }, grant),
    ).toThrow();
    expect(() =>
      assertPublicAction(
        { kind: 'set-town-rule', expectedRevision: 1, terms: canonical, extra: true } as never,
        grant,
      ),
    ).toThrow();
  });
});
