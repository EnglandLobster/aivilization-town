/**
 * The W3 information-side state registry (W3.2 seam, RFC W3 §4 D2).
 *
 * The subscription visibility is a fold of the same committed world events the projection applies.
 * It lives in the worker, not in `projection.ts`: the world payload is ordinary data, `information`
 * owns the agreement and its read right, and this registry is the anti-corruption seam between
 * them.
 *
 * Wave 0 registers no family; a block registers its own applier and never edits `state.ts` again.
 * `state.ts` has the one call point (`applyW3StateEvent`) and only folds when a town carries a W3
 * state, so a legacy town's snapshot bytes are unchanged.
 */
import type { WorldEvent } from '@aivilization/world';
import type { OpenSocietyManifest } from './types';
import { W3_STATE_FEATURE_KEYS } from './w3FeatureSelection';
import { applyCityLedgerStateEvent, applySubscriptionsStateEvent } from './city/cityState';

/**
 * The information-side families the worker folds (block Ⅲ registers subscriptions and the city
 * ledger the live statistics cadence publishes from).
 */
export const W3_STATE_FAMILIES = ['subscriptions', 'cityLedger'] as const;
export type W3StateFamily = (typeof W3_STATE_FAMILIES)[number];

/** One family's own fold; the shape is owned by the family module, not by this registry. */
export type W3FamilyState = Readonly<Record<string, unknown>>;

/** The W3 application state; absent on every town that enabled no W3 information feature. */
export type OpenSocietyW3State = {
  readonly families: Readonly<Partial<Record<W3StateFamily, W3FamilyState>>>;
};

export type W3StateEventApplier = (
  state: W3FamilyState,
  event: WorldEvent,
) => W3FamilyState | undefined;

const registered: { readonly family: W3StateFamily; readonly applier: W3StateEventApplier }[] = [];

/** Register one family's fold. A family registers once; a second registration is ignored. */
export function registerW3StateApplier(family: W3StateFamily, applier: W3StateEventApplier): void {
  if (!registered.some((entry) => entry.family === family)) registered.push({ family, applier });
}

/** Apply every registered family in registration order; an absent family starts from `{}`. */
export function applyW3StateEvent(
  state: OpenSocietyW3State,
  event: WorldEvent,
): OpenSocietyW3State {
  let next = state;
  for (const { family, applier } of registered) {
    const current = next.families[family] ?? {};
    const applied = applier(current, event);
    if (applied !== undefined && applied !== current)
      next = { ...next, families: { ...next.families, [family]: applied } };
  }
  return next;
}

/** The registered families, in order. */
export function registeredW3StateFamilies(): readonly W3StateFamily[] {
  return registered.map((entry) => entry.family);
}

/** The founding state of a town that enabled a W3 information feature, else undefined. */
export function initialW3State(manifest: OpenSocietyManifest): OpenSocietyW3State | undefined {
  const enabled = manifest.enabledW3Features ?? [];
  if (!enabled.some((key) => (W3_STATE_FEATURE_KEYS as readonly string[]).includes(key)))
    return undefined;
  return { families: {} };
}

// Block Ⅲ's two families register once, when `state.ts` imports this registry (no other call point).
registerW3StateApplier('subscriptions', applySubscriptionsStateEvent);
registerW3StateApplier('cityLedger', applyCityLedgerStateEvent);
