/**
 * The worker fold for the `scoped-visibility-v1` information family (RFC W2b §4 D2, Track A1).
 *
 * Committed information facts default to public visibility; an item's member scope is a property
 * of the item, read at the moment of reading through the member-scope port. The fold records the
 * scope an event states and never grants a read: `canReadScopedItem` does that from live
 * membership.
 */
import type { ScopedVisibility, VisibilityScope } from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';
import type { W2bFamilyState } from '../w2bStateAppliers';

export type ScopedVisibilityFamilyState = {
  readonly scopes: Readonly<Record<string, ScopedVisibility>>;
};

export function readScopedVisibilityFamily(state: W2bFamilyState): ScopedVisibilityFamilyState {
  const scopes = state['scopes'];
  return {
    scopes:
      scopes !== null && typeof scopes === 'object'
        ? (scopes as Readonly<Record<string, ScopedVisibility>>)
        : {},
  };
}

export function scopedVisibilityFamilyRecord(state: ScopedVisibilityFamilyState): W2bFamilyState {
  return { scopes: state.scopes };
}

/** Attach an explicit scope to an item (the item aggregate supplies it; this is its fold). */
export function setScopedVisibility(
  state: ScopedVisibilityFamilyState,
  itemId: string,
  visibility: ScopedVisibility,
): ScopedVisibilityFamilyState {
  return { ...state, scopes: { ...state.scopes, [itemId]: visibility } };
}

/** The default a public fact carries until an item-level scope says otherwise. */
export function publicVisibility(): ScopedVisibility {
  return { version: 'scoped-visibility-v1', scope: 'public' };
}

/** The scope of one item, public when the fold has no record. */
export function visibilityOf(state: ScopedVisibilityFamilyState, itemId: string): ScopedVisibility {
  return state.scopes[itemId] ?? publicVisibility();
}

/**
 * Fold the committed facts that carry an item id. Both notice and attestation payloads are public
 * facts; an item-level member scope is stored by the item's own aggregate and read through the
 * port, because the frozen payloads never assert a restriction the author did not commit.
 */
export function applyScopedVisibilityFamilyEvent(
  state: W2bFamilyState,
  event: WorldEvent,
): W2bFamilyState | undefined {
  const family = readScopedVisibilityFamily(state);
  if (event.type === 'PlaceNoticePosted') {
    const itemId = event.payload.noticeId;
    if (family.scopes[itemId] !== undefined) return undefined;
    return scopedVisibilityFamilyRecord(setScopedVisibility(family, itemId, publicVisibility()));
  }
  if (event.type === 'AttestationIssued') {
    const itemId = event.payload.attestationId;
    if (family.scopes[itemId] !== undefined) return undefined;
    return scopedVisibilityFamilyRecord(setScopedVisibility(family, itemId, publicVisibility()));
  }
  return undefined;
}

/** The public scope names, re-exported so a caller need not import `information` directly. */
export const SCOPED_VISIBILITY_SCOPES: readonly VisibilityScope[] = [
  'public',
  'subject-only',
  'member-scope',
];
