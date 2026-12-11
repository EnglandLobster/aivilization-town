/** The shared shapes of the W4 translators (W4 Wave 0, RFC W4 §6 S12). Types only. */
import type { ObservationW4Fact } from '@aivilization/observability';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type W4FactInput = DistributiveOmit<
  ObservationW4Fact,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type W4TranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly eventIndex: number;
};

export type W4TranslateResult = {
  readonly recognized: boolean;
  readonly facts: readonly W4FactInput[];
  readonly untranslated?: true;
};
