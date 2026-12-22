/**
 * `outside-port-v3` command-path helpers for generation-2 towns founded with the port terms and
 * the commands provenance marker. Old towns (whose saved manifest lacks the marker) return
 * undefined here and keep the AMM external market byte-for-byte.
 *
 * Only money and quantity are settled: no in-transit or arrival delay is added. The per-good
 * reference path is seeded from the definition id; the day's depth usage is the committed
 * `state.w1.portDay` fold (reset when the simulated day changes).
 */
import {
  portDayOf,
  portFreightPerUnit,
  portDepthRemaining,
  portGoodOf,
  portReferencePriceAt,
  portUnitPrice,
  type OutsidePortTerms,
  type PortDepthUsage,
} from '@aivilization/economy';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

/** The town's port terms from its definition. */
export function outsidePortTermsOf(manifest: OpenSocietyManifest): OutsidePortTerms | undefined {
  return manifest.townDefinition?.w1?.port;
}

/** Reference-path seed: the definition id, as the content calibration uses. */
export function outsidePortSeedOf(manifest: OpenSocietyManifest): string {
  return manifest.townDefinition?.id ?? manifest.seed;
}

/** The depth used on the current simulated day; an older day's usage has rolled away. */
export function currentPortDepthUsage(state: OpenSocietyState): PortDepthUsage {
  const day = portDayOf(state.world.clock.now);
  const portDay = state.w1?.portDay;
  return portDay !== undefined && portDay.day === day ? portDay.usage : {};
}

export type OutsidePortDisplayQuote = {
  readonly unitPrice: number;
  readonly referencePrice: number;
  readonly freight: number;
  readonly remaining: number;
  readonly day: number;
};

/** Display quote for a menu line: landed unit price and the depth still available today. */
export function outsidePortDisplayQuote(input: {
  readonly terms: OutsidePortTerms;
  readonly seed: string;
  readonly state: OpenSocietyState;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
}): OutsidePortDisplayQuote | undefined {
  const good = portGoodOf(input.terms, input.commodity);
  if (good === undefined) return undefined;
  const now = input.state.world.clock.now;
  const day = portDayOf(now);
  const referencePrice = portReferencePriceAt(good, input.seed, day);
  return {
    unitPrice: portUnitPrice(input.terms, good, input.direction, referencePrice),
    referencePrice,
    freight: portFreightPerUnit(input.terms, good),
    remaining: portDepthRemaining(good, input.direction, currentPortDepthUsage(input.state)),
    day,
  };
}
