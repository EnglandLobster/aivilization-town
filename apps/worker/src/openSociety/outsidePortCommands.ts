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
  decidePortTrade,
  portDayOf,
  portFreightPerUnit,
  portDepthRemaining,
  portGoodOf,
  portReferencePriceAt,
  portUnitPrice,
  type OutsidePortV3Terms,
  type PortDepthUsage,
  type PortTradeQuote,
} from '@aivilization/economy';
import { OUTSIDE_PORT_V3_COMMANDS_PROVENANCE } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

export function outsidePortV3CommandsEnabled(manifest: OpenSocietyManifest): boolean {
  return manifest.provenance.outsidePortV3 === OUTSIDE_PORT_V3_COMMANDS_PROVENANCE;
}

/** The town's port terms when this manifest opted into the port command handler. */
export function outsidePortV3TermsOf(
  manifest: OpenSocietyManifest,
): OutsidePortV3Terms | undefined {
  if (!outsidePortV3CommandsEnabled(manifest)) return undefined;
  return manifest.townDefinition?.w1?.port;
}

/** Reference-path seed: the definition id, as the content calibration uses. */
export function outsidePortV3SeedOf(manifest: OpenSocietyManifest): string {
  return manifest.townDefinition?.id ?? manifest.seed;
}

/** The depth used on the current simulated day; an older day's usage has rolled away. */
export function currentPortDepthUsage(state: OpenSocietyState): PortDepthUsage {
  const day = portDayOf(state.world.clock.now);
  const portDay = state.w1?.portDay;
  return portDay !== undefined && portDay.day === day ? portDay.usage : {};
}

export function outsidePortV3ReferencePriceAt(input: {
  readonly terms: OutsidePortV3Terms;
  readonly seed: string;
  readonly commodity: string;
  readonly at: number;
}): number | undefined {
  const good = portGoodOf(input.terms, input.commodity);
  return good === undefined
    ? undefined
    : portReferencePriceAt(good, input.seed, portDayOf(input.at));
}

export type OutsidePortV3DisplayQuote = {
  readonly unitPrice: number;
  readonly referencePrice: number;
  readonly freight: number;
  readonly remaining: number;
  readonly day: number;
};

/** Display quote for a menu line: landed unit price and the depth still available today. */
export function outsidePortV3DisplayQuote(input: {
  readonly terms: OutsidePortV3Terms;
  readonly seed: string;
  readonly state: OpenSocietyState;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
}): OutsidePortV3DisplayQuote | undefined {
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

export type OutsidePortV3QuoteResult =
  | { readonly ok: true; readonly quote: PortTradeQuote }
  | { readonly ok: false; readonly reason: string; readonly remaining: number };

/** Decide one real port trade (used by the menu/probe paths that need an exact quote). */
export function quoteOutsidePortV3(input: {
  readonly terms: OutsidePortV3Terms;
  readonly seed: string;
  readonly state: OpenSocietyState;
  readonly commodity: string;
  readonly direction: 'import' | 'export';
  readonly quantity: number;
  readonly now?: number;
}): OutsidePortV3QuoteResult {
  const at = input.now ?? input.state.world.clock.now;
  const good = portGoodOf(input.terms, input.commodity);
  if (good === undefined)
    return { ok: false, reason: `the port does not trade ${input.commodity}`, remaining: 0 };
  const decision = decidePortTrade({
    terms: input.terms,
    commodity: input.commodity,
    direction: input.direction,
    quantity: input.quantity,
    referencePrice: portReferencePriceAt(good, input.seed, portDayOf(at)),
    usage: currentPortDepthUsage(input.state),
    at,
  });
  return decision.accepted
    ? { ok: true, quote: decision.quote }
    : { ok: false, reason: decision.detail, remaining: decision.remaining };
}

/** Units a purse and today's depth allow together. */
export function outsidePortV3MaxBuyQty(
  unitPriceCents: number,
  balanceCents: number,
  remainingDepth: number,
): number {
  if (!(unitPriceCents > 0) || !(balanceCents > 0) || !(remainingDepth >= 1)) return 0;
  return Math.min(Math.floor(remainingDepth), Math.floor(balanceCents / unitPriceCents));
}
