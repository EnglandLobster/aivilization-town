/**
 * `constitution-grammar-v1` and the higher law (RFC W3 §4 D6).
 *
 * A public body's charter is a constitution composed only from seven closed component kinds:
 * offices, collegial bodies, procedures, tax bases, public plans, institutions and delegations.
 * The opening four offices are an opening constitution. An amendment follows the constitution's
 * own procedure: proposal, public notice, its supermajority, notice period, then effect; a later
 * lawful procedure may overturn it. The higher law is an external parameter the town cannot amend:
 * HL1–HL7 are checked both when a change is promulgated and again when it executes.
 *
 * Wave 0 freezes the closed sets, the amendment shape and structural validators only.
 */

export const CONSTITUTION_GRAMMAR_VERSION = 'constitution-grammar-v1' as const;

/** The seven closed component kinds a constitution may be composed from. */
export const CONSTITUTION_COMPONENT_KINDS = [
  'office',
  'collegial-body',
  'procedure',
  'tax-base',
  'public-plan',
  'institution',
  'delegation',
] as const;
export type ConstitutionComponentKind = (typeof CONSTITUTION_COMPONENT_KINDS)[number];

/** The closed set of objectively measurable tax bases. */
export const TAX_BASE_KINDS = [
  'wages',
  'sector-sales',
  'land-rent',
  'land-sale',
  'inheritance',
  'commodity-consumption',
  // W4 Wave 0 (append-only, RFC W4 D10): a non-residential holding assessed on its latest committed
  // price or opening registration value. The code never estimates a value.
  'property-holding',
] as const;
export type TaxBaseKind = (typeof TAX_BASE_KINDS)[number];

/** How an office holder is produced. */
export const OFFICE_SELECTION_METHODS = ['election', 'appointment', 'lot'] as const;
export type OfficeSelectionMethod = (typeof OFFICE_SELECTION_METHODS)[number];

/** One constitution component; the fields a kind requires are checked structurally. */
export type ConstitutionComponent = {
  readonly componentId: string;
  readonly kind: ConstitutionComponentKind;
  /** `office`: which closed public acts it holds, how it is filled and its term. */
  readonly publicActs?: readonly string[];
  readonly selection?: OfficeSelectionMethod;
  readonly termMs?: number;
  /** Block Ⅰ (additive): the holder an `appointment` names; elections fill seats elsewhere. */
  readonly holderId?: string;
  /** `collegial-body`: seats and voting rule. */
  readonly seats?: number;
  readonly voteRule?: 'majority' | 'supermajority' | 'unanimous';
  /** `procedure`: proposal threshold, notice and amendment majority. */
  readonly proposalThreshold?: number;
  readonly publicNoticeDays?: number;
  readonly amendmentSupermajorityBps?: number;
  /** `tax-base`: a measurable base and a progressive rate table. */
  readonly taxBase?: TaxBaseKind;
  readonly rateTable?: readonly { readonly from: number; readonly rateBps: number }[];
  /** `public-plan`: a condition source and a transfer or service. */
  readonly conditionSource?: string;
  readonly provisionKind?: 'transfer' | 'service';
  /** `institution`: budget and establishment. */
  readonly budget?: number;
  readonly establishment?: number;
  /** `delegation`: a time-limited, recallable control over a public resource. */
  readonly delegateTo?: string;
  readonly maximumTermMs?: number;
  readonly recallable?: true;
  /**
   * W4 Wave 0 (optional, RFC W4 D13): narrows an `institution` to one district. A district office
   * acts only inside its district and never holds a power to tax. Absent on every W3 component.
   */
  readonly scope?: ConstitutionComponentScope;
};

/** The one scope field W4 adds to a constitution component (D13). */
export type ConstitutionComponentScope = { readonly districtId: string };

/** One amendment: proposal, public notice and the constitution's own vote. */
export type ConstitutionAmendment = {
  readonly version: typeof CONSTITUTION_GRAMMAR_VERSION;
  readonly amendmentId: string;
  readonly proposerId: string;
  readonly components: readonly ConstitutionComponent[];
  readonly publicNoticeDays: number;
  readonly supermajorityBps: number;
  readonly proposedAt: number;
  readonly promulgationAt?: number;
};

/** The seven higher-law rules. */
export const HIGHER_LAW_RULE_IDS = ['HL1', 'HL2', 'HL3', 'HL4', 'HL5', 'HL6', 'HL7'] as const;
export type HigherLawRuleId = (typeof HIGHER_LAW_RULE_IDS)[number];

export type HigherLawRule = {
  readonly ruleId: HigherLawRuleId;
  /** A short stable statement of the floor; the mechanism is code plus the policy version. */
  readonly floor: string;
};

/** The external higher law. A town may not amend it; both promulgation and execution check it. */
export type HigherLawTerms = {
  readonly version: 'higher-law-v1';
  readonly rules: readonly HigherLawRule[];
  readonly checksAt: readonly ['promulgation', 'execution'];
  /** Block Ⅰ (additive): the numeric floors and ceilings HL5 and HL6 check. */
  readonly bounds?: HigherLawBounds;
};

/** The higher law's numbers: the town cannot amend them. */
export type HigherLawBounds = {
  readonly maximumTaxRateBps: number;
  readonly minimumNoticeDays: number;
  readonly maximumDelegationTermMs: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-higher-law-terms:<detail>`; all seven rules are required. */
export function assertHigherLawTerms(terms: HigherLawTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-higher-law-terms:shape');
  if (terms.version !== 'higher-law-v1') throw new Error('invalid-higher-law-terms:version');
  if (!isArrayOf<HigherLawRule>(terms.rules) || terms.rules.length !== HIGHER_LAW_RULE_IDS.length)
    throw new Error('invalid-higher-law-terms:rules');
  const seen = new Set<string>();
  for (const rule of terms.rules) {
    if (!(HIGHER_LAW_RULE_IDS as readonly string[]).includes(rule.ruleId))
      throw new Error('invalid-higher-law-terms:rule-id');
    if (seen.has(rule.ruleId)) throw new Error('invalid-higher-law-terms:duplicate-rule');
    seen.add(rule.ruleId);
    if (!isName(rule.floor)) throw new Error('invalid-higher-law-terms:floor');
  }
  if (terms.checksAt[0] !== 'promulgation' || terms.checksAt[1] !== 'execution')
    throw new Error('invalid-higher-law-terms:checks');
  if (terms.bounds !== undefined) {
    const bounds = terms.bounds;
    if (!isRecord(bounds)) throw new Error('invalid-higher-law-terms:bounds');
    if (!isBps(bounds.maximumTaxRateBps) || bounds.maximumTaxRateBps >= 10_000)
      throw new Error('invalid-higher-law-terms:bounds:tax');
    if (!Number.isSafeInteger(bounds.minimumNoticeDays) || bounds.minimumNoticeDays < 0)
      throw new Error('invalid-higher-law-terms:bounds:notice');
    if (
      !Number.isSafeInteger(bounds.maximumDelegationTermMs) ||
      bounds.maximumDelegationTermMs <= 0
    )
      throw new Error('invalid-higher-law-terms:bounds:delegation');
  }
}
