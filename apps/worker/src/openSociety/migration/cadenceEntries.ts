/**
 * W5 block Ⅱ's cadence entries (RFC W5 §6 节拍). Block Ⅱ owns this file: it implements the daily
 * gazette (built from published statistics at 00:00 and sent to every neighbour) and flips
 * `implemented`. Wave 0 registers the slot and produces nothing.
 */
import type { WorldEvent } from '@aivilization/world';
import type { DomainCadenceEntry, DomainCadenceInput } from '../cadences/registry';

export const MIGRATION_CADENCE_ENTRIES: readonly DomainCadenceEntry[] = [
  {
    id: 'town-gazette-publish',
    domain: 'migration',
    feature: 'town-gazette-v1',
    period: 'day',
    atMinute: 0,
    description: "Publish today's gazette from public statistics and send it to every neighbour.",
    implemented: false,
  },
];

export function advanceMigrationCadences(input: DomainCadenceInput): readonly WorldEvent[] {
  void input;
  return [];
}
