/**
 * `pledge-enforcement-v1`: the enforcement point a W1 pledge default lacked (W4 Wave 0, D9).
 *
 * The day-end cadence only records the default fact. The secured party then enforces, by the
 * method the contract chose: an automatic title transfer (the W1 semantics) or a judicial auction.
 * Both are refused while an insolvency stay covers the pledgor. Where the collateral sits is read
 * through `LocatedStockPort`.
 *
 * Types, version constants and structural validators only.
 */
import { isName, isRecord, isTime, isList } from '../commercialBank/shape';

export const PLEDGE_ENFORCEMENT_VERSION = 'pledge-enforcement-v1' as const;
export type PledgeEnforcementVersion = typeof PLEDGE_ENFORCEMENT_VERSION;

/** The two enforcement methods a pledge contract may choose (D9). */
export const PLEDGE_ENFORCEMENT_METHODS = ['automatic-transfer', 'judicial-auction'] as const;
export type PledgeEnforcementMethod = (typeof PLEDGE_ENFORCEMENT_METHODS)[number];

/** The named refusals of enforcement. */
export const PLEDGE_ENFORCEMENT_REFUSALS = [
  'pledge:no-default-fact',
  'pledge:not-secured-party',
  'pledge:insolvency-stay',
  'pledge:method-not-in-contract',
] as const;
export type PledgeEnforcementRefusal = (typeof PLEDGE_ENFORCEMENT_REFUSALS)[number];

/** `w4.pledgeEnforcement`: which methods the town allows a contract to choose. */
export type PledgeEnforcementTerms = {
  readonly version: typeof PLEDGE_ENFORCEMENT_VERSION;
  readonly methods: readonly PledgeEnforcementMethod[];
  /** Days after the default fact before the secured party may enforce. */
  readonly graceDays: number;
};

/** One enforcement request, as the secured party states it. */
export type PledgeEnforcementRequest = {
  readonly version: typeof PLEDGE_ENFORCEMENT_VERSION;
  readonly pledgeId: string;
  readonly securedPartyId: string;
  readonly method: PledgeEnforcementMethod;
  readonly defaultFactId: string;
  readonly at: number;
};

/** Throws `invalid-pledge-enforcement-terms:<detail>`. */
export function assertPledgeEnforcementTerms(terms: PledgeEnforcementTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-pledge-enforcement-terms:shape');
  if (terms.version !== PLEDGE_ENFORCEMENT_VERSION)
    throw new Error('invalid-pledge-enforcement-terms:version');
  if (
    !isList(terms.methods) ||
    terms.methods.length === 0 ||
    new Set(terms.methods).size !== terms.methods.length ||
    !terms.methods.every((method) =>
      (PLEDGE_ENFORCEMENT_METHODS as readonly string[]).includes(method),
    )
  )
    throw new Error('invalid-pledge-enforcement-terms:methods');
  if (!Number.isSafeInteger(terms.graceDays) || terms.graceDays < 0)
    throw new Error('invalid-pledge-enforcement-terms:grace');
}

/** Throws `invalid-pledge-enforcement-request:<detail>`. */
export function assertPledgeEnforcementRequest(request: PledgeEnforcementRequest): void {
  if (!isRecord(request)) throw new Error('invalid-pledge-enforcement-request:shape');
  if (request.version !== PLEDGE_ENFORCEMENT_VERSION)
    throw new Error('invalid-pledge-enforcement-request:version');
  if (
    !isName(request.pledgeId) ||
    !isName(request.securedPartyId) ||
    !isName(request.defaultFactId)
  )
    throw new Error('invalid-pledge-enforcement-request:identity');
  if (!(PLEDGE_ENFORCEMENT_METHODS as readonly string[]).includes(request.method))
    throw new Error('invalid-pledge-enforcement-request:method');
  if (!isTime(request.at)) throw new Error('invalid-pledge-enforcement-request:at');
}
