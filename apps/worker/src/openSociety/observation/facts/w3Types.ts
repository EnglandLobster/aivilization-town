/** What the W3 translators take and give. */
import type { ObservationW3Fact } from '@aivilization/observability';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type W3FactInput = DistributiveOmit<
  ObservationW3Fact,
  'factId' | 'simulationTime' | 'origin'
> & {
  readonly origin?: { readonly eventIndex?: number; readonly eventType?: string };
};

export type W3TranslateInput = {
  readonly type: string;
  readonly payload: Record<string, unknown>;
  readonly at: number;
  readonly eventIndex: number;
};

export type W3TranslateResult = {
  readonly recognized: boolean;
  readonly facts: readonly W3FactInput[];
  readonly untranslated?: true;
};
