/**
 * `franchise-v1`: business-format templates and franchise agreements (RFC W3 §4 D9).
 *
 * A format template is the second registrable artifact kind: a custom venue format, bundle and
 * prepaid-card templates, a price table and a name. A franchise agreement is a template licence
 * plus use of the name plus a fee and a royalty on committed sales. A franchise outlet is opened by the franchisee's own subject; "加盟 X" is a public
 * fact only while the agreement is valid. Direct chains need no new code.
 *
 * Wave 0 freezes the template and agreement shapes and structural validators only.
 */

export const FRANCHISE_VERSION = 'franchise-v1' as const;

/** The second registrable artifact kind: a business format template. */
export type FormatTemplate = {
  readonly version: typeof FRANCHISE_VERSION;
  readonly templateId: string;
  readonly name: string;
  readonly venueFormat: string;
  readonly bundleIds: readonly string[];
  readonly priceTable: readonly { readonly itemId: string; readonly price: number }[];
  readonly registeredAt: number;
};

export type FranchiseAgreement = {
  readonly version: typeof FRANCHISE_VERSION;
  readonly agreementId: string;
  readonly templateId: string;
  readonly franchisorId: string;
  readonly franchiseeId: string;
  readonly franchiseFee: number;
  readonly royaltyBps: number;
  readonly startsAt: number;
  readonly endsAt: number;
};
