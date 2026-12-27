/**
 * perishable-loss-v1 (`gen2.perishables`): goods that spoil lose a share of what is held every day,
 * by kind of good (owner decision 2026-12-13, by ROI: a daily loss rate, not lots). At each town
 * midnight the town takes that share out of every holder's stock: a resident's goods (what they have
 * had since the day began), a firm's stock and a counter shelf (whole portions). The time advance stops at midnight, so a replay
 * spoils the same quantities at the same instants. A thing made in town keeps no better than the
 * least lasting of what went into it.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  entrustedLots,
  industryStateOf,
  keptSinceDawn,
  type PerishableLossTerms,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

const DAY_MS = 86_400_000;
const EPSILON = 1e-9;

const termsOf = (state: OpenSocietyState, terms: PerishableLossTerms | undefined) =>
  terms !== undefined && state.world.residentCommerce !== undefined ? terms : undefined;

/** The next town midnight after now; undefined without the clause. */
export function nextSpoilageBoundary(
  state: OpenSocietyState,
  terms: PerishableLossTerms | undefined,
): number | undefined {
  if (termsOf(state, terms) === undefined) return undefined;
  return (Math.floor(state.world.clock.now / DAY_MS) + 1) * DAY_MS;
}

/** One day's loss on every holder at this midnight, as a `GoodsSpoiled` fact; empty otherwise. */
export function spoilageEffects(input: {
  readonly state: OpenSocietyState;
  readonly terms: PerishableLossTerms | undefined;
  readonly simulationId: string;
  readonly requestId: string;
}): OpenSocietyEffects {
  const terms = termsOf(input.state, input.terms);
  if (terms === undefined) return {};
  const world = input.state.world;
  const midnight = Math.floor(world.clock.now / DAY_MS) * DAY_MS;
  // Once a day: the midnight just reached, not yet taken.
  if (midnight === 0 || (world.residentCommerce?.spoiledAt ?? -1) >= midnight) return {};
  const { goods } = industryStateOf(world);
  const rateOf = (good: string): number | undefined => {
    const rates = (goods[good]?.madeOf ?? []).map(rateOf).filter((rate) => rate !== undefined);
    return terms.dailyLoss[good] ?? (rates.length === 0 ? undefined : Math.max(...rates));
  };
  const items: {
    holder: 'agent' | 'enterprise' | 'shelf' | 'entrusted';
    id: string;
    ownerId?: string;
    commodity: string;
    quantity: number;
  }[] = [];
  const lose = (
    holder: 'agent' | 'enterprise',
    id: string,
    stock: Readonly<Record<string, number>>,
  ) => {
    for (const [good, held] of Object.entries(stock).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const rate = rateOf(good);
      if (rate === undefined || !(held > EPSILON)) continue;
      const quantity = Math.min(held, Math.round(held * rate * 1e6) / 1e6);
      if (quantity > EPSILON) items.push({ holder, id, commodity: good, quantity });
    }
  };
  for (const id of Object.keys(world.agents).sort()) lose('agent', id, keptSinceDawn(world, id));
  for (const id of Object.keys(world.enterprises).sort())
    lose('enterprise', id, world.enterprises[id]!.inventory);
  // Of what lies with somebody else, the loss is its owner's.
  for (const { holderId, ownerId, commodity, goods: lot } of entrustedLots(world)) {
    const rate = rateOf(commodity);
    const quantity = Math.min(lot.held, Math.round(lot.held * (rate ?? 0) * 1e6) / 1e6);
    if (quantity > EPSILON)
      items.push({ holder: 'entrusted', id: holderId, ownerId, commodity, quantity });
  }
  for (const offer of Object.values(world.residentCommerce?.offers ?? {}).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const rate = rateOf(offer.commodity);
    const shelf = offer.shelf ?? 0;
    if (rate === undefined || offer.counter !== true || shelf < 1) continue;
    // Whole portions on a shelf: the share rounded to the nearest portion.
    const quantity = Math.min(shelf, Math.round(shelf * rate));
    if (quantity >= 1)
      items.push({ holder: 'shelf', id: offer.id, commodity: offer.commodity, quantity });
  }
  return {
    worldEvents: [
      createEventEnvelope({
        id: `${input.requestId}:spoiled`,
        simulationId: input.simulationId,
        type: 'GoodsSpoiled',
        sequence: input.state.worldSequence + 1,
        occurredAt: world.clock.now,
        payload: { at: midnight, items },
      }),
    ],
  };
}
