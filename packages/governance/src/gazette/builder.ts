/**
 * `town-gazette-v1` builder (W5 block Ⅱ, RFC W5 D11). Pure: the same published statistics give the
 * same gazette, byte for byte.
 *
 * The caller passes only values the town has already published (its census, its pay and tax law,
 * its posted bank rates, its statistics releases, its free dwellings). A field without a
 * finite published value is left out: absence is `no-data`, never zero. Fields outside the closed
 * set are refused by name.
 */
import {
  GAZETTE_FIELDS,
  TOWN_GAZETTE_VERSION,
  type GazetteField,
  type GazetteOpening,
  type TownGazette,
} from './contracts';

export function townGazetteId(townId: string, day: number): string {
  return `gazette:${townId}:${day}`;
}

export function buildTownGazette(input: {
  readonly townId: string;
  readonly day: number;
  readonly asOf: number;
  readonly published: Readonly<Partial<Record<string, number | undefined>>>;
  readonly openings: readonly GazetteOpening[];
}): TownGazette {
  for (const field of Object.keys(input.published))
    if (!(GAZETTE_FIELDS as readonly string[]).includes(field))
      throw new Error(`gazette-field-not-public:${field}`);
  if (!Number.isSafeInteger(input.day) || input.day < 0) throw new Error('gazette-day-invalid');
  const values: Partial<Record<GazetteField, number>> = {};
  for (const field of GAZETTE_FIELDS) {
    const value = input.published[field];
    if (typeof value === 'number' && Number.isFinite(value)) values[field] = value;
  }
  return {
    version: TOWN_GAZETTE_VERSION,
    gazetteId: townGazetteId(input.townId, input.day),
    townId: input.townId,
    day: input.day,
    asOf: input.asOf,
    values,
    openings: input.openings,
  };
}

/** Throws `invalid-town-gazette:<detail>`; structure only (a received gazette is re-checked). */
export function assertTownGazette(gazette: TownGazette): void {
  if (gazette === null || typeof gazette !== 'object')
    throw new Error('invalid-town-gazette:shape');
  if (gazette.version !== TOWN_GAZETTE_VERSION) throw new Error('invalid-town-gazette:version');
  if (gazette.gazetteId !== townGazetteId(gazette.townId, gazette.day))
    throw new Error('invalid-town-gazette:id');
  if (!Number.isSafeInteger(gazette.asOf) || gazette.asOf < 0)
    throw new Error('invalid-town-gazette:as-of');
  for (const [field, value] of Object.entries(gazette.values ?? {}))
    if (!(GAZETTE_FIELDS as readonly string[]).includes(field) || !Number.isFinite(value))
      throw new Error(`invalid-town-gazette:field:${field}`);
  if (!Array.isArray(gazette.openings) || gazette.openings.some((one) => !(one.open > 0)))
    throw new Error('invalid-town-gazette:openings');
}
