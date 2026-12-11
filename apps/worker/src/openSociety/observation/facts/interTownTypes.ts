/** The shared shapes of the W5 translators (W5 Wave 0, RFC W5 §6 S14). Types only. */
import type { ObservationInterTownFact } from '@aivilization/observability';

export type InterTownFactInput = Omit<
  ObservationInterTownFact,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type InterTownTranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly eventIndex: number;
};

export type InterTownTranslateResult = {
  readonly recognized: boolean;
  readonly facts: readonly InterTownFactInput[];
  readonly untranslated?: true;
};
