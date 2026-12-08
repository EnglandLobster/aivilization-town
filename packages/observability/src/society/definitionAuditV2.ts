/**
 * `definition-audit-v2` rule ids (W1.1): the check names the county definition must pass before a
 * town may open. Wave 0 freezes the vocabulary; Track D implements the checks and the `init` gate.
 *
 * Evidence discipline: a rule id is a check's name, not a claim that a definition passed. The v1
 * audit stays for old definitions and keeps reporting only (RFC §4 D14).
 */

export const DEFINITION_AUDIT_V2_VERSION = 'definition-audit-v2' as const;
export type DefinitionAuditV2Version = typeof DEFINITION_AUDIT_V2_VERSION;

export const DEFINITION_AUDIT_V2_RULE_IDS = [
  'recipe-cost-covering',
  'recipe-cycle-no-arbitrage',
  'quantity-path-no-arbitrage',
  'capacity-cost-accounted',
  'tool-wear-accounted',
  'freight-accounted',
  'daily-depth-bounded',
  'every-good-has-outlet',
  'every-input-has-source',
  'sector-tax-non-negative',
  'land-use-defined',
  'opening-balance-sheet-balanced',
] as const;
export type DefinitionAuditV2RuleId = (typeof DEFINITION_AUDIT_V2_RULE_IDS)[number];

/** The rules whose failure blocks `init` for a definition that declares the gate. */
export const DEFINITION_AUDIT_V2_BLOCKING_RULE_IDS = [
  'recipe-cost-covering',
  'recipe-cycle-no-arbitrage',
  'quantity-path-no-arbitrage',
  'capacity-cost-accounted',
  'tool-wear-accounted',
  'freight-accounted',
  'daily-depth-bounded',
  'every-good-has-outlet',
  'every-input-has-source',
  'sector-tax-non-negative',
  'opening-balance-sheet-balanced',
] as const satisfies readonly DefinitionAuditV2RuleId[];

/** One finding: the rule, the subject it names and the numbers that support it. */
export type DefinitionAuditV2Finding = {
  readonly ruleId: DefinitionAuditV2RuleId;
  readonly severity: 'error' | 'warn' | 'info';
  readonly subject: string;
  readonly detail: string;
};

/** True when the id is one of the frozen v2 rules. */
export function isDefinitionAuditV2RuleId(value: unknown): value is DefinitionAuditV2RuleId {
  return (DEFINITION_AUDIT_V2_RULE_IDS as readonly unknown[]).includes(value);
}
