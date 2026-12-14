import type { FeatureOperation } from './featureCommandTool';

/** Industry S3 operations (one registry key, `factory-lines-v1`). */
export const INDUSTRY_FACTORY_FEATURE_OPERATION_KEYS = {
  'industry.line': 'factory-lines-v1',
} as const;
export type IndustryFactoryFeatureOperation = keyof typeof INDUSTRY_FACTORY_FEATURE_OPERATION_KEYS;

export const INDUSTRY_FACTORY_FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'industry.line',
    feature: 'factory-lines-v1',
    description:
      'Manage a production line on an enterprise you control: add a line adopting a product definition you hold or are licensed to use (or a seed recipe), switch a line on/off, remove one, or list lines.',
    payload:
      '{"action"?: "add"|"set-active"|"remove"|"list", "enterpriseId": text, "definitionId"?: text, "recipeId"?: text, "lineId"?: text, "active"?: boolean, "sitePlaceId"?: text, "facilityKind"?: text, "parameters"?: object}',
  },
];
