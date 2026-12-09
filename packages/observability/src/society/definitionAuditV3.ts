/**
 * `definition-audit-v3` rule ids (W2a.1): the names of the checks a county-v2 definition must pass
 * for its attribute space and combination laws. Wave 0 freezes the vocabulary; Track K implements
 * the proof and the `init` gate. T5–T9 move to W2b with research and variants.
 *
 * Evidence discipline: a rule id is a check's name, not a claim that any definition passed.
 */

export const DEFINITION_AUDIT_V3_VERSION = 'definition-audit-v3' as const;
export type DefinitionAuditV3Version = typeof DEFINITION_AUDIT_V3_VERSION;

export const DEFINITION_AUDIT_V3_RULE_IDS = [
  'attribute-bounds',
  'extensive-conservation',
  'intensive-bounded-mixing',
  'law-no-arbitrage',
  'law-output-bounded',
  'stepping-stone-demand',
  'no-dominant-point',
  'destruction-and-renewal',
] as const;
export type DefinitionAuditV3RuleId = (typeof DEFINITION_AUDIT_V3_RULE_IDS)[number];

/** The RFC's T-numbers the W2a checks cover; T5–T9 move to W2b with research. */
export const DEFINITION_AUDIT_V3_RULE_TAGS = ['T1', 'T2', 'T3', 'T4', 'T10'] as const;
export type DefinitionAuditV3RuleTag = (typeof DEFINITION_AUDIT_V3_RULE_TAGS)[number];

/**
 * The frozen W2a checks, mapped to the RFC's T1–T4 and T10:
 * T1 `law-no-arbitrage`, T2 `extensive-conservation`/`intensive-bounded-mixing`/`law-output-bounded`,
 * T3 `stepping-stone-demand`, T4 `no-dominant-point`, T10 `destruction-and-renewal`, plus
 * `attribute-bounds` for every reachable setting.
 */
export const DEFINITION_AUDIT_V3_BLOCKING_RULE_IDS = [
  'attribute-bounds',
  'extensive-conservation',
  'intensive-bounded-mixing',
  'law-no-arbitrage',
  'law-output-bounded',
  'stepping-stone-demand',
  'no-dominant-point',
  'destruction-and-renewal',
] as const satisfies readonly DefinitionAuditV3RuleId[];

/** One finding: the rule, the subject it names and the numbers that support it. */
export type DefinitionAuditV3Finding = {
  readonly ruleId: DefinitionAuditV3RuleId;
  readonly severity: 'error' | 'warn' | 'info';
  readonly subject: string;
  readonly detail: string;
};

/** True when the id is one of the frozen v3 rules. */
export function isDefinitionAuditV3RuleId(value: unknown): value is DefinitionAuditV3RuleId {
  return (DEFINITION_AUDIT_V3_RULE_IDS as readonly unknown[]).includes(value);
}
