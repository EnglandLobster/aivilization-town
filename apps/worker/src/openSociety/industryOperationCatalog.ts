import type { FeatureOperation } from './featureCommandTool';

export const INDUSTRY_FEATURE_OPERATION_KEYS = {
  'industry.trial': 'transformation-laws-v1',
  'industry.register': 'product-registry-v1',
  'industry.rename': 'product-registry-v1',
  'industry.read': 'product-registry-v1',
} as const;
export type IndustryFeatureOperation = keyof typeof INDUSTRY_FEATURE_OPERATION_KEYS;

export const INDUSTRY_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'industry.trial',
    feature: 'transformation-laws-v1',
    description:
      'Start a real trial from a menu suggestion ("try one of these now"): it consumes the real input batches, occupies your work time and may fail deterministically.',
    payload:
      '{"suggestionId": text, "displayName": text, "description"?: text, "parameters"?: object}',
  },
  {
    name: 'industry.register',
    feature: 'product-registry-v1',
    description:
      'Register a successful trial as a versioned, content-addressed product definition; the name is only a label.',
    payload: '{"trialId": text, "displayName"?: text, "description"?: text}',
  },
  {
    name: 'industry.rename',
    feature: 'product-registry-v1',
    description:
      'Change the display label of a product definition you registered (the id is unchanged).',
    payload: '{"definitionId": text, "displayName": text, "description"?: text}',
  },
  {
    name: 'industry.read',
    feature: 'product-registry-v1',
    description: 'Read registered product definitions and your own trials.',
    payload: '{"definitionId"?: text, "trialId"?: text}',
  },
];
