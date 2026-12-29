/**
 * What the viewer and the story read of a town: its history (state at any commit, days, incidents)
 * and the atlas, from committed facts. Read-only: no writes, no town lock, no decision, and no resident
 * surface may import it (`eslint.config.js` enforces that).
 *
 * A person's place and stage come from committed facts and body stages, never from a model's account
 * of itself; original words are quoted with the fact they belong to.
 */
export { sayings } from '@aivilization/information';
export { TownObserver, createTownObserver } from './service';
export type { ObservationQuery, TownObserverOptions } from './ports';
export { observerDayLengthMs } from './source';
export { countyMembers, countyOf, CountyTownRecord, type CountyPart } from './county';
export { closingOf, excerpt, witnessed, type Closing } from './wakes';
export { foldRows, isTrade, type Matter, type StoryRow } from './storyIndex';
export { DUE_SOON_DAYS, moneyBooks } from './moneyBook';
export { residentStanding } from '../../standing/residentStanding';
export { familyOf } from '../../household/family';
export { isResidentPresent } from '@aivilization/world';
