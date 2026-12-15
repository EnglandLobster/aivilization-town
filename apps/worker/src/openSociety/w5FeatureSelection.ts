/**
 * W5 feature selection and the founding call point (W5 Wave 0, RFC W5 §3, §6 S8).
 *
 * A town enables a W5 key only at founding: the four civilization keys from its definition's `civ`
 * clauses, the three policy keys from the founding policy it was given (`init
 * --bank-distribution-guard`, `--engine scale-engine-v3`, `--body-input-v2`). The keys are written
 * to `enabledW5Features` only when at least one is on, and an existing town is never upgraded. A
 * town without any (v0, county v1–v3, metro-v4) keeps its manifest bytes and tool table.
 *
 * `foundCivWorldSlices` is the one founding call point; it dispatches to the two block files
 * (`federation/founding.ts`, `migration/founding.ts`) and returns the same world when no
 * civilization key is on. This file does not change during W5.
 */
import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { TownDefinition, WorldProjection } from '@aivilization/world';
import { ALL_W5_FEATURE_KEYS, type W5FeatureKey } from './featureRegistry';
import { foundFederationWorldSlice } from './federation/founding';
import { foundMigrationWorldSlice } from './migration/founding';

/** The keys a definition and a founding policy enable, in registry order. */
export function enabledW5FeaturesOf(input: {
  readonly definition?: Pick<TownDefinition, 'civ'>;
  readonly policy?: Pick<OpenAgentPolicy, 'bankDistribution' | 'scaleEngine' | 'body'>;
}): readonly W5FeatureKey[] {
  const on = new Set<W5FeatureKey>();
  const civ = input.definition?.civ;
  if (civ?.trade?.federation !== undefined) on.add('civilization-federation-v1');
  if (civ?.trade?.trade !== undefined)
    on.add(
      civ.trade.trade.version === 'inter-town-trade-v2'
        ? 'inter-town-trade-v2'
        : 'inter-town-trade-v1',
    );
  if (civ?.migration?.migration !== undefined) on.add('inter-town-migration-v1');
  if (civ?.migration?.gazette !== undefined) on.add('town-gazette-v1');
  const policy = input.policy;
  if (policy?.bankDistribution !== undefined) on.add('bank-capital-distribution-v1');
  if (policy?.scaleEngine !== undefined) on.add('scale-engine-v3');
  if (policy?.body?.inputTolerance !== undefined) on.add('body-input-v2');
  return ALL_W5_FEATURE_KEYS.filter((key) => on.has(key));
}

/** The one founding call point; the same world object when no civilization key is on. */
export function foundCivWorldSlices(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W5FeatureKey[],
): WorldProjection {
  if (!enabled.includes('civilization-federation-v1')) return world;
  return foundMigrationWorldSlice(
    foundFederationWorldSlice(world, definition, enabled),
    definition,
    enabled,
  );
}
