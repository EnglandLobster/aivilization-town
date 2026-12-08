import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import type { TownDefinition } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import { w1Feature } from '../w1FeatureRegistry';
import {
  PRODUCTION_PROCESS_V2_MAX_OPEN_SESSIONS,
  PRODUCTION_PROCESS_V2_SPOILAGE_CHECKPOINT_MS,
  productionProcessV2Enabled,
  productionProcessV2PolicyOf,
} from './policy';

const withCatalogue = {
  w1: {
    production: {
      version: 'production-process-v2',
      recipes: [
        {
          version: 'production-process-v2',
          id: 'r1',
          inputs: { a: 1 },
          outputs: { b: 1 },
          byproducts: {},
          skillRequirements: [{ tier: 'general', workMs: 1 }],
          siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1 },
          tools: [],
          industryTag: 'tag',
        },
      ],
    },
  },
} as unknown as Pick<TownDefinition, 'w1'>;

describe('production-process-v2 feature gate', () => {
  test('the registry row names this mechanism and stays off by default', () => {
    const row = w1Feature('production-process-v2');
    expect(row.policyVersion).toBe('production-process-v2');
    expect(row.manifestParameter).toBe('w1.production');
    expect(row.enabledByDefault).toBe(false);
    expect(row.projectionReducers).toContain('processSessions');
  });

  test('a pre-W1 definition carries no terms and the feature is off', () => {
    expect(productionProcessV2Enabled(TOWN_DEFINITION_V0)).toBe(false);
    expect(productionProcessV2PolicyOf(TOWN_DEFINITION_V0)).toBeUndefined();
  });

  test('explicit w1.production terms produce one policy with code-side bounds', () => {
    expect(productionProcessV2Enabled(withCatalogue)).toBe(true);
    expect(productionProcessV2PolicyOf(withCatalogue)).toEqual({
      version: 'production-process-v2',
      recipes: withCatalogue.w1!.production,
      maxOpenSessions: PRODUCTION_PROCESS_V2_MAX_OPEN_SESSIONS,
      spoilageCheckpointMs: PRODUCTION_PROCESS_V2_SPOILAGE_CHECKPOINT_MS,
    });
  });
});
