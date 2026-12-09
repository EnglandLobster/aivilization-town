/**
 * Population conservation under `life-course-v2` (RFC §9.6).
 *
 * A resident enters the population only by birth or immigration and leaves it only by death or
 * out-migration. The ledger records those four kinds and nothing else; visitors are not population
 * entries. A replay proves the same count from the same facts, so no mechanism can add a body by
 * editing a table.
 */
export const POPULATION_LEDGER_VERSION = 'population-ledger-v1' as const;
export type PopulationLedgerVersion = typeof POPULATION_LEDGER_VERSION;

export const POPULATION_ENTRY_KINDS = ['birth', 'immigration', 'death', 'emigration'] as const;
export type PopulationEntryKind = (typeof POPULATION_ENTRY_KINDS)[number];

export function isPopulationEntryKind(value: unknown): value is PopulationEntryKind {
  return (POPULATION_ENTRY_KINDS as readonly unknown[]).includes(value);
}

export type PopulationEntry = {
  readonly kind: PopulationEntryKind;
  readonly residentId: string;
  readonly at: number;
  /** The committed fact that records the entry or exit; replay refuses a duplicate. */
  readonly eventId: string;
};

export type PopulationLedger = {
  readonly version: PopulationLedgerVersion;
  readonly entries: readonly PopulationEntry[];
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

export function emptyPopulationLedger(): PopulationLedger {
  return { version: POPULATION_LEDGER_VERSION, entries: [] };
}

export function assertPopulationEntry(entry: PopulationEntry): void {
  if (!isPopulationEntryKind(entry.kind))
    throw Error(`invalid-population-kind:${String(entry.kind)}`);
  if (!isName(entry.residentId)) throw Error('invalid-population-resident');
  if (!Number.isSafeInteger(entry.at) || entry.at < 0) throw Error('invalid-population-time');
  if (!isName(entry.eventId)) throw Error('invalid-population-event');
}

/** Appends one entry. The same event may never be applied twice. */
export function applyPopulationEntry(
  ledger: PopulationLedger,
  entry: PopulationEntry,
): PopulationLedger {
  assertPopulationEntry(entry);
  if (ledger.entries.some((candidate) => candidate.eventId === entry.eventId))
    throw Error(`population-entry-duplicate:${entry.eventId}`);
  return { ...ledger, entries: [...ledger.entries, entry] };
}

export type PopulationCounts = {
  readonly born: number;
  readonly immigrated: number;
  readonly died: number;
  readonly emigrated: number;
  readonly alive: number;
};

export function populationCounts(ledger: PopulationLedger): PopulationCounts {
  const count = (kind: PopulationEntryKind) =>
    ledger.entries.filter((entry) => entry.kind === kind).length;
  const born = count('birth');
  const immigrated = count('immigration');
  const died = count('death');
  const emigrated = count('emigration');
  return { born, immigrated, died, emigrated, alive: born + immigrated - died - emigrated };
}

/** The living IDs the ledger says the population holds, sorted for a stable comparison. */
export function livingResidentIds(ledger: PopulationLedger): string[] {
  const status = new Map<string, 'alive' | 'gone'>();
  for (const entry of ledger.entries) {
    if (entry.kind === 'birth' || entry.kind === 'immigration')
      status.set(entry.residentId, 'alive');
    else status.set(entry.residentId, 'gone');
  }
  return [...status.entries()]
    .filter(([, state]) => state === 'alive')
    .map(([id]) => id)
    .sort();
}

/** Throws `population-not-conserved:<detail>` when the living set and the ledger disagree. */
export function assertPopulationConserved(input: {
  readonly ledger: PopulationLedger;
  readonly livingIds: readonly string[];
}): void {
  const expected = livingResidentIds(input.ledger);
  const actual = [...new Set(input.livingIds)].sort();
  if (expected.length !== actual.length)
    throw Error(`population-not-conserved:count:${expected.length}:${actual.length}`);
  for (let index = 0; index < expected.length; index += 1)
    if (expected[index] !== actual[index])
      throw Error(`population-not-conserved:resident:${expected[index]}:${actual[index]}`);
}
