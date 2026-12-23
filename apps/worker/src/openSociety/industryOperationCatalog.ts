import type { FeatureOperation } from './featureCommandTool';

export const INDUSTRY_FEATURE_OPERATION_KEYS = {
  'industry.make': 'transformation-laws-v1',
  'industry.stop': 'transformation-laws-v1',
  'industry.register': 'product-registry-v1',
} as const;
export type IndustryFeatureOperation = keyof typeof INDUSTRY_FEATURE_OPERATION_KEYS;

export const INDUSTRY_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'industry.make',
    feature: 'transformation-laws-v1',
    description:
      'Try out a recipe of your own (label, method, ingredients), or make a registered one again (recipeId, times): it takes the real goods out of stock and occupies your time; what is made enters the stock when it is done.',
    payload:
      '{"enterpriseId"?: text, "label"?: text, "method"?: text, "ingredients"?: [{"commodity": text, "quantity": number}], "fuel"?: text, "recipeId"?: text, "times"?: number}',
  },
  {
    name: 'industry.stop',
    feature: 'transformation-laws-v1',
    description:
      'Put down what you are making: the batches already done are yours, the materials of the others go back.',
    payload: '{}',
  },
  {
    name: 'industry.register',
    feature: 'product-registry-v1',
    description:
      'Register what you tried out with success, or change the name or openness of a recipe you registered. The name is only a label.',
    payload: '{"recipeId": text, "label"?: text, "isPublic"?: boolean}',
  },
];
