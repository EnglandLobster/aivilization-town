/**
 * `secured-credit-v1` feature module (W1 Track C): the town's LTV and minimum-pledge calibration,
 * read from `w1.credit`, plus the activation checks that keep a hand-edited definition from
 * enabling a loan the mechanism would refuse.
 *
 * The registry row lives in `w1FeatureRegistry.ts`; the feature adds no tool schema and no Skill
 * page in W1 and is off unless the town explicitly enables it.
 */
import { assertBilateralLoanPolicy, type BilateralLoanPolicy } from '@aivilization/credit';
import type { TownDefinition, W1Terms } from '@aivilization/world';

type SecuredCreditV1Terms = W1Terms['credit'];

/** Simulation milliseconds in the annual rate's year; a mechanism calibration, not content. */
const SECURED_CREDIT_V1_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** The pure mechanism's policy: the definition's bounds plus the mechanism's year length. */
function securedCreditV1Policy(terms: SecuredCreditV1Terms): BilateralLoanPolicy {
  return {
    version: terms.version,
    maxLtvBps: terms.maxLtvBps,
    minPledgeValue: terms.minPledgeValue,
    yearMs: SECURED_CREDIT_V1_YEAR_MS,
  };
}

/** A town's credit clauses must be inside the code bounds before the feature is enabled. */
function assertSecuredCreditV1Terms(terms: SecuredCreditV1Terms): void {
  try {
    assertBilateralLoanPolicy(securedCreditV1Policy(terms));
  } catch (error) {
    throw new Error(
      `invalid-secured-credit-v1-terms:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The policy a chosen town runs, or `undefined` when the feature is off. */
export function securedCreditV1PolicyOf(
  definition: TownDefinition,
): BilateralLoanPolicy | undefined {
  const terms = definition.w1?.credit;
  if (terms === undefined) return undefined;
  assertSecuredCreditV1Terms(terms);
  return securedCreditV1Policy(terms);
}
