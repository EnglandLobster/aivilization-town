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
export type ConstitutionGrammarVersion = typeof CONSTITUTION_GRAMMAR_VERSION;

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

export type ConstitutionTerms = {
  readonly version: typeof CONSTITUTION_GRAMMAR_VERSION;
  readonly minimumNoticeDays: number;
  readonly amendmentSupermajorityBps: number;
  /** The opening constitution's component ids, so a town that never amends stays byte-identical. */
  readonly openingComponentIds: readonly string[];
  /**
   * Block Ⅰ (additive): the opening components themselves (the four offices and the amendment
   * procedure) as definition data; absent: the opening ids name vacant offices with no acts.
   */
  readonly openingComponents?: readonly ConstitutionComponent[];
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

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

function assertComponent(component: ConstitutionComponent): void {
  if (!isRecord(component)) throw new Error('invalid-constitution-component:shape');
  if (!isName(component.componentId) || !isName(component.kind))
    throw new Error('invalid-constitution-component:identity');
  if (!(CONSTITUTION_COMPONENT_KINDS as readonly string[]).includes(component.kind))
    throw new Error('invalid-constitution-component:kind');
  if (component.scope !== undefined && component.kind !== 'institution')
    throw new Error('invalid-constitution-component:scope-requires-institution');
  switch (component.kind) {
    case 'office':
      if (!isArrayOf<string>(component.publicActs) || component.publicActs.length === 0)
        throw new Error('invalid-constitution-component:office:acts');
      if (
        component.selection !== undefined &&
        !(OFFICE_SELECTION_METHODS as readonly string[]).includes(component.selection)
      )
        throw new Error('invalid-constitution-component:office:selection');
      if (
        component.termMs !== undefined &&
        (!Number.isSafeInteger(component.termMs) || component.termMs <= 0)
      )
        throw new Error('invalid-constitution-component:office:term');
      if (component.holderId !== undefined) {
        if (!isName(component.holderId))
          throw new Error('invalid-constitution-component:office:holder');
        if (component.selection !== 'appointment')
          throw new Error('invalid-constitution-component:office:holder-requires-appointment');
      }
      break;
    case 'collegial-body':
      if (!Number.isSafeInteger(component.seats) || component.seats! <= 0)
        throw new Error('invalid-constitution-component:body:seats');
      if (!['majority', 'supermajority', 'unanimous'].includes(component.voteRule ?? ''))
        throw new Error('invalid-constitution-component:body:vote-rule');
      break;
    case 'procedure':
      if (!Number.isSafeInteger(component.publicNoticeDays) || component.publicNoticeDays! < 0)
        throw new Error('invalid-constitution-component:procedure:notice');
      if (
        component.amendmentSupermajorityBps !== undefined &&
        !isBps(component.amendmentSupermajorityBps)
      )
        throw new Error('invalid-constitution-component:procedure:supermajority');
      break;
    case 'tax-base':
      if (!(TAX_BASE_KINDS as readonly string[]).includes(component.taxBase ?? ''))
        throw new Error('invalid-constitution-component:tax-base:base');
      if (
        !isArrayOf<{ readonly from: number; readonly rateBps: number }>(component.rateTable) ||
        component.rateTable.length === 0
      )
        throw new Error('invalid-constitution-component:tax-base:rates');
      for (const line of component.rateTable) {
        if (!isTime(line.from) || !isBps(line.rateBps))
          throw new Error('invalid-constitution-component:tax-base:line');
      }
      break;
    case 'public-plan':
      if (!isName(component.conditionSource))
        throw new Error('invalid-constitution-component:plan:source');
      if (!['transfer', 'service'].includes(component.provisionKind ?? ''))
        throw new Error('invalid-constitution-component:plan:kind');
      break;
    case 'institution':
      if (
        component.scope !== undefined &&
        (!isRecord(component.scope) || !isName(component.scope.districtId))
      )
        throw new Error('invalid-constitution-component:institution:scope');
      if (!Number.isFinite(component.budget) || component.budget! < 0)
        throw new Error('invalid-constitution-component:institution:budget');
      if (!Number.isSafeInteger(component.establishment) || component.establishment! < 0)
        throw new Error('invalid-constitution-component:institution:establishment');
      break;
    case 'delegation':
      if (!isName(component.delegateTo))
        throw new Error('invalid-constitution-component:delegation:delegate');
      if (!Number.isSafeInteger(component.maximumTermMs) || component.maximumTermMs! <= 0)
        throw new Error('invalid-constitution-component:delegation:term');
      if (component.recallable !== true)
        throw new Error('invalid-constitution-component:delegation:recall');
      break;
  }
}

/** Throws `invalid-constitution-terms:<detail>`. */
export function assertConstitutionTerms(terms: ConstitutionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-constitution-terms:shape');
  if (terms.version !== CONSTITUTION_GRAMMAR_VERSION)
    throw new Error('invalid-constitution-terms:version');
  if (!Number.isSafeInteger(terms.minimumNoticeDays) || terms.minimumNoticeDays < 0)
    throw new Error('invalid-constitution-terms:notice');
  if (!isBps(terms.amendmentSupermajorityBps) || terms.amendmentSupermajorityBps <= 5_000)
    throw new Error('invalid-constitution-terms:supermajority');
  if (!isArrayOf<string>(terms.openingComponentIds) || terms.openingComponentIds.length === 0)
    throw new Error('invalid-constitution-terms:opening');
  if (terms.openingComponents !== undefined) {
    if (!isArrayOf<ConstitutionComponent>(terms.openingComponents))
      throw new Error('invalid-constitution-terms:opening-components');
    for (const component of terms.openingComponents) assertComponent(component);
    const ids = new Set(terms.openingComponents.map((component) => component.componentId));
    if (!terms.openingComponentIds.every((id) => ids.has(id)))
      throw new Error('invalid-constitution-terms:opening-components-cover');
  }
}

/** Throws `invalid-constitution-amendment:<detail>`. */
export function assertConstitutionAmendment(
  amendment: ConstitutionAmendment,
  terms?: ConstitutionTerms,
): void {
  if (!isRecord(amendment)) throw new Error('invalid-constitution-amendment:shape');
  if (amendment.version !== CONSTITUTION_GRAMMAR_VERSION)
    throw new Error('invalid-constitution-amendment:version');
  if (!isName(amendment.amendmentId) || !isName(amendment.proposerId))
    throw new Error('invalid-constitution-amendment:identity');
  if (!isArrayOf<ConstitutionComponent>(amendment.components) || amendment.components.length === 0)
    throw new Error('invalid-constitution-amendment:components');
  for (const component of amendment.components) assertComponent(component);
  if (!Number.isSafeInteger(amendment.publicNoticeDays) || amendment.publicNoticeDays < 0)
    throw new Error('invalid-constitution-amendment:notice');
  if (!isBps(amendment.supermajorityBps) || amendment.supermajorityBps <= 5_000)
    throw new Error('invalid-constitution-amendment:supermajority');
  if (!isTime(amendment.proposedAt)) throw new Error('invalid-constitution-amendment:proposed-at');
  if (amendment.promulgationAt !== undefined) {
    if (!isTime(amendment.promulgationAt))
      throw new Error('invalid-constitution-amendment:promulgation');
    if (amendment.promulgationAt < amendment.proposedAt + amendment.publicNoticeDays * 86_400_000)
      throw new Error('invalid-constitution-amendment:notice-not-elapsed');
  }
  if (terms !== undefined) {
    if (amendment.publicNoticeDays < terms.minimumNoticeDays)
      throw new Error('invalid-constitution-amendment:notice-below-floor');
    if (amendment.supermajorityBps < terms.amendmentSupermajorityBps)
      throw new Error('invalid-constitution-amendment:supermajority-below-floor');
  }
}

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
