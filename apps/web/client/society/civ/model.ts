/**
 * The multi-town view's read model (W5 block Ⅱ, RFC W5 §5): `civilization-observatory-v1` JSON
 * from `GET /api/civ/observe`, rearranged into one comparison row per town and day. It only
 * relabels what the observatory read; absence stays `no-data`, never zero.
 */
export type CivLamp = 'ok' | 'fail' | 'no-data';

type Flows = { readonly settle: number; readonly sojourn: number; readonly returning: number };

export type CivObservationDocument = {
  readonly version: 'civilization-observatory-v1';
  readonly towns: readonly {
    readonly townId: string;
    readonly population: number;
    readonly m0Cents: { readonly initial: number; readonly final: number };
    readonly days: readonly {
      readonly day: number;
      readonly gazette: Readonly<Record<string, number>> | 'no-data';
      readonly arrivals: Flows;
      readonly departures: Flows;
      readonly turnedBack: number;
    }[];
  }[];
  readonly lamps: Readonly<Record<string, CivLamp>>;
};

export type CivComparisonRow = {
  readonly townId: string;
  readonly day: number;
  readonly population: number | 'no-data';
  readonly medianWage: number | 'no-data';
  readonly cpi: number | 'no-data';
  readonly personalTaxBps: number | 'no-data';
  readonly depositRateBps: number | 'no-data';
  /** Arrivals minus departures, settlers and sojourners apart. */
  readonly netSettle: number;
  readonly netSojourn: number;
  readonly turnedBack: number;
};

const field = (
  gazette: Readonly<Record<string, number>> | 'no-data',
  name: string,
  scale = 1,
): number | 'no-data' =>
  gazette === 'no-data' || gazette[name] === undefined ? 'no-data' : gazette[name] / scale;

export function isCivObservationDocument(value: unknown): value is CivObservationDocument {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { version?: unknown }).version === 'civilization-observatory-v1'
  );
}

/** One row per town and day, days ascending, towns in the observatory's order. */
export function civComparisonRows(document: CivObservationDocument): CivComparisonRow[] {
  return document.towns
    .flatMap((town) =>
      town.days.map((day) => ({
        townId: town.townId,
        day: day.day,
        population: field(day.gazette, 'population'),
        medianWage: field(day.gazette, 'medianWageCents', 100),
        cpi: field(day.gazette, 'cpiIndex'),
        personalTaxBps: field(day.gazette, 'personalTaxScale'),
        depositRateBps: field(day.gazette, 'postedDepositRateBps'),
        netSettle: day.arrivals.settle - day.departures.settle,
        netSojourn: day.arrivals.sojourn - day.departures.sojourn,
        turnedBack: day.turnedBack,
      })),
    )
    .sort((a, b) => a.day - b.day);
}
