/**
 * The W2b information-side state registry (W2b.2 seam, RFC W2b §4 D2).
 *
 * The information-side families (attestations, member scope, contacts, introductions and place
 * notices) are folds of the same committed world events the projection applies. They live in the
 * worker, not in `projection.ts`: the world payload is ordinary data, `information` owns the
 * aggregate and its invariants, and this registry is the anti-corruption seam between them.
 *
 * Wave 0 registers no family; a later track registers its own applier and never edits `state.ts`
 * again. `state.ts` has the one call point (`applyW2bStateEvent`) and only folds when a town
 * carries a W2b state, so a legacy town's snapshot bytes are unchanged.
 */
import type { WorldEvent } from '@aivilization/world';
import { applyAttestationFamilyEvent } from './attestations/state';
import { applyScopedVisibilityFamilyEvent } from './scopedVisibility/state';
import { applyContactsStateEvent } from './contacts/contactsState';
import { applyIntroductionsStateEvent } from './contacts/introductionsState';
import { applyPlaceNoticesStateEvent } from './placeNotices/placeNoticesState';
import { applyEncounterRecallStateEvent } from './nearby/encounterRecall';
import { applyInsuranceFamilyEvent } from './insurance/state';

/** The information-side families the worker folds. */
export const W2B_STATE_FAMILIES = [
  'attestations',
  'scopedVisibility',
  'contacts',
  'introductions',
  'placeNotices',
  'encounters',
  'insurance',
] as const;
export type W2bStateFamily = (typeof W2B_STATE_FAMILIES)[number];

/** The W2b block-3 information families, registered by this module (D2 blocks register their own). */
export function registerW2bBlock3StateAppliers(): void {
  registerW2bStateApplier('contacts', applyContactsStateEvent);
  registerW2bStateApplier('introductions', applyIntroductionsStateEvent);
  registerW2bStateApplier('placeNotices', applyPlaceNoticesStateEvent);
  registerW2bStateApplier('encounters', applyEncounterRecallStateEvent);
}

/** One family's own fold; the shape is owned by the family module, not by this registry. */
export type W2bFamilyState = Readonly<Record<string, unknown>>;

/** The W2b application state; absent on every town that enabled no W2b information feature. */
export type OpenSocietyW2bState = {
  readonly families: Readonly<Partial<Record<W2bStateFamily, W2bFamilyState>>>;
};

export type W2bStateEventApplier = (
  state: W2bFamilyState,
  event: WorldEvent,
) => W2bFamilyState | undefined;

const registered: { readonly family: W2bStateFamily; readonly applier: W2bStateEventApplier }[] =
  [];

/** Register one family's fold. A family registers once; a second registration is ignored. */
export function registerW2bStateApplier(
  family: W2bStateFamily,
  applier: W2bStateEventApplier,
): void {
  if (!registered.some((entry) => entry.family === family)) registered.push({ family, applier });
}

/** Apply every registered family in registration order; an absent family starts from `{}`. */
export function applyW2bStateEvent(
  state: OpenSocietyW2bState,
  event: WorldEvent,
): OpenSocietyW2bState {
  let next = state;
  for (const { family, applier } of registered) {
    const current = next.families[family] ?? {};
    const applied = applier(current, event);
    if (applied !== undefined && applied !== current)
      next = { ...next, families: { ...next.families, [family]: applied } };
  }
  return next;
}

// A1's two information-side rows. They fold only when the town carries a W2b state, so a legacy
// town's snapshot bytes are untouched.
registerW2bStateApplier('attestations', applyAttestationFamilyEvent);
registerW2bStateApplier('scopedVisibility', applyScopedVisibilityFamilyEvent);

/** The registered families, in order. */
export function registeredW2bStateFamilies(): readonly W2bStateFamily[] {
  return registered.map((entry) => entry.family);
}

// The block-3 families register once when state.ts imports this registry; no other call point.
registerW2bBlock3StateAppliers();
// The insurance book: committed policies, claims and loss facts for `insurance.claim`.
registerW2bStateApplier('insurance', applyInsuranceFamilyEvent);
