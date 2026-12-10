import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseObservationFactStreamV3 } from '@aivilization/observability';
import { W2A_EVENT_TYPES } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import {
  w2aCountyFactsFixture,
  w2aCountyLayerFixture,
  w2aCountyObservationFixture,
  w2aScriptedEvents,
} from './w2aCountyFixture';
import { translateW2aEvent } from './v3';

describe('W2a 24-person scripted event set', () => {
  test('names every frozen W2a event type and translates all of them', () => {
    const types = w2aScriptedEvents().map((event) => event.type);
    // Two reveal timings are recorded separately, so the scripted set has one extra event.
    expect(new Set(types).size).toBe(W2A_EVENT_TYPES.length);
    expect([...new Set(types)].sort()).toEqual([...W2A_EVENT_TYPES].sort());
    let untranslated = 0;
    for (const event of w2aScriptedEvents()) {
      const result = translateW2aEvent({
        type: event.type,
        payload: event.payload,
        at: event.at,
        eventIndex: 0,
      });
      expect(result.recognized, event.type).toBe(true);
      if (result.untranslated === true) untranslated += 1;
    }
    expect(untranslated).toBe(0);
  });

  test('the v3 stream is contract-valid, ordered and claims zero untranslated events', () => {
    const stream = w2aCountyFactsFixture();
    expect(() => parseObservationFactStreamV3(stream)).not.toThrow();
    expect(stream.untranslated.total).toBe(0);
    expect(stream.contract).toBe('observation-facts-v3');
    expect(stream.source.definitionId).toBe('county-town-2024-v2');
  });

  test('the fixture is deterministic and describes the 24-person county', () => {
    expect(JSON.stringify(w2aCountyObservationFixture())).toBe(
      JSON.stringify(w2aCountyObservationFixture()),
    );
    const document = w2aCountyObservationFixture();
    expect(document.overview.population.residents).toBe(22);
    expect(document.overview.population.visitors).toBe(2);
    expect(document.residents).toHaveLength(24);
    expect(document.version.facts).toBe('observation-facts-v3');
  });
});

describe('unknown W2a shapes are counted, never dropped', () => {
  test('an event outside the W2a vocabulary is not silently recognized', () => {
    const result = translateW2aEvent({
      type: 'SomethingLaterAdded',
      payload: {},
      at: 0,
      eventIndex: 0,
    });
    expect(result).toEqual({ recognized: false, facts: [] });
  });

  test('a W2a event whose payload cannot support its fact says so', () => {
    const result = translateW2aEvent({
      type: 'AttributeRevealed',
      payload: { batchId: 'b', commodity: 'noodles' },
      at: 0,
      eventIndex: 0,
    });
    expect(result.recognized).toBe(true);
    expect(result.untranslated).toBe(true);
    expect(result.facts).toEqual([]);
  });
});

describe('hand-computed W2a metrics', () => {
  const layer = w2aCountyLayerFixture();

  test('organic maturity: new/renovated area and the population numerator', () => {
    expect(layer.metrics.organicMaturity.newAreaM2).toBe(120);
    expect(layer.metrics.organicMaturity.renovatedAreaM2).toBe(80);
    expect(layer.metrics.organicMaturity.newEnterprises).toBe(2);
    expect(layer.metrics.organicMaturity.births).toBe(1);
    expect(layer.metrics.organicMaturity.brainThresholds).toBe(1);
  });

  test('organisation scale is wakes per employee-day, not per wake', () => {
    expect(layer.metrics.organicMaturity.organisationScale).toEqual([
      { enterpriseId: 'e-inn', employeeCount: 0, wakesPerEmployeeDay: null },
      { enterpriseId: 'e-noodle', employeeCount: 2, wakesPerEmployeeDay: 3 },
      { enterpriseId: 'e-tea', employeeCount: 1, wakesPerEmployeeDay: 3 },
    ]);
  });

  test('six-source five: talk/action, interrupt share, wakes per full resident-day', () => {
    expect(layer.metrics.sixSource.talkAction).toEqual({
      communications: 6,
      actions: 14,
      ratio: 0.428571,
    });
    expect(layer.metrics.sixSource.interrupt).toEqual({
      interruptWakes: 1,
      totalWakes: 8,
      share: 0.125,
      shareWithoutFilter: 0.5,
    });
    expect(layer.metrics.sixSource.wakesPerFullResidentDay).toEqual({
      wakes: 8,
      fullResidentDays: 18,
      value: 0.444444,
      visitorsExcluded: true,
    });
  });

  test('six-source five: value composition and the four income kinds', () => {
    expect(layer.metrics.sixSource.valueComposition).toEqual({
      intermediateInputRate: 0.6,
      householdSavingRate: 0.25,
      income: {
        wages: 520,
        businessIncome: 200,
        transfers: 200,
        property: 80,
        total: 1000,
      },
    });
  });

  test('six-source five: the six daily domains add to exactly one simulated day', () => {
    const daily = layer.metrics.sixSource.dailyDomains;
    expect(daily.totalMs).toBe(24 * 3_600_000);
    expect(Object.fromEntries(daily.domains.map((row) => [row.domain, row.share]))).toEqual({
      sleep: 0.333333,
      work: 0.25,
      chores: 0.083333,
      shopping: 0.041667,
      leisure: 0.125,
      other: 0.166667,
    });
    expect(daily.domains.reduce((total, row) => total + row.ms, 0)).toBe(24 * 3_600_000);
  });

  test('the six cards fold exactly the recorded facts', () => {
    expect(layer.districts).toHaveLength(14);
    expect(
      layer.districts.find((district) => district.locationId === 'tea-house')?.thirdPlace,
    ).toBe(true);
    expect(layer.builtStock.map((row) => row.buildingId)).toEqual(['b-noodle', 'b-old', 'b-tea']);
    expect(layer.population.stages).toEqual([
      { stage: 'adolescent', count: 2 },
      { stage: 'adult', count: 14 },
      { stage: 'child', count: 3 },
      { stage: 'elder', count: 2 },
      { stage: 'unborn', count: 1 },
    ]);
    expect(layer.population.flows).toEqual({
      born: 1,
      brainThresholds: 1,
      retired: 1,
      pregnancies: 1,
      guardianships: 1,
      inheritancesInCustody: 1,
    });
    expect(layer.utilities).toEqual([
      {
        connectionId: 'conn-chen-water-meter',
        carrier: 'water',
        mode: 'metered',
        quantity: 3,
        billed: 12,
        rationed: 0,
      },
      {
        connectionId: 'conn-zhou-electric-flat',
        carrier: 'electricity',
        mode: 'flat-rate',
        quantity: 0,
        billed: 0,
        rationed: 1,
        ruleId: 'ration-electricity-peak',
      },
    ]);
    expect(layer.environment).toEqual([{ locationId: 'near-market', noise: 2, exposures: 1 }]);
    expect(layer.waste).toEqual([{ locationId: 'market', collected: 2, processed: 0 }]);
    expect(layer.visitors).toEqual([
      {
        visitorId: 'v-traveler-a',
        arrived: true,
        departed: false,
        trades: 1,
        spending: 30,
      },
      {
        visitorId: 'v-traveler-b',
        arrived: false,
        departed: true,
        leftover: 20,
        trades: 0,
        spending: 0,
      },
    ]);
  });

  test('the committed fixture file is exactly what the generator writes', () => {
    const committed = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL(
            '../../../../../web/test/fixtures/w2a-county-observation-v1.json',
            import.meta.url,
          ),
        ),
        'utf8',
      ),
    ) as unknown;
    expect(committed).toEqual(w2aCountyObservationFixture());
  });
});
