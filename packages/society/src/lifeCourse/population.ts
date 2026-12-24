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
