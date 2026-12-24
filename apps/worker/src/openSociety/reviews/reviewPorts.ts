import { reviewsOfAuthor, reviewsOfSubject } from '@aivilization/information';
import type { OpenSocietyState } from '../types';

/**
 * A bounded summary for the city-app facade (Track T4/Wave 2): counts only, never text, scores or
 * rankings. The full record is read on demand through `reviews.list`.
 */
export function reviewsContext(state: OpenSocietyState, actorId: string) {
  const store = state.reviews;
  if (!store) return undefined;
  const mine = reviewsOfAuthor(store, actorId);
  const about = reviewsOfSubject(store, actorId);
  return {
    version: store.version,
    yourReviews: mine.length,
    aboutYou: about.length,
    note: 'Reviews are their authors’ own words. Only how many gave each star level is shown; nothing is averaged, scored, ranked or recommended.',
  };
}
