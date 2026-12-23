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
import { roundCents } from '@aivilization/sim-core';
import {
  FRANCHISE_VERSION,
  assertFranchiseAgreement,
  type FormatTemplate,
  type FranchiseAgreement,
} from './formats';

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
        salesReported: roundCents(agreement.salesReported + sales),
        royaltiesPaid: roundCents(agreement.royaltiesPaid + royalty),
      },
    },
  };
}
