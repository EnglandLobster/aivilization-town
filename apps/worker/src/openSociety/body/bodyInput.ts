/**
 * `body-input-v2` (RFC W5 §7.3): the body input layer's shape tolerance. Chosen when a town is
 * founded (`policy.body.inputTolerance`); a town without it keeps the strict W4 shapes byte for byte.
 *
 * It rewrites only the *shape* of what a resident wrote, never a term: no fare, price bound, place,
 * stock or time is invented, and every physical and temporal rule (walking time, `maxWalkLegMs`,
 * checkpoints, `validUntil` bounds, `maxLegs`) is checked afterwards exactly as for a strict intent.
 * Every rewrite is listed in the receipt (`normalized`), so the resident sees what was understood.
 *
 * - N1 `travel` written as a scalar becomes the object it names: `"walk"` is `{mode:'walk'}`;
 *   `"auto"`, `true` and `{}` are `auto` with `maxFare: 0` (no fare is ever paid on the resident's
 *   behalf), `ifUnavailable: 'walk'` and the town's walking bound; `"transit"` is
 *   `{mode:'transit', ifUnavailable:'stop'}` and still lacks `maxFare` (consent to spend money is
 *   never filled in).
 * - N2 a missing `kind` is recovered only when the leg states it unambiguously: `type`/`action`
 *   naming a leg kind, a `"<kind>": true` flag (or `go: "<place>"`), or a field only one kind has
 *   (`travel` go, `maxCurrencyIn` buy-outside, `minCurrencyOut` sell-outside, `sourceId`/`forSeconds`
 *   gather, `offerId` buy-counter, `orderId` deliver, `productionId` produce, `occupationName` work).
 *   Anything else stays incomplete and the refusal lists the `candidates`.
 * - N3 a `fetch` without `stockId` takes the one own stock an earlier leg of the same intent names
 *   (a `stockId` written on an earlier fetch, stash or gather), or the own stock an earlier `gather`
 *   at the same planned place puts its output into: the one open own stock there if exactly one
 *   exists now, otherwise the stock that gather opens, resolved when the leg runs by the same rule
 *   `stocks.withdraw` uses (your own open stock here holding the goods). Otherwise it stays
 *   incomplete.
 * - N4 refusals carry what fixes them: an `example` leg for each kind written, the `corrected`
 *   intent (normalized, only amounts or ids missing), `splitAt` past `maxLegs`, and for a missing
 *   place, source or stock up to five `candidates` (never bound automatically).
 */
import type { OpenAgentBodyPolicy } from '@aivilization/agent-runtime';

const KIND_FIELDS = {
  go: ['to', 'travel'],
  board: ['toTown', 'boardsAt', 'departsAt', 'cashCents'],
  'buy-counter': [
    'offerId',
    'offerRevision',
    'quantity',
    'maxTotal',
    'maxUnitPrice',
    'orSamePlace',
    'supplierId',
  ],
  eat: ['commodity', 'quantity'],
  sleep: ['until'],
  work: ['occupationName', 'until', 'enterpriseId'],
  study: ['until'],
} as const satisfies Record<string, readonly string[]>;
type NormalKind = keyof typeof KIND_FIELDS;
const KINDS = Object.keys(KIND_FIELDS) as NormalKind[];
const isKind = (value: unknown): value is NormalKind =>
  typeof value === 'string' && Object.hasOwn(KIND_FIELDS, value);

/** A field only one kind has: the field names the kind (N2 ③). */
const SIGNATURES: Readonly<Record<string, NormalKind>> = {
  travel: 'go',
  offerId: 'buy-counter',
  offerRevision: 'buy-counter',
  maxTotal: 'buy-counter',
  supplierId: 'buy-counter',
  occupationName: 'work',
};

/** One canonical leg per kind (N4 `example`): the shape only, with placeholders for terms. */
const EXAMPLE_LEGS: Readonly<Record<NormalKind, Readonly<Record<string, unknown>>>> = {
  go: { kind: 'go', to: '<place id>', travel: { mode: 'walk' } },
  board: { kind: 'board', toTown: '<town id>', boardsAt: 0, departsAt: 0 },
  'buy-counter': {
    kind: 'buy-counter',
    offerId: '<offer id>',
    offerRevision: 0,
    quantity: 1,
    maxTotal: 0,
  },
  eat: { kind: 'eat', commodity: '<good>', quantity: 1 },
  sleep: { kind: 'sleep', until: 'Day N · HH:MM' },
  work: { kind: 'work', occupationName: '<occupation>', until: 'Day N · HH:MM' },
  study: { kind: 'study', until: 'Day N · HH:MM' },
};

type Leg = Record<string, unknown>;
const isRecord = (value: unknown): value is Leg =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const show = (value: unknown) => JSON.stringify(value);

export type BodyInputNormalized = {
  readonly legs: readonly unknown[];
  /** Every rewrite, in leg order (`legs[i].field: before → after`). */
  readonly normalized: readonly string[];
  /** Legs whose kind could not be recovered: the kinds their fields fit. */
  readonly candidates: Readonly<Record<string, readonly string[]>>;
};

/**
 * N2: the leg as `{ kind, ...fields }` when its kind is stated unambiguously, with the field that
 * carried it removed; otherwise the leg unchanged and the kinds its fields fit.
 */
function recoverKind(
  raw: Leg,
  index: number,
  shorthand: boolean,
  notes: string[],
): { readonly leg: Leg; readonly candidates?: readonly string[] } {
  if ('kind' in raw) return { leg: raw };
  const keys = Object.keys(raw);
  // The single-key wrapper `{ go: {...} }` (accepted silently where the town opted into shorthand).
  if (keys.length === 1 && isKind(keys[0]) && isRecord(raw[keys[0]])) {
    const kind = keys[0];
    if (!shorthand) notes.push(`legs[${index}]: {${show(kind)}: {…}} → kind ${show(kind)}`);
    return { leg: { ...(raw[kind] as Leg), kind } };
  }
  // ① `type` / `action` naming a leg kind; ② a `"<kind>": true` flag, or `go: "<place>"`.
  const stated = new Map<NormalKind, string>();
  for (const carrier of ['type', 'action'])
    if (isKind(raw[carrier])) stated.set(raw[carrier], carrier);
  for (const key of keys)
    if (isKind(key) && (raw[key] === true || (key === 'go' && typeof raw[key] === 'string')))
      stated.set(key, key);
  if (stated.size === 1) {
    const [kind, carrier] = [...stated][0]!;
    const { [carrier]: carried, ...rest } = raw;
    if (carrier === 'go' && typeof carried === 'string' && !('to' in rest)) {
      notes.push(`legs[${index}]: "go": ${show(carried)} → kind "go", to ${show(carried)}`);
      return { leg: { kind, to: carried, ...rest } };
    }
    notes.push(
      carrier === kind
        ? `legs[${index}]: ${show(kind)}: ${show(carried)} → kind ${show(kind)}`
        : `legs[${index}].${carrier}: ${show(carried)} → kind ${show(kind)}`,
    );
    return { leg: { kind, ...rest } };
  }
  if (stated.size === 0) {
    // ③ A field only one kind has.
    const signed = new Set(keys.flatMap((key) => (SIGNATURES[key] ? [SIGNATURES[key]] : [])));
    if (signed.size === 1) {
      const [kind] = [...signed] as [NormalKind];
      const field = keys.find((key) => SIGNATURES[key] === kind)!;
      notes.push(`legs[${index}]: field ${field} → kind ${show(kind)}`);
      return { leg: { kind, ...raw } };
    }
  }
  // Not stated, or stated twice: never guessed. The kinds whose fields cover what was written.
  const written = keys.filter((key) => !isKind(key) && key !== 'type' && key !== 'action');
  const fits = KINDS.filter((kind) =>
    written.every((key) => (KIND_FIELDS[kind] as readonly string[]).includes(key)),
  );
  const candidates = stated.size > 1 ? [...stated.keys()].sort() : fits.sort();
  return { leg: raw, candidates };
}

/** N1: a `go` leg's scalar `travel` as the object it names. */
function normalizeTravel(leg: Leg, index: number, maxWalkLegMs: number, notes: string[]): Leg {
  if (leg.kind !== 'go' || !('travel' in leg)) return leg;
  const travel = leg.travel;
  let next: Leg | undefined;
  if (travel === 'walk') next = { mode: 'walk' };
  else if (travel === 'ebike' || travel === 'ride' || travel === '骑') next = { mode: 'ebike' };
  else if (travel === 'transit') next = { mode: 'transit', ifUnavailable: 'stop' };
  else if (
    travel === 'auto' ||
    travel === true ||
    (isRecord(travel) && !Object.keys(travel).length)
  )
    next = {
      mode: 'auto',
      maxFare: 0,
      ifUnavailable: 'walk',
      walkUpToMinutes: Math.floor(maxWalkLegMs / 60_000),
    };
  if (next === undefined) return leg;
  notes.push(`legs[${index}].travel: ${show(travel)} → ${show(next)}`);
  return { ...leg, travel: next };
}

/** N1 and N2 over the raw legs, before the strict structure check runs on the result. */
export function normalizeBodyLegs(
  raw: readonly unknown[],
  policy: OpenAgentBodyPolicy,
): BodyInputNormalized {
  const notes: string[] = [];
  const candidates: Record<string, readonly string[]> = {};
  const legs = raw.map((input, index) => {
    if (!isRecord(input)) return input;
    const recovered = recoverKind(input, index, policy.acceptShorthandLegs === true, notes);
    if (recovered.candidates !== undefined)
      candidates[`legs[${index}].kind`] = recovered.candidates;
    return normalizeTravel(recovered.leg, index, policy.maxWalkLegMs, notes);
  });
  const records = legs.filter(isRecord);
  return { legs: records.length === legs.length ? records : legs, normalized: notes, candidates };
}

/** N4: one canonical leg for each kind written (the `go` leg when none could be read). */
export function examplesFor(
  legs: readonly unknown[],
): readonly Readonly<Record<string, unknown>>[] {
  const kinds = [
    ...new Set(legs.flatMap((leg) => (isRecord(leg) && isKind(leg.kind) ? [leg.kind] : []))),
  ];
  return (kinds.length ? kinds : (['go'] as NormalKind[])).map((kind) => EXAMPLE_LEGS[kind]);
}

/** N4: up to five ids of the kind that drifted, in lexical order (never bound automatically). */
export function driftCandidates(ids: Iterable<string>): readonly string[] {
  return [...ids].sort((a, b) => a.localeCompare(b, 'en')).slice(0, 5);
}
