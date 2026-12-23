export const CONSTRUCTION_LEDGER_VERSION = 'built-stock-process-v1' as const;

/** One booked construction line: a material, people's work or the time it took. */
export type ConstructionLedgerLine = {
  readonly kind: 'material' | 'labor' | 'duration';
  readonly commodity?: string;
  readonly quantity?: number;
  readonly laborMs?: number;
  readonly durationMs?: number;
};

/** The whole ledger of one construction process, with the closing material conservation. */
export type ConstructionLedger = {
  readonly version: typeof CONSTRUCTION_LEDGER_VERSION;
  readonly processId: string;
  readonly parcelId: string;
  readonly buildingId: string;
  readonly lines: readonly ConstructionLedgerLine[];
  readonly materialInByCommodity: Readonly<Record<string, number>>;
  readonly materialToBuiltByCommodity: Readonly<Record<string, number>>;
  readonly wasteByCommodity: Readonly<Record<string, number>>;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-construction-ledger:<detail>`; materials split into built stock or waste. */
export function assertConstructionLedger(ledger: ConstructionLedger): void {
  if (!isRecord(ledger)) throw new Error('invalid-construction-ledger:shape');
  if (ledger.version !== CONSTRUCTION_LEDGER_VERSION)
    throw new Error('invalid-construction-ledger:version');
  if (!isName(ledger.processId) || !isName(ledger.parcelId) || !isName(ledger.buildingId))
    throw new Error('invalid-construction-ledger:identity');
  if (!isArrayOf<ConstructionLedgerLine>(ledger.lines) || ledger.lines.length === 0)
    throw new Error('invalid-construction-ledger:lines');
  for (const line of ledger.lines) {
    if (!isRecord(line) || !['material', 'labor', 'duration'].includes(line.kind))
      throw new Error('invalid-construction-ledger:line-kind');
    if (line.kind === 'material' && (!isName(line.commodity) || !isAmount(line.quantity)))
      throw new Error('invalid-construction-ledger:material-line');
    if (line.kind === 'labor' && !isAmount(line.laborMs))
      throw new Error('invalid-construction-ledger:labor-line');
    if (line.kind === 'duration' && !isAmount(line.durationMs))
      throw new Error('invalid-construction-ledger:duration-line');
  }
  for (const table of [
    ledger.materialInByCommodity,
    ledger.materialToBuiltByCommodity,
    ledger.wasteByCommodity,
  ] as unknown[])
    if (!isRecord(table) || !Object.values(table).every(isAmount))
      throw new Error('invalid-construction-ledger:material-table');
  const accounted = (table: Readonly<Record<string, number>>): number =>
    Object.values(table).reduce((sum, value) => sum + value, 0);
  const input = accounted(ledger.materialInByCommodity);
  const built = accounted(ledger.materialToBuiltByCommodity);
  const waste = accounted(ledger.wasteByCommodity);
  if (Math.abs(input - (built + waste)) > 1e-9)
    throw new Error('invalid-construction-ledger:material-not-conserved');
}
