/**
 * The composite process and construction ledger contracts (RFC W3 §3, §6).
 *
 * A cross-family combination is a process-v2 session whose inputs are registered artifacts from at
 * least two families; the output attributes come only from the definition's law. Construction is
 * also a process-v2 session: materials, budgeted labour, equipment and duration are booked line by
 * line, and on completion the area and specification enter built stock while leftovers and waste
 * enter the ledgers. When the permit feature is on, a construction process without a permit is
 * refused.
 *
 * Wave 0 freezes the process and ledger shapes and the conservation validator only.
 */

export const COMPOSITE_PROCESS_VERSION = 'composite-invention-v1' as const;
export const CONSTRUCTION_LEDGER_VERSION = 'built-stock-process-v1' as const;

export type CompositeProcessSpec = {
  readonly version: typeof COMPOSITE_PROCESS_VERSION;
  readonly processId: string;
  readonly inputArtifactIds: readonly string[];
  readonly inputProductFamilies: readonly string[];
  readonly outputCommodity: string;
  readonly outputQuantity: number;
  readonly lawId: string;
};

/** One booked construction line: a material, labour at a tier, equipment or the day's duration. */
export type ConstructionLedgerLine = {
  readonly kind: 'material' | 'labor' | 'equipment' | 'duration';
  readonly commodity?: string;
  readonly quantity?: number;
  readonly laborTier?: string;
  readonly laborMs?: number;
  readonly equipmentId?: string;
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

/** Throws `invalid-composite-process:<detail>`; at least two families are required. */
export function assertCompositeProcessSpec(spec: CompositeProcessSpec): void {
  if (!isRecord(spec)) throw new Error('invalid-composite-process:shape');
  if (spec.version !== COMPOSITE_PROCESS_VERSION)
    throw new Error('invalid-composite-process:version');
  if (!isName(spec.processId)) throw new Error('invalid-composite-process:id');
  if (!isArrayOf<string>(spec.inputArtifactIds) || spec.inputArtifactIds.length < 2)
    throw new Error('invalid-composite-process:inputs');
  if (!spec.inputArtifactIds.every(isName)) throw new Error('invalid-composite-process:input');
  if (
    !isArrayOf<string>(spec.inputProductFamilies) ||
    spec.inputProductFamilies.length < 2 ||
    !spec.inputProductFamilies.every(isName)
  )
    throw new Error('invalid-composite-process:families');
  if (new Set(spec.inputProductFamilies).size < 2)
    throw new Error('invalid-composite-process:family-count');
  if (!isName(spec.outputCommodity) || !isName(spec.lawId))
    throw new Error('invalid-composite-process:output');
  if (!isAmount(spec.outputQuantity) || spec.outputQuantity <= 0)
    throw new Error('invalid-composite-process:quantity');
}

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
    if (!isRecord(line) || !['material', 'labor', 'equipment', 'duration'].includes(line.kind))
      throw new Error('invalid-construction-ledger:line-kind');
    if (line.kind === 'material' && (!isName(line.commodity) || !isAmount(line.quantity)))
      throw new Error('invalid-construction-ledger:material-line');
    if (line.kind === 'labor' && (!isName(line.laborTier) || !isAmount(line.laborMs)))
      throw new Error('invalid-construction-ledger:labor-line');
    if (line.kind === 'equipment' && !isName(line.equipmentId))
      throw new Error('invalid-construction-ledger:equipment-line');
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
