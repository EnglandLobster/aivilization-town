/**
 * `research-trials-v1`: a trial is a costly process, not a dice roll in the abstract (RFC W2b §4
 * D11).
 *
 * The setting names one existing parent artifact (a definition recipe is the root), a technique
 * setting and same-family input substitutions. The laws evaluate the trial; the completed
 * specification is a real good. The definition-time audit ids T5–T9 are frozen here.
 *
 * Types, version constants and structural validators only.
 */

export const RESEARCH_TRIALS_VERSION = 'research-trials-v1' as const;
export type ResearchTrialsVersion = typeof RESEARCH_TRIALS_VERSION;

/** The five definition-time research proof ids (T1–T4 and T10 stay in `definition-audit-v3`). */
export const RESEARCH_AUDIT_RULE_IDS = ['T5', 'T6', 'T7', 'T8', 'T9'] as const;
export type ResearchAuditRuleId = (typeof RESEARCH_AUDIT_RULE_IDS)[number];

/** One input replacement inside the parent's product family. */
export type ResearchSubstitution = {
  readonly commodity: string;
  readonly quantity: number;
};

/** What a resident commits before a trial runs. */
export type ResearchTrialSetting = {
  readonly version: typeof RESEARCH_TRIALS_VERSION;
  readonly trialId: string;
  readonly researcherId: string;
  readonly parentArtifactId: string;
  readonly lawId: string;
  readonly technique: Readonly<Record<string, number>>;
  readonly substitutions: readonly ResearchSubstitution[];
};

export type ResearchTrialsTerms = {
  readonly version: typeof RESEARCH_TRIALS_VERSION;
  /** A definition-declared bound on concurrent or daily trials per resident. */
  readonly maxTrialsPerResident: number;
  /** The definition's landscape roughness interval the audit gate checks. */
  readonly landscapeRoughness: number;
  readonly auditRules: readonly ResearchAuditRuleId[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isBounded = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assertTechnique(value: unknown): asserts value is Readonly<Record<string, number>> {
  if (!isRecord(value)) throw new Error('technique');
  for (const [knob, setting] of Object.entries(value)) {
    if (knob.trim() === '') throw new Error(`technique-knob:${knob}`);
    if (!isBounded(setting)) throw new Error(`technique-value:${knob}`);
  }
}

/** Throws `invalid-research-trial:<detail>`. */
export function assertResearchTrialSetting(setting: ResearchTrialSetting): void {
  if (!isRecord(setting)) throw new Error('invalid-research-trial:shape');
  if (setting.version !== RESEARCH_TRIALS_VERSION)
    throw new Error('invalid-research-trial:version');
  for (const [field, value] of [
    ['trial', setting.trialId],
    ['researcher', setting.researcherId],
    ['parent', setting.parentArtifactId],
    ['law', setting.lawId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-research-trial:${field}`);
  try {
    assertTechnique(setting.technique);
  } catch (error) {
    throw new Error(
      `invalid-research-trial:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isArrayOf(setting.substitutions)) throw new Error('invalid-research-trial:substitutions');
  const seen = new Set<string>();
  for (const [index, entry] of setting.substitutions.entries()) {
    if (!isRecord(entry)) throw new Error(`invalid-research-trial:substitution:${index}`);
    if (!isName(entry.commodity)) throw new Error(`invalid-research-trial:commodity:${index}`);
    if (seen.has(entry.commodity))
      throw new Error(`invalid-research-trial:duplicate:${entry.commodity}`);
    seen.add(entry.commodity);
    if (
      typeof entry.quantity !== 'number' ||
      !Number.isFinite(entry.quantity) ||
      entry.quantity <= 0
    )
      throw new Error(`invalid-research-trial:quantity:${index}`);
  }
}

/** Throws `invalid-research-trials-terms:<detail>`. */
export function assertResearchTrialsTerms(terms: ResearchTrialsTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-research-trials-terms:shape');
  if (terms.version !== RESEARCH_TRIALS_VERSION)
    throw new Error('invalid-research-trials-terms:version');
  if (!Number.isSafeInteger(terms.maxTrialsPerResident) || terms.maxTrialsPerResident < 1)
    throw new Error('invalid-research-trials-terms:trial-cap');
  if (
    typeof terms.landscapeRoughness !== 'number' ||
    !Number.isFinite(terms.landscapeRoughness) ||
    terms.landscapeRoughness < 0 ||
    terms.landscapeRoughness > 1
  )
    throw new Error('invalid-research-trials-terms:roughness');
  if (!isArrayOf(terms.auditRules) || terms.auditRules.length === 0)
    throw new Error('invalid-research-trials-terms:audit-rules');
  for (const rule of terms.auditRules)
    if (!(RESEARCH_AUDIT_RULE_IDS as readonly string[]).includes(rule))
      throw new Error(`invalid-research-trials-terms:audit-rule:${String(rule)}`);
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
