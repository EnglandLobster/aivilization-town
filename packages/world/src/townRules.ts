/**
 * Minimal generic town-rule entries (`public-town-rule-v1` + `town-rules-v1` sidecar).
 *
 * A rule is one named entry with a structured value set through the ordinary proposal / office
 * act path (`set-town-rule`). Consumers read the current value; the engine only executes what the
 * town wrote. This is the shared shape used until the dedicated rule registry lands; new rules do
 * not add another public action type or office setter.
 */
import {
  assertPublicTownRuleTerms,
  publicParameterRevision,
  type PublicParameterDecision,
  type PublicProposal,
  type PublicTownRuleTerms,
  type PublicTownRuleValue,
} from '@aivilization/governance';
import type { WorldProjection } from './projection';

export const TOWN_RULES_VERSION = 'town-rules-v1' as const;

export type TownRuleEntry = {
  readonly ruleId: string;
  readonly value: PublicTownRuleValue;
  readonly updatedAt: number;
  readonly updatedBy?: string;
};

export type TownRulesState = {
  readonly version: typeof TOWN_RULES_VERSION;
  readonly rules: Readonly<Record<string, TownRuleEntry>>;
};

type WithTownRules = WorldProjection & { readonly townRules?: TownRulesState };

export function createInitialTownRules(
  entries: readonly { readonly ruleId: string; readonly value: PublicTownRuleValue }[],
  at: number,
): TownRulesState {
  return {
    version: TOWN_RULES_VERSION,
    rules: Object.fromEntries(
      entries.map((entry) => [
        entry.ruleId,
        { ruleId: entry.ruleId, value: structuredClone(entry.value), updatedAt: at },
      ]),
    ),
  };
}

export function readTownRulesState(projection: WorldProjection): TownRulesState | undefined {
  return (projection as WithTownRules).townRules;
}

export function writeTownRulesState(
  projection: WorldProjection,
  townRules: TownRulesState,
): WorldProjection {
  return { ...projection, townRules } as WithTownRules;
}

export function readTownRule(
  projection: WorldProjection,
  ruleId: string,
): PublicTownRuleValue | undefined {
  return readTownRulesState(projection)?.rules[ruleId]?.value;
}

export function writeTownRule(
  projection: WorldProjection,
  terms: PublicTownRuleTerms,
  at: number,
  by?: string,
): WorldProjection {
  const current = readTownRulesState(projection);
  if (current === undefined) return projection;
  return writeTownRulesState(projection, {
    ...current,
    rules: {
      ...current.rules,
      [terms.ruleId]: {
        ruleId: terms.ruleId,
        value: structuredClone(terms.value),
        updatedAt: at,
        ...(by === undefined ? {} : { updatedBy: by }),
      },
    },
  });
}

export function decideTownRuleAction(
  projection: WorldProjection,
  proposal: PublicProposal,
): PublicParameterDecision<PublicProposal['action']> {
  const action = proposal.action;
  if (action.kind !== 'set-town-rule') return { accepted: false, reason: 'town-rule:kind' };
  const proposals = projection.publicGovernance?.authority.proposals ?? {};
  const acts = projection.publicGovernance?.authority.offices?.acts;
  const expected = publicParameterRevision(proposals, 'set-town-rule', acts);
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'town-rule:revision-mismatch' };
  try {
    assertPublicTownRuleTerms(action.terms);
  } catch (error) {
    return {
      accepted: false,
      reason: error instanceof Error ? error.message : 'invalid-public-town-rule',
    };
  }
  return { accepted: true, action };
}
