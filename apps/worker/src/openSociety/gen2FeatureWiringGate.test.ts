/**
 * CI gate: every feature switch enabled in any `county-g2` band manifest (40, 150, 300) must be
 * traced to real production runtime cadences, generation-2 menus/tools, or runtime hooks — never
 * only `scenario.ts` fixtures or the `feature.invoke` command tree — or be honestly registered in
 * `KNOWN_GEN2_WIRING_GAPS`. Repaired or disabled switches must be removed from the gap table.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countyTownG2DefinitionFor } from '@aivilization/content/countyTown2024G2';
import { describe, expect, test } from 'vitest';
import {
  auditGen2FeatureWiring,
  COARSENED_BY_ROI_GEN2,
  KNOWN_GEN2_WIRING_GAPS,
  PLANNED_OFF_GEN2_FEATURES,
  WIRED_GEN2_FEATURES,
} from './gen2FeatureWiringGate';
import {
  FEATURE_REGISTRY,
  INDUSTRY_FEATURE_KEYS,
  INDUSTRY_FEATURE_REGISTRY,
} from './featureRegistry';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('county-g2 enabled-feature wiring gate', () => {
  test('every enabled county-g2 feature switch is verified wired or explicitly registered as a gap', () => {
    const report = auditGen2FeatureWiring(REPO_ROOT);

    expect(
      report.overlap,
      `features listed in both WIRED_GEN2_FEATURES and KNOWN_GEN2_WIRING_GAPS: ${report.overlap.join(', ')}`,
    ).toEqual([]);

    expect(
      report.unregistered.map((e) => `${e.feature} (${e.wave}, bands=${e.bands.join('/')})`),
      'Newly enabled county-g2 switches must be wired (WIRED_GEN2_FEATURES) or honestly registered (KNOWN_GEN2_WIRING_GAPS)',
    ).toEqual([]);

    expect(
      report.staleWired,
      'Remove switches from WIRED_GEN2_FEATURES that are no longer enabled in county-g2',
    ).toEqual([]);

    expect(
      report.invalidEvidence,
      'Every WIRED_GEN2_FEATURES entry must match real production wiring (never fixtures or feature.invoke)',
    ).toEqual([]);

    expect(
      report.staleGaps,
      'Remove switches from KNOWN_GEN2_WIRING_GAPS that have been turned off in county-g2',
    ).toEqual([]);

    expect(
      report.repairedGaps,
      'These gaps now have production wiring — remove them from KNOWN_GEN2_WIRING_GAPS and add verified entries to WIRED_GEN2_FEATURES',
    ).toEqual([]);

    expect(
      report.deferredButEnabled,
      'Deferred by ROI (DEFERRED_BY_ROI_GEN2_FEATURES) must stay off in county-g2',
    ).toEqual([]);

    expect(
      report.plannedOffButEnabled,
      'Industry S0 contracts (PLANNED_OFF_GEN2_FEATURES) must stay off in county-g2 until their wiring step removes the row',
    ).toEqual([]);

    // Sanity check: table covers every enabled switch exactly once.
    expect(WIRED_GEN2_FEATURES.length + KNOWN_GEN2_WIRING_GAPS.length).toBe(report.enabled.length);
  });

  test('condition-sources-v2 is no longer enabled as a dead switch in county-g2', () => {
    const report = auditGen2FeatureWiring(REPO_ROOT);
    expect(report.enabled.some((e) => e.feature === 'condition-sources-v2')).toBe(false);
  });

  test('Industry switches are registered and only wired steps are enabled in county-g2', () => {
    const report = auditGen2FeatureWiring(REPO_ROOT);
    const enabled = new Set(report.enabled.map((entry) => entry.feature));
    expect(INDUSTRY_FEATURE_REGISTRY.map((row) => row.key)).toEqual([...INDUSTRY_FEATURE_KEYS]);
    expect(
      INDUSTRY_FEATURE_REGISTRY.every(
        (row) => row.enabledByDefault === false && row.wave === 'industry',
      ),
    ).toBe(true);
    for (const row of INDUSTRY_FEATURE_REGISTRY)
      expect(FEATURE_REGISTRY.some((entry) => entry.key === row.key)).toBe(true);
    for (const key of [
      'use-space-v1',
      'transformation-laws-v1',
      'product-registry-v1',
      'service-orders-v1',
      'demand-calls-v1',
      'factory-lines-v1',
    ] as const)
      expect(enabled.has(key), `${key} must be wired on`).toBe(true);
    for (const key of PLANNED_OFF_GEN2_FEATURES.map((row) => row.feature))
      expect(enabled.has(key), `${key} must stay off until its wiring step`).toBe(false);
    for (const row of PLANNED_OFF_GEN2_FEATURES) expect(row.wave).toBe('industry');
    for (const key of ['research-trials-v1', 'invention-registry-v1', 'composite-invention-v1'])
      expect(enabled.has(key), `${key} was replaced in generation 2`).toBe(false);
  });

  test('coarsened-by-ROI switches are on in every county-g2 band', () => {
    for (const band of [40, 150, 300] as const)
      for (const row of COARSENED_BY_ROI_GEN2)
        expect(
          row.isCoarse(countyTownG2DefinitionFor(band)),
          `${row.feature} in band ${band}`,
        ).toBe(true);
  });
});
