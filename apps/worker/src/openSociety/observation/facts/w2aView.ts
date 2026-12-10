/**
 * Fold the W2a facts (plus the v1/v2 facts they sit beside) into the viewer's
 * `society-observation-v1.w2a` section and the observer-only metrics.
 *
 * The arithmetic is presentation: counts, sums, one share per card with both inputs printed next
 * to it. A value that was never recorded is absent or `null` with a reason, never a fabricated
 * zero. The environment card keeps the raw physical readings; no card combines them into a score
 * or a ranking (AGENTS.md §3, RFC §6).
 *
 * A town with no W2a fact yields `undefined`, so the viewer hides the W2a tabs rather than drawing
 * zeroes for a mechanism the town never turned on.
 */
import {
  OBSERVATION_FACT_KINDS_V3,
  type EnterprisePnlView,
  type HouseholdLedgerView,
  type ObservationFactV3,
  type SocietyBrainLayer,
  type SocietyPlaceObservation,
  type SocietyW2aBuiltStock,
  type SocietyW2aEnvironmentReading,
  type SocietyW2aDistrictFlow,
  type SocietyW2aLayer,
  type SocietyW2aMetrics,
  type SocietyW2aPopulation,
  type SocietyW2aUtility,
  type SocietyW2aVisitorFlow,
  type SocietyW2aWasteFlow,
} from '@aivilization/observability';

export type W2aEnterpriseSnapshot = {
  readonly enterpriseId: string;
  readonly employeeIds?: readonly string[];
};

export type BuildW2aLayerInput = {
  readonly facts: readonly ObservationFactV3[];
  readonly window: { readonly from: number; readonly to: number };
  readonly dayLengthMs: number;
  readonly places?: readonly SocietyPlaceObservation[];
  readonly enterprises?: readonly W2aEnterpriseSnapshot[];
  readonly brains?: SocietyBrainLayer;
  /** A comparison run with `interrupt-filter-v1` off; absent when no comparison exists. */
  readonly filterOffBrains?: SocietyBrainLayer;
  /** Stage assignments from the town definition/fixture; live towns may have none. */
  readonly population?: readonly {
    readonly residentId: string;
    readonly stage: string;
    readonly category: 'resident' | 'visitor';
    /** A child with no brain and a light-brained visitor are not full-brain days. */
    readonly brain?: 'none' | 'light' | 'full';
  }[];
  readonly pnlByEnterprise?: Readonly<Record<string, EnterprisePnlView>>;
  readonly householdLedgers?: readonly HouseholdLedgerView[];
};

const W2A_KINDS: ReadonlySet<string> = new Set(OBSERVATION_FACT_KINDS_V3);
const THIRD_PLACE_KINDS = new Set([
  'commerce',
  'social',
  'leisure',
  'food',
  'entertainment',
  'third-place',
  'teahouse',
  'inn',
]);

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? round(numerator / denominator) : null;
}

function isW2aKind(kind: string): boolean {
  return W2A_KINDS.has(kind);
}

function districtsOf(
  places: readonly SocietyPlaceObservation[] | undefined,
): SocietyW2aDistrictFlow[] {
  if (places === undefined) return [];
  return places
    .map((place) => ({
      locationId: place.locationId,
      ...(place.displayName === undefined ? {} : { displayName: place.displayName }),
      kind: place.kind,
      arrivals: place.traffic.reduce((total, point) => total + point.arrivals, 0),
      present: place.present,
      thirdPlace: THIRD_PLACE_KINDS.has(place.kind),
    }))
    .sort((left, right) => left.locationId.localeCompare(right.locationId));
}

function builtStockOf(facts: readonly ObservationFactV3[]): SocietyW2aBuiltStock[] {
  const rows = new Map<
    string,
    {
      buildingId: string;
      parcelId: string;
      use?: string;
      areaM2?: number;
      condition?: number;
      floors?: number;
      changes: SocietyW2aBuiltStock['changes'][number][];
    }
  >();
  for (const fact of facts) {
    if (fact.kind !== 'built-stock') continue;
    const row = rows.get(fact.buildingId) ?? {
      buildingId: fact.buildingId,
      parcelId: fact.parcelId,
      changes: [],
    };
    if (fact.use !== undefined) row.use = fact.use;
    if (fact.areaM2 !== undefined) row.areaM2 = fact.areaM2;
    if (fact.condition !== undefined) row.condition = fact.condition;
    if (fact.floors !== undefined) row.floors = fact.floors;
    if (!row.changes.includes(fact.change)) row.changes.push(fact.change);
    rows.set(fact.buildingId, row);
  }
  return [...rows.values()]
    .map((row) => ({
      ...row,
      changes: [...row.changes],
    }))
    .sort((left, right) => left.buildingId.localeCompare(right.buildingId));
}

function populationOf(
  facts: readonly ObservationFactV3[],
  input: BuildW2aLayerInput['population'],
): SocietyW2aPopulation {
  const stages = new Map<string, number>();
  if (input !== undefined) {
    for (const person of input) stages.set(person.stage, (stages.get(person.stage) ?? 0) + 1);
  }
  const flows = {
    born: 0,
    brainThresholds: 0,
    retired: 0,
    pregnancies: 0,
    guardianships: 0,
    inheritancesInCustody: 0,
  };
  for (const fact of facts) {
    if (fact.kind !== 'life-course') continue;
    switch (fact.change) {
      case 'born':
        flows.born += 1;
        break;
      case 'brain-threshold':
        flows.brainThresholds += 1;
        break;
      case 'retired':
        flows.retired += 1;
        break;
      case 'pregnancy-started':
        flows.pregnancies += 1;
        break;
      case 'guardianship-established':
        flows.guardianships += 1;
        break;
      case 'guardianship-custody':
        flows.inheritancesInCustody += 1;
        break;
      default:
        break;
    }
  }
  return {
    stages: [...stages.entries()]
      .map(([stage, count]) => ({ stage, count }))
      .sort((left, right) => left.stage.localeCompare(right.stage)),
    flows,
  };
}

function utilitiesOf(facts: readonly ObservationFactV3[]): SocietyW2aUtility[] {
  const rows = new Map<
    string,
    {
      connectionId: string;
      carrier?: string;
      mode?: string;
      quantity: number;
      billed: number;
      rationed: number;
      ruleId?: string;
    }
  >();
  for (const fact of facts) {
    if (fact.kind !== 'network') continue;
    const row = rows.get(fact.connectionId) ?? {
      connectionId: fact.connectionId,
      quantity: 0,
      billed: 0,
      rationed: 0,
    };
    if (fact.carrier !== undefined) row.carrier = fact.carrier;
    if (fact.mode !== undefined) row.mode = fact.mode;
    if (fact.ruleId !== undefined) row.ruleId = fact.ruleId;
    if (fact.change === 'billed') {
      row.quantity += fact.quantity ?? 0;
      row.billed += fact.amount ?? 0;
    }
    if (fact.change === 'rationed') row.rationed += 1;
    rows.set(fact.connectionId, row);
  }
  return [...rows.values()].sort((left, right) =>
    left.connectionId.localeCompare(right.connectionId),
  );
}

function environmentOf(facts: readonly ObservationFactV3[]): {
  readonly readings: SocietyW2aEnvironmentReading[];
  readonly waste: SocietyW2aWasteFlow[];
} {
  const readings = new Map<
    string,
    {
      locationId: string;
      pollution?: number;
      noise?: number;
      wastePile?: number;
      exposures: number;
    }
  >();
  const waste = new Map<string, { locationId: string; collected: number; processed: number }>();
  for (const fact of facts) {
    if (fact.kind === 'environment-field') {
      const row = readings.get(fact.locationId) ?? { locationId: fact.locationId, exposures: 0 };
      if (fact.fieldKind === 'pollution') row.pollution = fact.reading;
      if (fact.fieldKind === 'noise') row.noise = fact.reading;
      if (fact.fieldKind === 'waste-pile') row.wastePile = fact.reading;
      if (fact.exposedResidentId !== undefined) row.exposures += 1;
      readings.set(fact.locationId, row);
    } else if (fact.kind === 'waste') {
      const row = waste.get(fact.locationId) ?? {
        locationId: fact.locationId,
        collected: 0,
        processed: 0,
      };
      if (fact.change === 'collected') row.collected += fact.quantity ?? 0;
      else row.processed += fact.quantity ?? 0;
      waste.set(fact.locationId, row);
    }
  }
  return {
    readings: [...readings.values()].sort((left, right) =>
      left.locationId.localeCompare(right.locationId),
    ),
    waste: [...waste.values()].sort((left, right) =>
      left.locationId.localeCompare(right.locationId),
    ),
  };
}

function visitorsOf(facts: readonly ObservationFactV3[]): SocietyW2aVisitorFlow[] {
  const rows = new Map<
    string,
    {
      visitorId: string;
      arrived: boolean;
      departed: boolean;
      leftover?: number;
      trades: number;
      spending: number;
    }
  >();
  for (const fact of facts) {
    if (fact.kind === 'visitor') {
      const row = rows.get(fact.visitorId) ?? {
        visitorId: fact.visitorId,
        arrived: false,
        departed: false,
        trades: 0,
        spending: 0,
      };
      if (fact.change === 'arrived') row.arrived = true;
      if (fact.change === 'departed') row.departed = true;
      if (fact.leftover !== undefined) row.leftover = fact.leftover;
      rows.set(fact.visitorId, row);
    }
  }
  for (const fact of facts) {
    if (fact.kind !== 'trade') continue;
    const visitorId =
      fact.buyer.id !== undefined && rows.has(fact.buyer.id)
        ? fact.buyer.id
        : fact.seller.id !== undefined && rows.has(fact.seller.id)
          ? fact.seller.id
          : undefined;
    if (visitorId === undefined) continue;
    const row = rows.get(visitorId)!;
    row.trades += 1;
    row.spending += fact.total;
  }
  return [...rows.values()].sort((left, right) => left.visitorId.localeCompare(right.visitorId));
}

const DAILY_DOMAINS = ['sleep', 'work', 'chores', 'shopping', 'leisure', 'other'] as const;
type DailyDomain = (typeof DAILY_DOMAINS)[number];

function domainOfStage(
  stage: string,
  locationId: string | undefined,
  thirdPlaces: ReadonlySet<string>,
): DailyDomain {
  const thirdPlace = locationId !== undefined && thirdPlaces.has(locationId);
  if (stage === 'sleeping') return 'sleep';
  if (stage === 'working' || stage === 'producing' || stage === 'delivering') return 'work';
  if (
    thirdPlace &&
    (stage === 'idle' || stage === 'eating' || stage === 'trading' || stage === 'studying')
  )
    return 'leisure';
  if (stage === 'fetching' || stage === 'eating') return 'chores';
  if (stage === 'trading') return 'shopping';
  return 'other';
}

function dailyDomainsOf(
  facts: readonly ObservationFactV3[],
  window: { readonly from: number; readonly to: number },
  places: readonly SocietyPlaceObservation[] | undefined,
): SocietyW2aMetrics['sixSource']['dailyDomains'] {
  const thirdPlaces = new Set(
    (places ?? [])
      .filter((place) => THIRD_PLACE_KINDS.has(place.kind))
      .map((place) => place.locationId),
  );
  const byResident = new Map<string, { stage: string; since: number; locationId?: string }[]>();
  for (const fact of facts) {
    if (fact.kind !== 'activity-stage') continue;
    const rows = byResident.get(fact.residentId) ?? [];
    rows.push({
      stage: fact.stage,
      since: fact.since,
      ...(fact.locationId === undefined ? {} : { locationId: fact.locationId }),
    });
    byResident.set(fact.residentId, rows);
  }
  const totals = new Map<DailyDomain, number>(DAILY_DOMAINS.map((domain) => [domain, 0]));
  for (const rows of byResident.values()) {
    rows.sort((left, right) => left.since - right.since);
    for (const [index, row] of rows.entries()) {
      const start = Math.max(row.since, window.from);
      const end = Math.min(rows[index + 1]?.since ?? window.to, window.to);
      if (end <= start) continue;
      const domain = domainOfStage(row.stage, row.locationId, thirdPlaces);
      totals.set(domain, (totals.get(domain) ?? 0) + (end - start));
    }
  }
  const totalMs = [...totals.values()].reduce((total, value) => total + value, 0);
  return {
    totalMs,
    domains: DAILY_DOMAINS.map((domain) => {
      const ms = totals.get(domain) ?? 0;
      return { domain, ms, share: totalMs > 0 ? round(ms / totalMs) : 0 };
    }),
  };
}

function incomeStructureOf(
  ledgers: readonly HouseholdLedgerView[] | undefined,
): SocietyW2aMetrics['sixSource']['valueComposition']['income'] {
  if (ledgers === undefined || ledgers.length === 0) return null;
  let wages = 0;
  let businessIncome = 0;
  let transfers = 0;
  let property = 0;
  for (const ledger of ledgers) {
    for (const line of ledger.income) {
      if (line.category === 'wages') wages += line.amount;
      else if (line.category === 'business-income') businessIncome += line.amount;
      else if (line.category === 'interest') property += line.amount;
      else if (
        line.category === 'grant' ||
        line.category === 'remittance' ||
        line.category === 'transfer'
      )
        transfers += line.amount;
    }
  }
  const total = wages + businessIncome + transfers + property;
  return { wages, businessIncome, transfers, property, total };
}

function savingRateOf(ledgers: readonly HouseholdLedgerView[] | undefined): number | null {
  if (ledgers === undefined || ledgers.length === 0) return null;
  let income = 0;
  let expense = 0;
  for (const ledger of ledgers) {
    income += ledger.income.reduce((total, line) => total + line.amount, 0);
    expense += ledger.expense.reduce((total, line) => total + line.amount, 0);
  }
  return income > 0 ? round((income - expense) / income) : null;
}

function intermediateInputRateOf(
  pnl: Readonly<Record<string, EnterprisePnlView>> | undefined,
): number | null {
  if (pnl === undefined) return null;
  let revenue = 0;
  let input = 0;
  for (const statement of Object.values(pnl)) {
    revenue += statement.revenue;
    input += statement.inputCost.reduce((total, line) => total + line.amount, 0);
  }
  return revenue > 0 ? round(input / revenue) : null;
}

function metricsOf(
  input: BuildW2aLayerInput,
  facts: readonly ObservationFactV3[],
): SocietyW2aMetrics {
  const window = input.window;
  const days =
    input.dayLengthMs > 0 ? Math.max(0, (window.to - window.from) / input.dayLengthMs) : 0;
  const enterprises = input.enterprises ?? [];
  const wakesByResident = new Map(
    (input.brains?.perResident ?? []).map((row) => [row.residentId, row.wakes]),
  );
  const organisationScale = enterprises
    .map((enterprise) => {
      const employees = enterprise.employeeIds ?? [];
      const employeeWakes = employees.reduce(
        (total, employeeId) => total + (wakesByResident.get(employeeId) ?? 0),
        0,
      );
      const wakesPerEmployeeDay =
        employees.length > 0 && days > 0 ? round(employeeWakes / employees.length / days) : null;
      return {
        enterpriseId: enterprise.enterpriseId,
        employeeCount: employees.length,
        wakesPerEmployeeDay,
      };
    })
    .sort((left, right) => left.enterpriseId.localeCompare(right.enterpriseId));

  let newAreaM2 = 0;
  let renovatedAreaM2 = 0;
  for (const fact of facts) {
    if (fact.kind !== 'built-stock' || fact.areaM2 === undefined) continue;
    if (fact.change === 'completed') newAreaM2 += fact.areaM2;
    if (fact.change === 'renovated' || fact.change === 'added-floor')
      renovatedAreaM2 += fact.areaM2;
  }
  const newEnterprises = facts.filter(
    (fact) => fact.kind === 'enterprise-lifecycle' && fact.change === 'founded',
  ).length;
  const births = facts.filter(
    (fact) => fact.kind === 'life-course' && fact.change === 'born',
  ).length;
  const brainThresholds = facts.filter(
    (fact) => fact.kind === 'life-course' && fact.change === 'brain-threshold',
  ).length;

  const communications = facts.filter(
    (fact) => fact.kind === 'in-person-speech' || fact.kind === 'direct-message',
  ).length;
  const actions = facts.filter(
    (fact) =>
      fact.kind === 'trade' ||
      fact.kind === 'employment-change' ||
      fact.kind === 'enterprise-lifecycle' ||
      fact.kind === 'proposal' ||
      fact.kind === 'vote' ||
      fact.kind === 'charter' ||
      fact.kind === 'directive' ||
      fact.kind === 'built-stock',
  ).length;

  const interruptWakes = facts.filter(
    (fact) => fact.kind === 'interrupt' && fact.change === 'woken',
  ).length;
  const totalWakes = input.brains?.wakes.total ?? null;
  const totalWakesWithoutFilter = input.filterOffBrains?.wakes.total ?? null;
  const interruptWakesWithoutFilter = input.filterOffBrains?.wakes.byReason.find(
    (row) => row.reason === 'interrupt',
  )?.count;

  const fullResidentIds = (input.population ?? []).filter(
    (person) =>
      person.category === 'resident' && (person.brain === undefined || person.brain === 'full'),
  ).length;
  const fullResidentDays = fullResidentIds > 0 ? round(fullResidentIds * days) : null;
  const wakes = input.brains?.wakes.total ?? null;

  return {
    organicMaturity: {
      newAreaM2: round(newAreaM2),
      renovatedAreaM2: round(renovatedAreaM2),
      newEnterprises,
      births,
      brainThresholds,
      organisationScale,
    },
    sixSource: {
      talkAction: {
        communications,
        actions,
        ratio: ratio(communications, actions),
      },
      interrupt: {
        interruptWakes,
        totalWakes,
        share: totalWakes !== null ? ratio(interruptWakes, totalWakes) : null,
        shareWithoutFilter:
          totalWakesWithoutFilter !== null && totalWakesWithoutFilter > 0
            ? ratio(interruptWakesWithoutFilter ?? 0, totalWakesWithoutFilter)
            : null,
      },
      wakesPerFullResidentDay: {
        wakes,
        fullResidentDays,
        value:
          wakes !== null && fullResidentDays !== null && fullResidentDays > 0
            ? round(wakes / fullResidentDays)
            : null,
        visitorsExcluded: true,
      },
      valueComposition: {
        intermediateInputRate: intermediateInputRateOf(input.pnlByEnterprise),
        householdSavingRate: savingRateOf(input.householdLedgers),
        income: incomeStructureOf(input.householdLedgers),
      },
      dailyDomains: dailyDomainsOf(facts, window, input.places),
    },
  };
}

/** Build the W2a layer; `undefined` means the town recorded no W2a fact, so the viewer hides it. */
export function buildW2aLayer(input: BuildW2aLayerInput): SocietyW2aLayer | undefined {
  const facts = input.facts;
  if (!facts.some((fact) => isW2aKind(fact.kind))) return undefined;
  const environment = environmentOf(facts);
  return {
    version: 'society-w2a-v1',
    districts: districtsOf(input.places),
    builtStock: builtStockOf(facts),
    population: populationOf(facts, input.population),
    utilities: utilitiesOf(facts),
    environment: environment.readings,
    waste: environment.waste,
    visitors: visitorsOf(facts),
    metrics: metricsOf(input, facts),
  };
}
