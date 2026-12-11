/**
 * Block Ⅰ's `metro-town-2024-v4` clause: insolvency v2 and pledge enforcement (W4 Wave 0: empty).
 *
 * Owned by block Ⅰ. `undefined` keeps the clause, and so its keys, off: the skeleton definition
 * mounts a part only when one of its clauses is set. Filling it is a new definition digest.
 */
import type { W4BankingTerms } from '@aivilization/world';

export const METRO_V4_INSOLVENCY:
  | Pick<W4BankingTerms, 'insolvencyV2' | 'pledgeEnforcement'>
  | undefined = undefined;
