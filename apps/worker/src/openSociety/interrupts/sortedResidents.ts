/**
 * The town's resident ids in the interrupt sources' order (`localeCompare(…, 'en')`), computed once
 * per resident key set instead of once per source per commit (RFC W4 §10, `scale-engine-v2`).
 *
 * Exactly the array `Object.keys(residents).sort((a, b) => a.localeCompare(b, 'en'))` returns: the
 * memo is reused only while the table holds the same keys in the same insertion order (checked
 * element by element), so the result and its order never differ from the unmemoized sort. Pure
 * read-side memo; nothing is written to state.
 */
let lastKeys: readonly string[] = [];
let lastSorted: readonly string[] = [];
const byTable = new WeakMap<object, readonly string[]>();

const compare = (a: string, b: string) => a.localeCompare(b, 'en');

export function sortedResidentIds(residents: Readonly<Record<string, unknown>>): readonly string[] {
  const memo = byTable.get(residents);
  if (memo !== undefined) return memo;
  const keys = Object.keys(residents);
  let same = keys.length === lastKeys.length;
  for (let index = 0; same && index < keys.length; index++) same = keys[index] === lastKeys[index];
  if (!same) {
    lastKeys = keys;
    lastSorted = [...keys].sort(compare);
  }
  byTable.set(residents, lastSorted);
  return lastSorted;
}
