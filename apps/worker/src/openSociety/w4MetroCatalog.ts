/**
 * W4 block Ⅱ's operation catalog: the 15 metro names, the key that enables each and the help a
 * resident reads through `town feature` and `features.md` (W4 Wave 0, RFC W4 §6).
 *
 * A leaf module (types only), owned by block Ⅱ after Wave 0. The names are frozen by
 * `w4Seams.test.ts`; block Ⅱ may refine a description or payload line, never a name or its key.
 */
import type { W4FeatureKey } from './featureRegistry';

export const W4_METRO_FEATURE_OPERATION_KEYS = {
  'tax.statement': 'tax-collection-v1',
  'tax.pay': 'tax-collection-v1',
  'tax.ledger': 'tax-collection-v1',
  'services.directory': 'tiered-public-services-v1',
  'service.refer': 'tiered-public-services-v1',
  'service.admit': 'tiered-public-services-v1',
  'service.discharge': 'tiered-public-services-v1',
  'school.enroll': 'tiered-public-services-v1',
  'branch.open': 'multi-branch-enterprise-v1',
  'branch.close': 'multi-branch-enterprise-v1',
  'branch.manager': 'multi-branch-enterprise-v1',
  'branch.transfer': 'multi-branch-enterprise-v1',
  'branch.report': 'multi-branch-enterprise-v1',
  'district.budget': 'district-administration-v1',
  'district.act': 'district-administration-v1',
} as const satisfies Readonly<Record<string, W4FeatureKey>>;
export type W4MetroFeatureOperation = keyof typeof W4_METRO_FEATURE_OPERATION_KEYS;

/** One line per operation: what it does, then its payload as a resident writes it. */
export const W4_METRO_OPERATION_HELP: Readonly<
  Record<W4MetroFeatureOperation, readonly [string, string]>
> = {
  'tax.statement': [
    'Read your own assessments, payments and arrears, and those of the enterprises you own.',
    '{"period"?: text}',
  ],
  'tax.pay': [
    'Pay an assessment (yours, or your enterprise’s from its cash) before withholding falls due.',
    '{"assessmentId": text, "amount"?: number}',
  ],
  'tax.ledger': [
    'Read the town’s published fiscal ledger: monthly revenue by base and the rolling total.',
    '{"period"?: text}',
  ],
  'services.directory': [
    'Read the public care and schooling facilities by tier, with fees and where they are.',
    '{"line"?: "care"|"schooling"}',
  ],
  'service.refer': [
    'As qualified staff on shift at a care facility, refer a patient to a higher tier.',
    '{"residentId": text, "toTierId": text}',
  ],
  'service.admit': [
    'As qualified staff on shift, admit a referred patient (or an objective emergency); a seat and consumables are used.',
    '{"residentId": text, "tierId": text, "referralId"?: text}',
  ],
  'service.discharge': [
    'As qualified staff, discharge an admitted patient.',
    '{"episodeId": text}',
  ],
  'school.enroll': [
    'Enrol at a school tier; above the entry level you need the lower level’s completion.',
    '{"tierId": text, "placeId": text}',
  ],
  'branch.open': [
    'Register premises your enterprise controls as a branch.',
    '{"enterpriseId": text, "premisesId": text}',
  ],
  'branch.close': [
    'Close a branch of your enterprise.',
    '{"enterpriseId": text, "branchId": text}',
  ],
  'branch.manager': [
    'Grant a branch manager a scoped role over one branch.',
    '{"enterpriseId": text, "branchId": text, "managerId": text}',
  ],
  'branch.transfer': [
    'Send stock between your branches over the road (it takes the route’s real time); it cannot be sold while in transit. With only a transferId, take delivery of an arrived transfer.',
    '{"enterpriseId": text, "fromBranchId": text, "toBranchId": text, "lines": [{"commodity": text, "quantity": number}]} or {"enterpriseId": text, "transferId": text}',
  ],
  'branch.report': [
    'Read your enterprise’s segment accounts and the consolidated report.',
    '{"enterpriseId": text}',
  ],
  'district.budget': [
    'Read a district office’s appropriated budget and spending.',
    '{"districtId": text}',
  ],
  'district.act': [
    'As a district office holder, perform a public act inside your district (plot permit, service roster or fee, bus stop); it may pay a named party from the district budget.',
    '{"officeId": text, "act": "plot-permit"|"service-roster"|"service-fee"|"bus-stop", "subjectId"?: text, "detail"?: text, "payeeId"?: text, "amount"?: number}',
  ],
};
