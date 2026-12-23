import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { isName, isPositive, names, outcomeOf, read, refuse, w3Command, w3Of } from './context';

function terms(context: FeatureOperationContext) {
  return w3Of(context)?.insolvency;
}
