/**
 * Block Ⅱ's `metro-town-2024-v4` clause: the CBD and west district offices (W4 Wave 0: empty).
 *
 * Owned by block Ⅱ. `undefined` keeps the clause, and so its keys, off: the skeleton definition
 * mounts a part only when one of its clauses is set. Filling it is a new definition digest.
 */
import type { W4MetroTerms } from '@aivilization/world';

export const METRO_V4_DISTRICT_ADMIN: Pick<W4MetroTerms, 'districtAdmin'> | undefined = undefined;
