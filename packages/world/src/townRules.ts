/**
 * `town-rules-v1` world sidecar, reads and decision check.
 *
 * A town rule is one named entry in the definition (`gen2.townRules`); the action `set-town-rule`
 * carries the complete values map. The committed sidecar keeps the current value of every rule,
 * initialized with the definition defaults and updated by the ordinary proposal/office-act path.
 * No per-rule action, event or second ledger is needed.
 *
 * Replay compatibility: towns archived while the old single-entry `public-town-rule-v1` terms were
 * in use are still validated and applied, but new actions always carry the complete values map.
 */
import {
  assertPublicTownRuleTerms,
  assertTownRuleSetForRules,
  defaultTownRuleValues,
  publicParameterRevision,
  PUBLIC_TOWN_RULE_PARAMETER_VERSION,
  TOWN_RULE_SET_VERSION,
  type PublicGovernanceState,
  type PublicProposal,
  type PublicTownRuleTerms,
  type TownRuleSetTerms,
  type TownRulesTerms,
  type TownRuleValue,
} from '@aivilization/governance';
import type { WorldProjection } from './projection';

export {
  assertTownRuleSetForRules,
  assertTownRuleSetTerms,
  assertTownRulesTerms,
  assertTownRuleValue,
  defaultTownRuleValues,
  TOWN_RULE_SET_VERSION,
  TOWN_RULES_VERSION,
  type TownRuleBounds,
  type TownRuleChangeBy,
  type TownRuleEntry,
  type TownRuleKind,
  type TownRuleRecord,
  type TownRuleSetTerms,
  type TownRulesTerms,
  type TownRuleValue,
} from '@aivilization/governance';

export type TownRuleStateEntry = {
  readonly ruleId: string;
  readonly value: TownRuleValue;
  readonly updatedAt: number;
  readonly updatedBy?: string;
};

export type TownRulesState = {
  readonly version: typeof TOWN_RULES_VERSION;
  readonly rules: Readonly<Record<string, TownRuleStateEntry>>;
};

type WithTownRules = WorldProjection & { readonly townRules?: TownRulesState };

export function createInitialTownRules(
  entries: readonly { readonly ruleId: string; readonly value: TownRuleValue }[],
  at: number,
): TownRulesState {
  return {
    version: 'town-rules-v1',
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
): TownRuleValue | undefined {
  const sidecar = readTownRulesState(projection)?.rules[ruleId];
  if (sidecar !== undefined) return sidecar.value;
  const latest = latestTownRuleSet(projection.publicGovernance?.authority);
  if (latest === undefined) return undefined;
  if (isLegacyTownRuleTerms(latest))
    return latest.ruleId === ruleId ? structuredClone(latest.value) : undefined;
  return Object.hasOwn(latest.values, ruleId)
    ? structuredClone(latest.values[ruleId]!)
    : undefined;
}

export type LegacyTownRuleTerms = PublicTownRuleTerms & {
  readonly version: typeof PUBLIC_TOWN_RULE_PARAMETER_VERSION;
};

function isLegacyTownRuleTerms(terms: unknown): terms is LegacyTownRuleTerms {
  return (
    terms !== null &&
    typeof terms === 'object' &&
    (terms as { readonly version?: unknown }).version === PUBLIC_TOWN_RULE_PARAMETER_VERSION
  );
}

/**
 * Apply one committed rule setting to the sidecar. New terms carry the complete values map; the
 * legacy single-entry terms update just their own entry for archived journals.
 */
export function writeTownRule(
  projection: WorldProjection,
  terms: TownRuleSetTerms | LegacyTownRuleTerms,
  at: number,
  by?: string,
): WorldProjection {
  const current = readTownRulesState(projection);
  if (current === undefined) return projection;
  const entries: [string, TownRuleValue][] = isLegacyTownRuleTerms(terms)
    ? [[terms.ruleId, terms.value]]
    : Object.entries(terms.values);
  const rules: Record<string, TownRuleStateEntry> = { ...current.rules };
  for (const [ruleId, value] of entries) {
    rules[ruleId] = {
      ruleId,
      value: structuredClone(value),
      updatedAt: at,
      ...(by === undefined ? {} : { updatedBy: by }),
    };
  }
  return writeTownRulesState(projection, { ...current, rules });
}

/** The latest committed rule setting, for reading projections without an initialized sidecar. */
function latestTownRuleSet(
  authority: PublicGovernanceState | undefined,
): TownRuleSetTerms | LegacyTownRuleTerms | undefined {
  if (authority === undefined) return undefined;
  let latest: TownRuleSetTerms | LegacyTownRuleTerms | undefined;
  let latestAt = -1;
  let latestId = '';
  const consider = (
    action: { readonly kind: string; readonly terms: unknown },
    at: number,
    id: string,
  ) => {
    if (action.kind !== 'set-town-rule') return;
    if (latest === undefined || at > latestAt || (at === latestAt && id > latestId)) {
      latest = action.terms as TownRuleSetTerms | LegacyTownRuleTerms;
      latestAt = at;
      latestId = id;
    }
  };
  for (const proposal of Object.values(authority.proposals) as readonly PublicProposal[]) {
    if (proposal.status !== 'executed') continue;
    consider(proposal.action, proposal.executedAt ?? 0, proposal.id);
  }
  for (const act of Object.values(authority.offices?.acts ?? {})) {
    if (act.status !== 'in-force') continue;
    consider(act.action, act.tookEffectAt ?? act.at, act.id);
  }
  return latest;
}

/**
 * Current values of every rule: definition defaults overlaid by the committed sidecar, or by the
 * latest committed decision when read before the sidecar exists (pure tests).
 */
export function townRuleValues(
  rules: TownRulesTerms,
  world: WorldProjection | Pick<WorldProjection, 'publicGovernance'> | undefined,
): Readonly<Record<string, TownRuleValue>> {
  const defaults = defaultTownRuleValues(rules);
  if (world === undefined) return defaults;
  const sidecar = readTownRulesState(world as WorldProjection);
  if (sidecar !== undefined) {
    const out: Record<string, TownRuleValue> = { ...defaults };
    for (const rule of rules.rules) {
      const entry = sidecar.rules[rule.key];
      if (entry !== undefined) out[rule.key] = structuredClone(entry.value);
    }
    return out;
  }
  const latest = latestTownRuleSet(world.publicGovernance?.authority);
  if (latest === undefined) return defaults;
  const out: Record<string, TownRuleValue> = { ...defaults };
  const expected = new Set(rules.rules.map((rule) => rule.key));
  if (isLegacyTownRuleTerms(latest)) {
    if (expected.has(latest.ruleId)) out[latest.ruleId] = structuredClone(latest.value);
    return out;
  }
  for (const rule of rules.rules) {
    if (Object.hasOwn(latest.values, rule.key))
      out[rule.key] = structuredClone(latest.values[rule.key]!);
  }
  return out;
}

/** Current value of one rule (undefined when the rule is not in the definition). */
export function townRuleValue(
  rules: TownRulesTerms,
  world: WorldProjection | Pick<WorldProjection, 'publicGovernance'> | undefined,
  key: string,
): TownRuleValue | undefined {
  if (!rules.rules.some((rule) => rule.key === key)) return undefined;
  return townRuleValues(rules, world)[key];
}

/** The complete action terms that would keep every rule where it currently is. */
export function standingTownRuleTerms(
  rules: TownRulesTerms,
  world: WorldProjection | Pick<WorldProjection, 'publicGovernance'> | undefined,
): TownRuleSetTerms {
  return {
    version: TOWN_RULE_SET_VERSION,
    values: { ...townRuleValues(rules, world) },
  };
}

/** Validate a `set-town-rule` proposal against the definition and revision. */
export function decideTownRuleAction(
  world: Pick<WorldProjection, 'publicGovernance'>,
  proposal: Pick<PublicProposal, 'action'>,
  rules: TownRulesTerms | undefined,
): { readonly accepted: true } | { readonly accepted: false; readonly reason: string } {
  const action = proposal.action;
  if (action.kind !== 'set-town-rule')
    return { accepted: false, reason: 'public-action-kind-mismatch' };
  const authority = world.publicGovernance?.authority;
  const expected = publicParameterRevision(
    authority?.proposals ?? {},
    'set-town-rule',
    authority?.offices?.acts,
  );
  if (action.expectedRevision !== expected)
    return { accepted: false, reason: 'public-parameter-revision-conflict' };
  try {
    const terms: unknown = action.terms;
    if (isLegacyTownRuleTerms(terms)) {
      assertPublicTownRuleTerms(terms);
      return { accepted: true };
    }
    if (rules === undefined) return { accepted: false, reason: 'town-rules-not-defined' };
    assertTownRuleSetForRules(terms as TownRuleSetTerms, rules);
  } catch (error) {
    return {
      accepted: false,
      reason: error instanceof Error ? error.message : 'invalid-town-rule-set',
    };
  }
  return { accepted: true };
}
