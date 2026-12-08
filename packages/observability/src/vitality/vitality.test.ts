import { describe, expect, test } from 'vitest';
import type { ObservationFact, ObservationFactStream } from '../society/observationFacts';
import type { VitalityInput } from './vitality';
import { computeVitalityComparison, computeVitalityReport } from './vitality';

const DAY = 86_400_000;
const TO = 30 * DAY;

function fact(partial: Record<string, unknown>, index: number): ObservationFact {
  return {
    factId: `f-${String(index).padStart(4, '0')}`,
    simulationTime: 0,
    origin: { commit: index + 1 },
    ...partial,
  } as unknown as ObservationFact;
}

function stream(facts: ObservationFact[]): ObservationFactStream {
  return {
    contract: 'observation-facts-v1',
    source: { simulationId: 'town-a', seed: 'seed-a', manifestDigest: 'digest-a' },
    window: { from: 0, to: TO },
    facts,
    untranslated: { total: 0, byEventType: {} },
  };
}

function input(overrides: Partial<VitalityInput> = {}): VitalityInput {
  const facts: ObservationFact[] = [
    // Three inside trades of one good plus one outside import: the hand-computed base.
    fact(
      {
        kind: 'trade',
        buyer: { sector: 'household', id: 'r1' },
        seller: { sector: 'household', id: 's1' },
        commodity: 'A',
        quantity: 10,
        total: 100,
        currency: 'credit',
        insideTown: true,
      },
      0,
    ),
    fact(
      {
        kind: 'trade',
        buyer: { sector: 'household', id: 'r2' },
        seller: { sector: 'household', id: 's1' },
        commodity: 'A',
        quantity: 10,
        total: 120,
        currency: 'credit',
        insideTown: true,
      },
      1,
    ),
    fact(
      {
        kind: 'trade',
        buyer: { sector: 'household', id: 'r1' },
        seller: { sector: 'household', id: 's1' },
        commodity: 'A',
        quantity: 10,
        total: 80,
        currency: 'credit',
        insideTown: true,
      },
      2,
    ),
    fact(
      {
        kind: 'trade',
        buyer: { sector: 'household', id: 'r2' },
        seller: { sector: 'outside' },
        commodity: 'A',
        quantity: 5,
        total: 50,
        currency: 'credit',
        insideTown: false,
      },
      3,
    ),
    fact({ kind: 'in-person-speech', speakerId: 'r1', recipientIds: ['r2'] }, 4),
    fact({ kind: 'in-person-speech', speakerId: 'r2', recipientIds: ['r1'] }, 5),
    fact({ kind: 'direct-message', speakerId: 'r1', recipientIds: ['r2'] }, 6),
    fact({ kind: 'movement-arrival', residentId: 'r1', toLocationId: 'square' }, 7),
    fact({ kind: 'movement-arrival', residentId: 'r2', toLocationId: 'square' }, 8),
    fact({ kind: 'movement-arrival', residentId: 'r3', toLocationId: 'clinic' }, 9),
    fact({ kind: 'movement-arrival', residentId: 'r1', toLocationId: 'home' }, 10),
    fact(
      {
        kind: 'attested-review',
        reviewId: 'review-1',
        authorId: 'r1',
        factKind: 'order',
        sourceId: 'order-1',
        hasReply: false,
      },
      11,
    ),
    fact(
      {
        kind: 'attested-review',
        reviewId: 'review-2',
        authorId: 'r2',
        factKind: 'order',
        sourceId: 'order-2',
        hasReply: true,
      },
      12,
    ),
    fact(
      {
        kind: 'proposal',
        proposalId: 'p1',
        topic: 'set-tax',
        phase: 'decided',
        outcome: 'rejected',
        forVotes: 6,
        againstVotes: 4,
        abstentions: 0,
      },
      13,
    ),
    fact(
      {
        kind: 'proposal',
        proposalId: 'p2',
        topic: 'set-tax',
        phase: 'decided',
        outcome: 'passed',
        forVotes: 10,
        againstVotes: 0,
        abstentions: 0,
      },
      14,
    ),
    fact(
      { kind: 'enterprise-lifecycle', change: 'founded', enterpriseId: 'e1', ownerIds: ['r1'] },
      15,
    ),
    fact(
      { kind: 'enterprise-lifecycle', change: 'founded', enterpriseId: 'e2', ownerIds: ['r2'] },
      16,
    ),
    fact(
      { kind: 'enterprise-lifecycle', change: 'closed', enterpriseId: 'e1', ownerIds: ['r1'] },
      17,
    ),
    fact(
      {
        kind: 'enterprise-lifecycle',
        change: 'bankrupt',
        enterpriseId: 'e2',
        ownerIds: ['r2'],
      },
      18,
    ),
    fact(
      {
        kind: 'employment-change',
        change: 'left',
        residentId: 'r4',
        enterpriseId: 'private-employment',
        employmentSector: 'private',
      },
      19,
    ),
    fact(
      {
        kind: 'employment-change',
        change: 'joined',
        residentId: 'r5',
        enterpriseId: 'public-employment',
        employmentSector: 'public',
      },
      20,
    ),
  ];
  // Only the two employment changes happen at day 15; the rest are at t=0.
  const typed = [...facts];
  typed[19] = { ...typed[19]!, simulationTime: 15 * DAY };
  typed[20] = { ...typed[20]!, simulationTime: 15 * DAY };
  return {
    source: {
      townId: 'town-a',
      seed: 'seed-a',
      manifestDigest: 'digest-a',
      simulationTime: TO,
      residentDays: 300,
    },
    window: { from: 0, to: TO },
    facts: stream(typed),
    currency: 'credit',
    population: 10,
    dayLengthMs: DAY,
    simulatedDays: 30,
    evidence: 'script',
    brain: {
      available: true,
      window: { from: 0, to: TO },
      residentDays: 300,
      wakes: { total: 300, byReason: [{ reason: 'activity-completed', count: 300 }] },
      requests: { total: 1500, rejected: 15 },
      requestsMeasured: true,
      byCategory: [
        { category: 'resident', residentDays: 300, wakes: 300, requests: 1500, measured: true },
      ],
      tokens: { prompt: 1000, completion: 500, cacheHit: 250 },
      fragmentedStepShare: 0.2,
      heuristic: 'brain-call-mix-v2 [C]',
    },
    residentDriven: { share: 0.4, totalInflow: 1000, fromResidents: 400 },
    wealth: {
      start: [
        { residentId: 'r1', netWorth: 30 },
        { residentId: 'r2', netWorth: 20 },
        { residentId: 'r3', netWorth: 10 },
        { residentId: 'r4', netWorth: 0 },
      ],
      end: [
        { residentId: 'r1', netWorth: 0 },
        { residentId: 'r2', netWorth: 10 },
        { residentId: 'r3', netWorth: 20 },
        { residentId: 'r4', netWorth: 30 },
      ],
    },
    householdMoney: {
      debits: 350,
      averageLiquidBalance: 60,
      idleBalances: [
        { residentId: 'r1', netWorth: 0 },
        { residentId: 'r2', netWorth: 10 },
        { residentId: 'r3', netWorth: 20 },
        { residentId: 'r4', netWorth: 30 },
      ],
    },
    localProduction: [{ commodity: 'A', quantity: 30 }],
    employment: {
      initial: [
        { residentId: 'r1', sector: 'public' },
        { residentId: 'r2', sector: 'public' },
        { residentId: 'r3', sector: 'private' },
        { residentId: 'r4', sector: 'private' },
        { residentId: 'r6', sector: 'private' },
        { residentId: 'r7', sector: 'private' },
      ],
    },
    residentialLocationIds: ['home'],
    ...overrides,
  };
}

/** Remove optional inputs to exercise the "not supplied" branch under exactOptionalPropertyTypes. */
function omit<T extends object>(value: T, keys: readonly (keyof T)[]): T {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

function measurement(report: ReturnType<typeof computeVitalityReport>, id: string) {
  const entry = report.indicators.find((indicator) => indicator.id === id);
  if (entry === undefined) throw new Error(`missing indicator ${id}`);
  return entry.measurement;
}

function value(report: ReturnType<typeof computeVitalityReport>, id: string): number {
  const entry = measurement(report, id);
  if (entry.status !== 'measured') throw new Error(`${id}: ${entry.status}`);
  return entry.value;
}

describe('vitality-v1 fourteen signs', () => {
  const report = computeVitalityReport(input());

  test('the report is complete, canonical and not silently zero', () => {
    expect(report.contract).toBe('vitality-v1');
    expect(report.indicators).toHaveLength(14);
    expect(report.indicators.map((entry) => entry.id)).toEqual([
      'resident-driven-share',
      'intra-town-trade-share',
      'public-employment-share',
      'enterprise-birth-death-rate',
      'household-money-velocity-and-idle-share',
      'same-good-price-dispersion',
      'import-substitution',
      'in-person-versus-direct-message',
      'place-footfall-concentration',
      'attested-reviews-and-repeat-customers',
      'political-competition',
      'inequality-and-mobility',
      'cross-seed-divergence',
      'brain-cost',
    ]);
    expect(measurement(report, 'cross-seed-divergence').status).toBe('not-applicable');
  });

  test('hand-computed values for every measured sign', () => {
    expect(value(report, 'resident-driven-share')).toBeCloseTo(0.4, 6);
    // 300 inside of 350 total trade value.
    expect(value(report, 'intra-town-trade-share')).toBeCloseTo(6 / 7, 6);
    // 75 public person-days of 180 employed: 2 public for 15 days, then 3 public for 15.
    expect(value(report, 'public-employment-share')).toBeCloseTo(75 / 180, 6);
    // 2 births / 10 people / 1 month = 20 per 100 people per month.
    expect(value(report, 'enterprise-birth-death-rate')).toBeCloseTo(20, 6);
    // (350 / 60) / 30 days.
    expect(value(report, 'household-money-velocity-and-idle-share')).toBeCloseTo(350 / 60 / 30, 6);
    // Unit prices 10, 12, 8: mean 10, variance 8/3, cv = sqrt(8/3)/10.
    expect(value(report, 'same-good-price-dispersion')).toBeCloseTo(Math.sqrt(8 / 3) / 10, 6);
    // 5 imported of 35 total quantity.
    expect(value(report, 'import-substitution')).toBeCloseTo(5 / 35, 6);
    expect(value(report, 'in-person-versus-direct-message')).toBeCloseTo(2 / 3, 6);
    // Two arrivals at square and one at clinic; the home arrival is excluded as residential.
    expect(value(report, 'place-footfall-concentration')).toBeCloseTo(5 / 9, 6);
    // 2 reviews of 4 trades; one of two buyer-seller pairs repeats.
    expect(value(report, 'attested-reviews-and-repeat-customers')).toBeCloseTo(0.5, 6);
    expect(value(report, 'political-competition')).toBeCloseTo(0.5, 6);
    // Net worth 0,10,20,30: gini = 100 / (4 * 60).
    expect(value(report, 'inequality-and-mobility')).toBeCloseTo(100 / 240, 6);
    // 1500 requests over 300 resident-days.
    expect(value(report, 'brain-cost')).toBeCloseTo(5, 6);
  });

  test('components expose the numbers behind a value and mark the heuristic [C]', () => {
    const reviews = measurement(report, 'attested-reviews-and-repeat-customers');
    expect(reviews.status).toBe('measured');
    if (reviews.status !== 'measured') return;
    expect(reviews.components).toEqual(
      expect.arrayContaining([
        { id: 'repeat-pairs', value: 1 },
        { id: 'distinct-pairs', value: 2 },
      ]),
    );
    const brain = measurement(report, 'brain-cost');
    if (brain.status !== 'measured') throw new Error('brain not measured');
    expect(
      brain.components?.some(
        (component) =>
          component.id === 'fragmented-step-share' && component.label?.includes('[C]') === true,
      ),
    ).toBe(true);
  });

  test('a short or empty window says insufficient-data instead of zero', () => {
    const emptyFacts = stream([]);
    const short = computeVitalityReport(
      omit(
        input({
          facts: emptyFacts,
          simulatedDays: 3,
          window: { from: 0, to: 3 * DAY },
          source: {
            townId: 'empty',
            seed: 'empty',
            manifestDigest: 'empty',
            simulationTime: 3 * DAY,
            residentDays: 30,
          },
        }),
        ['wealth', 'employment', 'brain', 'residentDriven', 'householdMoney', 'localProduction'],
      ),
    );
    expect(measurement(short, 'intra-town-trade-share').status).toBe('insufficient-data');
    expect(measurement(short, 'enterprise-birth-death-rate').status).toBe('insufficient-data');
    expect(measurement(short, 'household-money-velocity-and-idle-share').status).toBe(
      'insufficient-data',
    );
    expect(measurement(short, 'inequality-and-mobility').status).toBe('insufficient-data');
    expect(measurement(short, 'brain-cost').status).toBe('insufficient-data');
    expect(measurement(short, 'resident-driven-share').status).toBe('insufficient-data');
    for (const entry of short.indicators) {
      if (entry.measurement.status === 'insufficient-data')
        expect(entry.measurement.reason.length).toBeGreaterThan(0);
    }
  });

  test('import substitution needs production, not domestic resales, and velocity needs money flows', () => {
    const noProduction = computeVitalityReport(omit(input(), ['localProduction']));
    const importWithoutProduction = measurement(noProduction, 'import-substitution');
    expect(importWithoutProduction.status).toBe('insufficient-data');
    if (importWithoutProduction.status === 'insufficient-data')
      expect(importWithoutProduction.reason).toBe('local-production-quantities-not-supplied');

    // The three inside trades are resales; with an explicit empty production ledger the import
    // share is 1, not 5/35.
    const noLocalProduction = computeVitalityReport(input({ localProduction: [] }));
    expect(value(noLocalProduction, 'import-substitution')).toBeCloseTo(1, 6);

    const noMoney = computeVitalityReport(omit(input(), ['householdMoney']));
    const velocity = measurement(noMoney, 'household-money-velocity-and-idle-share');
    expect(velocity.status).toBe('insufficient-data');
    if (velocity.status === 'insufficient-data')
      expect(velocity.reason).toBe('household-money-flows-not-supplied');
  });

  test('optional reference prices and missing snapshots stay report-only branches', () => {
    const withReferences = computeVitalityReport(
      input({ externalReferencePrices: { A: 4, B: 0 } }),
    );
    const prices = measurement(withReferences, 'same-good-price-dispersion');
    expect(prices.status).toBe('measured');
    if (prices.status === 'measured')
      expect(
        prices.components?.some((component) => component.id.startsWith('distance-from-reference:')),
      ).toBe(true);

    const noPopulation = computeVitalityReport(input({ population: 0 }));
    expect(measurement(noPopulation, 'enterprise-birth-death-rate').status).toBe(
      'insufficient-data',
    );

    const noEmployment = computeVitalityReport(omit(input(), ['employment']));
    expect(measurement(noEmployment, 'public-employment-share').status).toBe('insufficient-data');

    const oneResident = computeVitalityReport(
      input({
        wealth: {
          start: [{ residentId: 'r1', netWorth: 1 }],
          end: [{ residentId: 'r1', netWorth: 1 }],
        },
      }),
    );
    expect(measurement(oneResident, 'inequality-and-mobility').status).toBe('insufficient-data');

    const noBrainUsage = computeVitalityReport(
      input({
        brain: {
          available: true,
          window: { from: 0, to: TO },
          residentDays: 300,
          wakes: { total: 0, byReason: [] },
          requests: { total: 0, rejected: 0 },
          requestsMeasured: false,
          byCategory: [],
        },
      }),
    );
    expect(measurement(noBrainUsage, 'brain-cost').status).toBe('insufficient-data');
  });

  test('a town with no traces does not report zero requests', () => {
    const noTraces = computeVitalityReport(
      input({
        brain: {
          available: false,
          reason: 'no-agent-traces',
          window: { from: 0, to: TO },
          residentDays: 300,
          wakes: { total: 0, byReason: [] },
          requests: { total: 0, rejected: 0 },
          requestsMeasured: false,
          byCategory: [
            { category: 'resident', residentDays: 300, wakes: 0, requests: 0, measured: false },
          ],
        },
      }),
    );
    const measurement = noTraces.indicators.find((entry) => entry.id === 'brain-cost');
    expect(measurement?.measurement).toEqual({
      status: 'insufficient-data',
      reason: 'no-agent-traces',
    });
  });

  test('the same input serializes byte for byte the same way', () => {
    const first = computeVitalityReport(input());
    const second = computeVitalityReport(input());
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

describe('vitality-v1 cross-seed comparison', () => {
  const first = computeVitalityReport(input());
  const second = computeVitalityReport(
    input({
      facts: stream([]),
      source: {
        townId: 'town-b',
        seed: 'seed-b',
        manifestDigest: 'digest-b',
        simulationTime: TO,
        residentDays: 300,
      },
    }),
  );

  test('sign 13 is a distance over the signs both towns measured', () => {
    const comparison = computeVitalityComparison([first, second]);
    expect(comparison.towns).toHaveLength(2);
    expect(comparison.towns.map((town) => town.seed)).toEqual(['seed-a', 'seed-b']);
    const trade = comparison.divergence.find((entry) => entry.id === 'intra-town-trade-share');
    expect(trade?.status).toBe('insufficient-data');
    expect(trade?.reason).toBe('not-measured-in-every-town');
    const brain = comparison.divergence.find((entry) => entry.id === 'brain-cost');
    expect(brain?.status).toBe('measured');
    expect(brain?.distance).toBe(0);
    const cross = comparison.divergence.find((entry) => entry.id === 'cross-seed-divergence');
    expect(cross?.status).toBe('measured');
    expect(cross?.distance).toBeGreaterThan(0);
  });

  test('comparison refuses fewer than two towns or duplicate seeds', () => {
    expect(() => computeVitalityComparison([first])).toThrow('at-least-two');
    expect(() => computeVitalityComparison([first, first])).toThrow('duplicate-seed');
  });
});

describe('vitality-v1 edges', () => {
  const town = (
    seed: string,
    facts: ObservationFact[],
    extra: Record<string, unknown> = {},
    overrides: Partial<VitalityInput> = {},
  ) =>
    computeVitalityReport(
      omit(
        input({
          ...overrides,
          facts: stream(facts),
          source: {
            townId: `town-${seed}`,
            seed,
            manifestDigest: `digest-${seed}`,
            simulationTime: TO,
            residentDays: 300,
            ...extra,
          },
        }),
        ['wealth', 'employment', 'brain', 'residentDriven', 'householdMoney', 'localProduction'],
      ),
    );

  test('political competition counts each decided proposal once, by its last decision', () => {
    const proposal = (
      proposalId: string,
      outcome: string,
      counts: Record<string, number>,
      index: number,
    ) => fact({ kind: 'proposal', proposalId, phase: 'decided', outcome, ...counts }, index);
    const report = town('politics', [
      fact({ kind: 'proposal', proposalId: 'p0', phase: 'opened', topic: 'tax' }, 0),
      proposal('p1', 'passed', { forVotes: 3, againstVotes: 1, abstentions: 1 }, 1),
      proposal('p1', 'executed', { forVotes: 3, againstVotes: 1 }, 2),
      proposal('p2', 'rejected', { forVotes: 0, againstVotes: 2 }, 3),
      proposal('p3', 'lapsed', {}, 4),
    ]);
    expect(value(report, 'political-competition')).toBeCloseTo(1 / 3, 6);
    const none = town('quiet', [
      fact({ kind: 'proposal', proposalId: 'p0', phase: 'opened', topic: 'tax' }, 0),
    ]);
    expect(measurement(none, 'political-competition')).toMatchObject({
      status: 'insufficient-data',
      reason: 'no-decided-proposal',
    });
  });

  test('two short towns with nothing comparable report no cross-seed distance', () => {
    const short = { simulatedDays: 3, window: { from: 0, to: 3 * DAY } };
    const comparison = computeVitalityComparison([
      town(
        'a',
        [],
        { definitionId: 'county-2024', definitionDigest: 'd1', sourceRevision: 'r1' },
        short,
      ),
      town('b', [], {}, short),
    ]);
    expect(comparison.definition).toEqual({
      definitionId: 'county-2024',
      definitionDigest: 'd1',
      sourceRevision: 'r1',
    });
    const cross = comparison.divergence.find((entry) => entry.id === 'cross-seed-divergence');
    expect(cross).toMatchObject({
      status: 'insufficient-data',
      reason: 'no-comparable-indicator-across-seeds',
    });
    expect(cross?.distance).toBeUndefined();
  });
});
