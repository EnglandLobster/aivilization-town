/**
 * `household-durables-v1`: household durables wear by real use and time, repair restores them, and
 * replacement demand comes only from a real wear fact (Track C, RFC §4 D9).
 *
 * A durable (clothing, furniture, an appliance) is one entry keyed by its owner and id. Its
 * service life is read from the `durability` coordinate of `attribute-space-v1`, never invented
 * here: an entry without the coordinate cannot be worn. Wear is deterministic and additive.
 * Repair can only move damage back up to the amount actually worn, so the invariant
 * `remaining + worn - repaired = initial` holds after every fact (AGENTS.md §4, §5).
 *
 * No clock, randomness, I/O or concrete good name appears here; the caller passes use counts,
 * elapsed time and the fact time.
 */

export const HOUSEHOLD_DURABLES_VERSION = 'household-durables-v1' as const;
export type HouseholdDurablesVersion = typeof HOUSEHOLD_DURABLES_VERSION;

/** Default wear per use from one unit of durability; a definition may scale it, never randomize. */
export const HOUSEHOLD_DURABILITY_DIMENSION = 'durability' as const;

export type HouseholdDurableEntry = {
  readonly durableId: string;
  readonly ownerId: string;
  readonly commodity: string;
  readonly attributes: Readonly<Record<string, number>>;
  readonly qualityTier?: number;
  readonly initialDurability: number;
  readonly wornTotal: number;
  readonly repairedTotal: number;
  readonly acquiredAt: number;
  readonly lastWearAt?: number;
  /** Times the durable crossed the replacement line; a fact, not a probability. */
  readonly replacementNeededAt?: number;
};

export type HouseholdDurableLedger = {
  readonly version: HouseholdDurablesVersion;
  readonly entries: Readonly<Record<string, HouseholdDurableEntry>>;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The durability coordinate, positive and finite; the wear law cannot run without it. */
export function householdDurabilityOf(entry: Pick<HouseholdDurableEntry, 'attributes'>): number {
  const value = entry.attributes[HOUSEHOLD_DURABILITY_DIMENSION];
  if (!isFinite(value) || value <= 0) throw new Error('household-durable:durability-attribute');
  return value;
}

export function emptyHouseholdDurableLedger(): HouseholdDurableLedger {
  return { version: HOUSEHOLD_DURABLES_VERSION, entries: {} };
}

export type HouseholdDurableAcquireInput = {
  readonly durableId: string;
  readonly ownerId: string;
  readonly commodity: string;
  readonly attributes: Readonly<Record<string, number>>;
  readonly qualityTier?: number;
  /** Full service life in the same unit as `wornTotal`; defaults to the durability coordinate. */
  readonly initialDurability?: number;
  readonly at: number;
};

/** Throws `invalid-household-durable:<detail>`. */
export function acquireHouseholdDurable(
  ledger: HouseholdDurableLedger,
  input: HouseholdDurableAcquireInput,
): HouseholdDurableLedger {
  if (!isName(input.durableId)) throw new Error('invalid-household-durable:id');
  if (!isName(input.ownerId)) throw new Error('invalid-household-durable:owner');
  if (!isName(input.commodity)) throw new Error('invalid-household-durable:commodity');
  if (!isTime(input.at)) throw new Error('invalid-household-durable:at');
  if (ledger.entries[input.durableId] !== undefined)
    throw new Error(`household-durable-duplicate:${input.durableId}`);
  const durability = householdDurabilityOf({ attributes: input.attributes });
  const initialDurability = input.initialDurability ?? durability;
  if (!isFinite(initialDurability) || initialDurability <= 0)
    throw new Error('invalid-household-durable:initial-durability');
  return {
    ...ledger,
    entries: {
      ...ledger.entries,
      [input.durableId]: {
        durableId: input.durableId,
        ownerId: input.ownerId,
        commodity: input.commodity,
        attributes: input.attributes,
        ...(input.qualityTier === undefined ? {} : { qualityTier: input.qualityTier }),
        initialDurability,
        wornTotal: 0,
        repairedTotal: 0,
        acquiredAt: input.at,
      },
    },
  };
}

/** Remaining service life; the conservation identity is enforced in `assertHouseholdDurableLedger`. */
export function householdRemainingDurability(entry: HouseholdDurableEntry): number {
  const remaining = entry.initialDurability - entry.wornTotal + entry.repairedTotal;
  return Math.min(entry.initialDurability, Math.max(0, remaining));
}

/**
 * Wear from real use and elapsed time. One unit of the durability coordinate buys
 * `durability` uses: an item with more durability wears less per use. Time wear is expressed in
 * whole units per declared interval; the caller supplies the elapsed milliseconds and interval,
 * so the same inputs always produce the same wear.
 */
export type HouseholdWearInput = {
  readonly entry: HouseholdDurableEntry;
  readonly uses?: number;
  readonly elapsedMs?: number;
  readonly wearPerTimeUnit?: number;
  readonly timeUnitMs?: number;
};

export function householdWearFor(input: HouseholdWearInput): number {
  const durability = householdDurabilityOf(input.entry);
  const uses = input.uses ?? 0;
  if (!isFinite(uses) || uses < 0) throw new Error('invalid-household-wear:uses');
  const elapsedMs = input.elapsedMs ?? 0;
  if (!isTime(elapsedMs)) throw new Error('invalid-household-wear:elapsed');
  // `durability` is the number of uses that consume the full initial service life, so one use
  // consumes `initial / durability` of it. The same scaling applies to one declared time unit.
  const perUse = input.entry.initialDurability / durability;
  let wear = uses * perUse;
  if (elapsedMs > 0) {
    const unit = input.timeUnitMs ?? 86_400_000;
    if (!Number.isSafeInteger(unit) || unit <= 0) throw new Error('invalid-household-wear:unit');
    const perUnit = input.wearPerTimeUnit ?? perUse;
    if (!isFinite(perUnit) || perUnit < 0) throw new Error('invalid-household-wear:time-rate');
    wear += (elapsedMs / unit) * perUnit;
  }
  const remaining = householdRemainingDurability(input.entry);
  return Math.min(wear, remaining);
}

export type HouseholdWearResult = {
  readonly ledger: HouseholdDurableLedger;
  readonly wear: number;
  readonly remainingDurability: number;
  /** True only when this wear fact crosses the replacement line for the first time. */
  readonly replacementNeeded: boolean;
};

/** Apply one wear fact. Wear never exceeds what remains, so remaining can never go below zero. */
export function wearHouseholdDurable(
  ledger: HouseholdDurableLedger,
  input: HouseholdWearInput & { readonly at: number; readonly threshold?: number },
): HouseholdWearResult {
  if (!isTime(input.at)) throw new Error('invalid-household-wear:at');
  const entry = ledger.entries[input.entry.durableId];
  if (entry === undefined) throw new Error(`household-durable-unknown:${input.entry.durableId}`);
  const wear = householdWearFor({ ...input, entry });
  const wornTotal = entry.wornTotal + wear;
  const next: HouseholdDurableEntry = {
    ...entry,
    wornTotal,
    lastWearAt: input.at,
  };
  const remaining = householdRemainingDurability(next);
  const threshold = input.threshold ?? 0.2;
  if (!isFinite(threshold) || threshold < 0 || threshold > 1)
    throw new Error('invalid-household-wear:threshold');
  const crossed = remaining / entry.initialDurability <= threshold;
  const replacementNeeded = crossed && entry.replacementNeededAt === undefined && wornTotal > 0;
  const withNeed: HouseholdDurableEntry = replacementNeeded
    ? { ...next, replacementNeededAt: input.at }
    : next;
  return {
    ledger: { ...ledger, entries: { ...ledger.entries, [entry.durableId]: withNeed } },
    wear,
    remainingDurability: remaining,
    replacementNeeded,
  };
}

export type HouseholdRepairResult = {
  readonly ledger: HouseholdDurableLedger;
  readonly repaired: number;
  readonly remainingDurability: number;
};

/**
 * Repair by a real process: `points` of service life come back, but never more than the damage
 * actually accumulated (`wornTotal - repairedTotal`). Repairing a never-worn item adds nothing.
 */
export function repairHouseholdDurable(
  ledger: HouseholdDurableLedger,
  input: { readonly durableId: string; readonly points: number; readonly at: number },
): HouseholdRepairResult {
  if (!isName(input.durableId)) throw new Error('invalid-household-repair:id');
  if (!isFinite(input.points) || input.points < 0)
    throw new Error('invalid-household-repair:points');
  if (!isTime(input.at)) throw new Error('invalid-household-repair:at');
  const entry = ledger.entries[input.durableId];
  if (entry === undefined) throw new Error(`household-durable-unknown:${input.durableId}`);
  const damage = entry.wornTotal - entry.repairedTotal;
  const repaired = Math.min(input.points, Math.max(0, damage));
  if (repaired === 0)
    return {
      ledger,
      repaired: 0,
      remainingDurability: householdRemainingDurability(entry),
    };
  const next: HouseholdDurableEntry = {
    ...entry,
    repairedTotal: entry.repairedTotal + repaired,
  };
  return {
    ledger: { ...ledger, entries: { ...ledger.entries, [entry.durableId]: next } },
    repaired,
    remainingDurability: householdRemainingDurability(next),
  };
}

/** The replacement need is a fact derived from wear, never a random draw. */
export function householdReplacementNeeded(entry: HouseholdDurableEntry): boolean {
  return entry.replacementNeededAt !== undefined;
}

/** Conservation check: every entry's remaining life plus its wear minus repairs equals its start. */
export function assertHouseholdDurableLedger(ledger: HouseholdDurableLedger): void {
  if (ledger.version !== HOUSEHOLD_DURABLES_VERSION)
    throw new Error(`invalid-household-durable-ledger:version:${String(ledger.version)}`);
  for (const entry of Object.values(ledger.entries)) {
    if (!isName(entry.durableId) || !isName(entry.ownerId))
      throw new Error('invalid-household-durable-ledger:id');
    if (!isFinite(entry.initialDurability) || entry.initialDurability <= 0)
      throw new Error('invalid-household-durable-ledger:initial');
    if (!isFinite(entry.wornTotal) || entry.wornTotal < 0)
      throw new Error('invalid-household-durable-ledger:worn');
    if (!isFinite(entry.repairedTotal) || entry.repairedTotal < 0)
      throw new Error('invalid-household-durable-ledger:repaired');
    if (entry.repairedTotal > entry.wornTotal + 1e-9)
      throw new Error('invalid-household-durable-ledger:repair-above-wear');
    const remaining = entry.initialDurability - entry.wornTotal + entry.repairedTotal;
    if (remaining > entry.initialDurability + 1e-9)
      throw new Error('invalid-household-durable-ledger:over-restored');
    if (remaining < -1e-9) throw new Error('invalid-household-durable-ledger:over-worn');
  }
}

/** Every entry an owner holds, deterministically ordered. */
export function householdDurablesOf(
  ledger: HouseholdDurableLedger,
  ownerId: string,
): readonly HouseholdDurableEntry[] {
  return Object.values(ledger.entries)
    .filter((entry) => entry.ownerId === ownerId)
    .sort((left, right) => left.durableId.localeCompare(right.durableId, 'en'));
}
