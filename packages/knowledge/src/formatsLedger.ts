/**
 * `franchise-v1` aggregate: business-format templates and franchise agreements (RFC W3 §4 D9).
 *
 * A template is the second registrable artifact kind: a resident's own composition of the
 * commercial-freedom primitives (a venue format, bundles, a price table and a name). Nothing here
 * sets a threshold on what a format may be, who may franchise or how many outlets a chain may have;
 * anyone may open the same kind of shop without a template. A franchise agreement is voluntary on
 * both sides, its royalty is a share of committed sales capped by the definition, and it has an end:
 * the public "加盟 X" sign exists only inside its window.
 *
 * Pure decisions over committed state; no clock, randomness or I/O.
 */
import {
  FRANCHISE_VERSION,
  assertFormatTemplate,
  assertFranchiseAgreement,
  type FormatTemplate,
  type FranchiseAgreement,
} from './formats';

/** The definition's franchise ceilings (the `w3.franchise` clause). */
export type FranchiseCeilings = {
  readonly maximumRoyaltyBps: number;
  readonly maximumTermMs: number;
};

export type FormatTemplateRecord = FormatTemplate & { readonly registrantId: string };

export type FranchiseAgreementRecord = FranchiseAgreement & {
  readonly salesReported: number;
  readonly royaltiesPaid: number;
};

export type FormatLedgerState = {
  readonly templates: Readonly<Record<string, FormatTemplateRecord>>;
  readonly agreements: Readonly<Record<string, FranchiseAgreementRecord>>;
};

export const emptyFormatLedger = (): FormatLedgerState => ({ templates: {}, agreements: {} });

export type FormatDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const accept = <T>(value: T): FormatDecision<T> => ({ accepted: true, value });
const refuse = <T>(reason: string): FormatDecision<T> => ({ accepted: false, reason });

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Registers a template; the only rule is a well-formed, new template id. */
export function decideFormatTemplate(input: {
  readonly state: FormatLedgerState;
  readonly template: FormatTemplate;
  readonly registrantId: string;
}): FormatDecision<FormatTemplateRecord> {
  try {
    assertFormatTemplate(input.template);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'franchise:template');
  }
  if (input.state.templates[input.template.templateId] !== undefined)
    return refuse('franchise:duplicate-template');
  return accept({ ...input.template, registrantId: input.registrantId });
}

/** An agreement: the template's registrant licenses it within the definition's ceilings. */
export function decideFranchiseAgreement(input: {
  readonly state: FormatLedgerState;
  readonly agreement: FranchiseAgreement;
  readonly ceilings: FranchiseCeilings;
}): FormatDecision<FranchiseAgreement> {
  const { agreement } = input;
  try {
    assertFranchiseAgreement(agreement);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'franchise:agreement');
  }
  const template = input.state.templates[agreement.templateId];
  if (template === undefined) return refuse('franchise:unknown-template');
  if (template.registrantId !== agreement.franchisorId)
    return refuse('franchise:franchisor-not-registrant');
  if (input.state.agreements[agreement.agreementId] !== undefined)
    return refuse('franchise:duplicate-agreement');
  if (agreement.royaltyBps > input.ceilings.maximumRoyaltyBps)
    return refuse('franchise:royalty-above-cap');
  if (agreement.endsAt - agreement.startsAt > input.ceilings.maximumTermMs)
    return refuse('franchise:term-above-cap');
  return accept(agreement);
}

/** True inside the agreement window `[startsAt, endsAt)`. */
export function franchiseActiveAt(agreement: FranchiseAgreement, at: number): boolean {
  return at >= agreement.startsAt && at < agreement.endsAt;
}

/** The royalty a franchisee owes on `sales` of committed takings: `sales × bps`, to the cent. */
export function franchiseRoyalty(agreement: FranchiseAgreement, sales: number): number {
  if (!Number.isFinite(sales) || sales < 0) throw new Error('invalid-franchise-royalty:sales');
  return round2((sales * agreement.royaltyBps) / 10_000);
}

export function withFormatTemplate(
  state: FormatLedgerState,
  record: FormatTemplateRecord,
): FormatLedgerState {
  if (state.templates[record.templateId] !== undefined)
    throw new Error(`franchise-duplicate-template:${record.templateId}`);
  return { ...state, templates: { ...state.templates, [record.templateId]: record } };
}

export function withFranchiseAgreement(
  state: FormatLedgerState,
  agreement: FranchiseAgreement,
): FormatLedgerState {
  assertFranchiseAgreement(agreement);
  if (agreement.version !== FRANCHISE_VERSION) throw new Error('franchise-version');
  return {
    ...state,
    agreements: {
      ...state.agreements,
      [agreement.agreementId]: { ...agreement, salesReported: 0, royaltiesPaid: 0 },
    },
  };
}

export function withFranchiseRoyalty(
  state: FormatLedgerState,
  agreementId: string,
  sales: number,
  royalty: number,
): FormatLedgerState {
  const agreement = state.agreements[agreementId];
  if (agreement === undefined) throw new Error(`franchise-unknown-agreement:${agreementId}`);
  return {
    ...state,
    agreements: {
      ...state.agreements,
      [agreementId]: {
        ...agreement,
        salesReported: round2(agreement.salesReported + sales),
        royaltiesPaid: round2(agreement.royaltiesPaid + royalty),
      },
    },
  };
}
