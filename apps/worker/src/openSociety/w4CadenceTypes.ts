/**
 * The shared shape of a W4 cadence entry (W4 Wave 0, RFC W4 §6 S9). Types only, so both block
 * entry files and the registry can import it without a cycle.
 */
import type { WorldEvent } from '@aivilization/world';
import type { W4FeatureKey } from './featureRegistry';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

export type W4CadencePeriod = 'day' | 'month';

export type W4CadenceEntry = {
  readonly id: string;
  readonly block: 'banking' | 'metro';
  /** The registry key that owns the decision; the entry runs only when it and live cadences are on. */
  readonly feature: W4FeatureKey;
  readonly period: W4CadencePeriod;
  readonly boundary: 'midnight' | 'month-start';
  readonly description: string;
  /** Wave 0 registers the slot; the owning block flips this when its implementation lands. */
  readonly implemented: boolean;
};

export type W4CadenceAdvanceInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
};

/** One block's advance: its facts for `(from, now]`, in its own entry order. */
export type W4BlockCadenceAdvance = (input: W4CadenceAdvanceInput) => readonly WorldEvent[];
