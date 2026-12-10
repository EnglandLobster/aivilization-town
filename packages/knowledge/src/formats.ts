/**
 * `franchise-v1`: business-format templates and franchise agreements (RFC W3 §4 D9).
 *
 * A format template is the second registrable artifact kind: a custom venue format, bundle and
 * prepaid-card templates, a price table and a name. A franchise agreement is a template licence
 * plus use of the name plus a fee and a royalty on committed sales, optionally with restrictive
 * covenants. A franchise outlet is opened by the franchisee's own subject; "加盟 X" is a public
 * fact only while the agreement is valid. Direct chains need no new code.
 *
 * Wave 0 freezes the template and agreement shapes and structural validators only.
 */

export const FRANCHISE_VERSION = 'franchise-v1' as const;
export type FranchiseVersion = typeof FRANCHISE_VERSION;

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
  readonly covenantIds?: readonly string[];
};

/** A public "加盟 X" sign; it exists only while the agreement is valid. */
export type FranchiseSign = {
  readonly version: typeof FRANCHISE_VERSION;
  readonly signId: string;
  readonly outletId: string;
  readonly franchiseeId: string;
  readonly templateId: string;
  readonly agreementId: string;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-format-template:<detail>`. */
export function assertFormatTemplate(template: FormatTemplate): void {
  if (!isRecord(template)) throw new Error('invalid-format-template:shape');
  if (template.version !== FRANCHISE_VERSION) throw new Error('invalid-format-template:version');
  if (!isName(template.templateId) || !isName(template.name) || !isName(template.venueFormat))
    throw new Error('invalid-format-template:identity');
  if (!isArrayOf<string>(template.bundleIds) || !template.bundleIds.every(isName))
    throw new Error('invalid-format-template:bundles');
  if (
    !isArrayOf<{ readonly itemId: string; readonly price: number }>(template.priceTable) ||
    template.priceTable.length === 0
  )
    throw new Error('invalid-format-template:prices');
  for (const line of template.priceTable)
    if (!isRecord(line) || !isName(line.itemId) || !isAmount(line.price))
      throw new Error('invalid-format-template:price-line');
  if (!isTime(template.registeredAt)) throw new Error('invalid-format-template:registered-at');
}

/** Throws `invalid-franchise-agreement:<detail>`. */
export function assertFranchiseAgreement(agreement: FranchiseAgreement): void {
  if (!isRecord(agreement)) throw new Error('invalid-franchise-agreement:shape');
  if (agreement.version !== FRANCHISE_VERSION)
    throw new Error('invalid-franchise-agreement:version');
  if (!isName(agreement.agreementId) || !isName(agreement.templateId))
    throw new Error('invalid-franchise-agreement:identity');
  if (!isName(agreement.franchisorId) || !isName(agreement.franchiseeId))
    throw new Error('invalid-franchise-agreement:parties');
  if (agreement.franchisorId === agreement.franchiseeId)
    throw new Error('invalid-franchise-agreement:self');
  if (!isAmount(agreement.franchiseFee)) throw new Error('invalid-franchise-agreement:fee');
  if (!isBps(agreement.royaltyBps)) throw new Error('invalid-franchise-agreement:royalty');
  if (!isTime(agreement.startsAt) || !isTime(agreement.endsAt))
    throw new Error('invalid-franchise-agreement:time');
  if (agreement.endsAt <= agreement.startsAt) throw new Error('invalid-franchise-agreement:window');
  if (
    agreement.covenantIds !== undefined &&
    (!isArrayOf<string>(agreement.covenantIds) || !agreement.covenantIds.every(isName))
  )
    throw new Error('invalid-franchise-agreement:covenants');
}
