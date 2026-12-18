/**
 * Generation-2 feature selection (owner decision 2026-12-12). A town enables a g2 key only at
 * founding, from its definition's `gen2` clauses; the keys are written to `enabledG2Features` only
 * when at least one is on, and an existing town is never upgraded. A generation-1 definition (no
 * `gen2`) keeps its manifest bytes and tool table.
 */
import type { TownDefinition } from '@aivilization/world';
import { G2_FEATURE_KEYS, type G2FeatureKey } from './featureRegistry';
import type { OpenSocietyManifest } from './types';

/** The keys a definition's `gen2` clauses enable, in registry order. */
export function enabledG2FeaturesOf(definition: Pick<TownDefinition, 'gen2'>): G2FeatureKey[] {
  const gen2 = definition.gen2;
  if (gen2 === undefined) return [];
  const on = new Set<G2FeatureKey>();
  if (gen2.agreements !== undefined) on.add('agreements-v1');
  if (gen2.recurringPayments !== undefined) on.add('recurring-payments-v1');
  if (gen2.marketCalendar !== undefined) on.add('market-calendar-v1');
  if (gen2.townRules !== undefined) on.add('town-rules-v1');
  if (gen2.affordances !== undefined) on.add('affordance-menu-v1');
  if (gen2.habits !== undefined) {
    on.add('habit-v2');
    if (gen2.habits.version === 'habit-v3') on.add('habit-v3');
  }
  if (gen2.units !== undefined) on.add('human-units-v1');
  if (gen2.overhearing !== undefined) on.add('overhearing-v1');
  if (gen2.stakesFeed !== undefined) on.add('stakes-feed-v1');
  if (gen2.circumstances !== undefined) on.add('opening-circumstances-v1');
  if (gen2.stakes !== undefined) on.add('stakes-v1');
  if (gen2.mood !== undefined) on.add('resident-mood-v3');
  if (gen2.scheduling !== undefined) on.add('wake-window-v1');
  if (gen2.childhood !== undefined) on.add('childhood-v1');
  if (gen2.aging !== undefined) on.add('life-course-aging-v2');
  if (gen2.memory !== undefined) on.add('resident-memory-v2');
  if (gen2.activities !== undefined) on.add('gathering-v1');
  if (gen2.perception !== undefined) on.add('resident-perception-v1');
  if (gen2.lifeScheduler !== undefined) on.add('life-scheduler-v1');
  if (gen2.onlineTrade !== undefined) on.add('online-trade-v1');
  if (gen2.temperament !== undefined) on.add('resident-temperament-v1');
  if (gen2.intentions !== undefined) on.add('resident-intentions-v1');
  if (gen2.renqing !== undefined) on.add('renqing-customs-v1');
  if (gen2.associativeRecall !== undefined) on.add('resident-associative-recall');
  if (gen2.experienceGraph !== undefined) on.add('resident-experience-graph');
  if (gen2.spontaneousRecall !== undefined) on.add('resident-spontaneous-recall');
  return G2_FEATURE_KEYS.filter((key) => on.has(key));
}

/** Whether a town founded with this generation-2 key. */
export function g2Enabled(
  manifest: Pick<OpenSocietyManifest, 'enabledG2Features'>,
  key: G2FeatureKey,
): boolean {
  return manifest.enabledG2Features?.includes(key) === true;
}
