/**
 * `pledge-enforcement-v1`: the secured party's enforcement decision (W4 block Ⅰ, RFC W4 §1 D9).
 *
 * The default fact comes first (recorded by the day-end cadence, never by the enforcer); after the
 * grace days the secured party, and only it, enforces by a method the town allows. An accepted
 * insolvency case stays every individual recovery, so enforcement against a pledgor under the stay
 * is refused by name whatever the method.
 */
import { isName } from '../commercialBank/shape';
import type { PledgeEnforcementRefusal, PledgeEnforcementTerms } from './contracts';

const DAY_MS = 86_400_000;

export type PledgeEnforcementDecision =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: PledgeEnforcementRefusal | 'pledge:grace-period' };

export function decidePledgeEnforcement(input: {
  readonly terms: PledgeEnforcementTerms;
  readonly pledgeActive: boolean;
  readonly securedPartyId: string | undefined;
  readonly actorId: string;
  readonly method: string;
  /** When the committed default fact was recorded; absent: no default fact. */
  readonly defaultedAt: number | undefined;
  readonly pledgorUnderStay: boolean;
  readonly at: number;
}): PledgeEnforcementDecision {
  if (!input.pledgeActive || !isName(input.securedPartyId))
    return { accepted: false, reason: 'pledge:no-default-fact' };
  if (input.actorId !== input.securedPartyId)
    return { accepted: false, reason: 'pledge:not-secured-party' };
  if (input.defaultedAt === undefined) return { accepted: false, reason: 'pledge:no-default-fact' };
  if (!(input.terms.methods as readonly string[]).includes(input.method))
    return { accepted: false, reason: 'pledge:method-not-in-contract' };
  if (input.pledgorUnderStay) return { accepted: false, reason: 'pledge:insolvency-stay' };
  if (input.at < input.defaultedAt + input.terms.graceDays * DAY_MS)
    return { accepted: false, reason: 'pledge:grace-period' };
  return { accepted: true };
}
