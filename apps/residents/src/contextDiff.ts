/**
 * A structural diff of the resident's bounded context, for a wake that continues a conversation:
 * the resident already holds the context they were last given, so a wake tells them only what
 * changed in it. Exact by construction: `applyContextDiff(before, diff)` equals `after` (checked on
 * every diff; a mismatch falls back to replacing the changed top-level values whole).
 *
 * Objects diff by key; key order is not information, so values are compared with their keys
 * sorted. An array whose items all carry a unique string `id`, else `key`, else a unique string
 * under the name every item starts with (a signpost's `place`), diffs by that identity when the
 * surviving items keep their order; any other changed array is replaced whole. Nothing is
 * summarized, scored or reordered.
 */
export type ContextPathSegment = string | { readonly by: string; readonly value: string };
export type ContextChange =
  | { readonly op: 'set'; readonly path: readonly ContextPathSegment[]; readonly value: unknown }
  | { readonly op: 'remove'; readonly path: readonly ContextPathSegment[] }
  | {
      readonly op: 'add';
      readonly path: readonly ContextPathSegment[];
      /** Position in the new array. */
      readonly index: number;
      readonly value: unknown;
    };

type Json = unknown;
const isObject = (value: Json): value is Record<string, Json> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** JSON with object keys sorted: equal for equal values whatever order their keys were built in. */
const canonical = (value: Json): string =>
  JSON.stringify(value, (_, entry: Json) =>
    isObject(entry)
      ? Object.fromEntries(
          Object.keys(entry)
            .sort()
            .map((key) => [key, entry[key]]),
        )
      : entry,
  );
const same = (a: Json, b: Json) => canonical(a) === canonical(b);

function identity(items: readonly Json[]): string | undefined {
  const first = items[0];
  const leading = isObject(first) ? Object.keys(first)[0] : undefined;
  const names = ['id', 'key'];
  // A leading name counts only when every item starts with it.
  if (
    leading !== undefined &&
    !names.includes(leading) &&
    items.every((item) => isObject(item) && Object.keys(item)[0] === leading)
  )
    names.push(leading);
  for (const by of names) {
    const seen = new Set<string>();
    if (
      items.every((item) => {
        if (!isObject(item) || typeof item[by] !== 'string' || seen.has(item[by])) return false;
        seen.add(item[by]);
        return true;
      })
    )
      return by;
  }
  return undefined;
}

function diffValue(
  before: Json,
  after: Json,
  path: readonly ContextPathSegment[],
  out: ContextChange[],
): void {
  if (same(before, after)) return;
  if (isObject(before) && isObject(after)) {
    for (const key of Object.keys(before))
      if (!Object.hasOwn(after, key)) out.push({ op: 'remove', path: [...path, key] });
    for (const [key, value] of Object.entries(after))
      if (!Object.hasOwn(before, key)) out.push({ op: 'set', path: [...path, key], value });
      else diffValue(before[key], value, [...path, key], out);
    return;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    // An empty side takes the other side's identity: a first item is an addition.
    const by = identity(before.length > 0 ? before : after);
    if (by !== undefined && (after.length === 0 || identity(after) === by)) {
      const id = (item: Json) => (item as Record<string, string>)[by]!;
      const afterIds = after.map(id);
      const beforeIds = before.map(id);
      const kept = beforeIds.filter((value) => afterIds.includes(value));
      // Identity diff only when the items that stay keep their order.
      if (
        same(
          kept,
          afterIds.filter((value) => beforeIds.includes(value)),
        )
      ) {
        for (const value of beforeIds)
          if (!afterIds.includes(value)) out.push({ op: 'remove', path: [...path, { by, value }] });
        for (const [index, item] of after.entries()) {
          const value = id(item);
          const old = beforeIds.indexOf(value);
          if (old < 0) out.push({ op: 'add', path: [...path, { by, value }], index, value: item });
          else diffValue(before[old], item, [...path, { by, value }], out);
        }
        return;
      }
    }
  }
  out.push({ op: 'set', path, value: after });
}

/** Apply a diff to a copy of `before`. Used to prove a diff exact; never mutates its input. */
export function applyContextDiff(before: Json, changes: readonly ContextChange[]): Json {
  let root: Json = structuredClone(before);
  const step = (container: Json, segment: ContextPathSegment) => {
    if (typeof segment === 'string') return isObject(container) ? container[segment] : undefined;
    return Array.isArray(container)
      ? (container as Json[]).find((item) => isObject(item) && item[segment.by] === segment.value)
      : undefined;
  };
  const parentOf = (path: readonly ContextPathSegment[]) =>
    path.slice(0, -1).reduce<Json>((node, segment) => step(node, segment), root);
  const adds: Extract<ContextChange, { op: 'add' }>[] = [];
  for (const change of changes) {
    if (change.path.length === 0) {
      if (change.op === 'set') root = structuredClone(change.value);
      continue;
    }
    const last = change.path.at(-1)!;
    const parent = parentOf(change.path);
    if (change.op === 'add') adds.push(change);
    else if (typeof last === 'string') {
      if (!isObject(parent)) throw new Error('context-diff-path-missing');
      if (change.op === 'set') parent[last] = structuredClone(change.value);
      else delete parent[last];
    } else {
      if (!Array.isArray(parent)) throw new Error('context-diff-path-missing');
      const at = parent.findIndex((item) => isObject(item) && item[last.by] === last.value);
      if (at < 0) throw new Error('context-diff-item-missing');
      if (change.op === 'set') parent[at] = structuredClone(change.value);
      else parent.splice(at, 1);
    }
  }
  // Additions go in at their new positions, lowest first, once removals have been made.
  for (const change of adds.sort((a, b) => a.index - b.index)) {
    const parent = parentOf(change.path);
    if (!Array.isArray(parent)) throw new Error('context-diff-path-missing');
    parent.splice(change.index, 0, structuredClone(change.value));
  }
  return root;
}

/**
 * The changes from `before` to `after`, leaving out the top-level keys in `skip` (the wake states
 * those itself). Exact: falls back to whole top-level values if the structural diff would not
 * reproduce `after`.
 */
export function diffContext(
  before: Readonly<Record<string, Json>>,
  after: Readonly<Record<string, Json>>,
  skip: ReadonlySet<string> = new Set(),
): ContextChange[] {
  const keep = (value: Readonly<Record<string, Json>>) =>
    Object.fromEntries(Object.entries(value).filter(([key]) => !skip.has(key)));
  const from = keep(before);
  const to = keep(after);
  const changes: ContextChange[] = [];
  diffValue(from, to, [], changes);
  if (same(applyContextDiff(from, changes), to)) return changes;
  const whole: ContextChange[] = [];
  for (const key of Object.keys(from))
    if (!Object.hasOwn(to, key)) whole.push({ op: 'remove', path: [key] });
  for (const [key, value] of Object.entries(to))
    if (!same(from[key], value)) whole.push({ op: 'set', path: [key], value });
  return whole;
}

const renderPath = (path: readonly ContextPathSegment[]) =>
  path
    .map((segment, index) =>
      typeof segment === 'string'
        ? `${index === 0 ? '' : '.'}${segment}`
        : `[${segment.by}=${segment.value}]`,
    )
    .join('');
/** One line per change: `= path value`, `+ path value` (a new item), `- path`. */
export function renderContextDiff(changes: readonly ContextChange[]): string {
  return changes
    .map((change) =>
      change.op === 'remove'
        ? `- ${renderPath(change.path)}`
        : `${change.op === 'add' ? '+' : '='} ${renderPath(change.path)} ${JSON.stringify(change.value)}`,
    )
    .join('\n');
}
