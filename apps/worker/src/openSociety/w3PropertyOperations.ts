/**
 * W3 block Ⅱ's `feature.invoke` operations: composite artifacts, patents, formats and franchise,
 * permits and the construction ledger, land grants, property and mortgages (RFC W3 §4 D9–D10).
 *
 * Each operation names the W3 key that enables it; a town whose manifest did not enable the key is
 * refused by name before any argument is read. No operation is a direct function tool: they are
 * reached only through `feature.invoke` / `town feature`. Every refusal names its reason and commits
 * nothing; every commit is the facts of one ordinary commit.
 */
import {
  W3_PROPERTY_FEATURE_OPERATION_KEYS,
  W3_PROPERTY_OPERATION_HELP,
} from './w3OperationCatalog';
import type { FeatureOperationContext, FeatureOperationOutcome } from './featureOperations';
import { refuse, w3KeyEnabled } from './property/context';
import {
  compositeProduce,
  compositeRead,
  compositeRegister,
  formatRegister,
  franchiseAgree,
  franchiseRoyalty,
  franchiseSign,
  patentFile,
  patentLicense,
  patentRead,
  patentRule,
  patentSue,
} from './property/invention';
import {
  constructionComplete,
  constructionStart,
  landGrant,
  landRead,
  permitApply,
  permitDecide,
  propertyLien,
  propertyRead,
  propertyRelease,
  propertySell,
} from './property/land';
import { mortgageBuy, mortgageEnforce, mortgageIssue, mortgageRead } from './property/mortgage';

export { W3_PROPERTY_FEATURE_OPERATION_KEYS, W3_PROPERTY_OPERATION_HELP };

export type W3PropertyFeatureOperation = keyof typeof W3_PROPERTY_FEATURE_OPERATION_KEYS;

export const W3_PROPERTY_OPERATION_NAMES: readonly string[] = Object.keys(
  W3_PROPERTY_FEATURE_OPERATION_KEYS,
);

export function isW3PropertyFeatureOperation(name: string): name is W3PropertyFeatureOperation {
  return Object.hasOwn(W3_PROPERTY_FEATURE_OPERATION_KEYS, name);
}

const OPERATIONS: Readonly<
  Record<W3PropertyFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'composite.register': compositeRegister,
  'composite.produce': compositeProduce,
  'composite.read': compositeRead,
  'patent.file': patentFile,
  'patent.license': patentLicense,
  'patent.sue': patentSue,
  'patent.rule': patentRule,
  'patent.read': patentRead,
  'format.register': formatRegister,
  'franchise.agree': franchiseAgree,
  'franchise.sign': franchiseSign,
  'franchise.royalty': franchiseRoyalty,
  'permit.apply': permitApply,
  'permit.decide': permitDecide,
  'build.start': constructionStart,
  'build.complete': constructionComplete,
  'land.grant': landGrant,
  'land.read': landRead,
  'property.sell': propertySell,
  'property.lien': propertyLien,
  'property.release': propertyRelease,
  'property.read': propertyRead,
  'mortgage.issue': mortgageIssue,
  'mortgage.enforce': mortgageEnforce,
  'mortgage.buy': mortgageBuy,
  'mortgage.read': mortgageRead,
};

/**
 * Runs one block-Ⅱ operation, or `undefined` when the name is not this block's. A town without the
 * key is refused by name; a thrown domain validation becomes a named refusal, never a commit.
 */
export function runW3PropertyFeatureOperation(
  operation: string,
  context: FeatureOperationContext,
): FeatureOperationOutcome | undefined {
  if (!isW3PropertyFeatureOperation(operation)) return undefined;
  if (!w3KeyEnabled(context, W3_PROPERTY_FEATURE_OPERATION_KEYS[operation]))
    return refuse('feature-not-enabled');
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : `${operation}:failed`);
  }
}
