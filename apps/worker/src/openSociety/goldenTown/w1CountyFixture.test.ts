import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseEnterprisePnlView,
  parseHouseholdLedgerView,
  parseObservationFactStreamV2,
  parseSocietyObservationDocument,
} from '@aivilization/observability';
import { describe, expect, test } from 'vitest';
import { countyFactsFixture, countyObservationFixture, countyW1Fixture } from './w1CountyFixture';

const at = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const json = (path: string): unknown => JSON.parse(at(path)) as unknown;

describe('W1 county fixture', () => {
  test('the facts and observation documents satisfy their published contracts', () => {
    expect(() => parseObservationFactStreamV2(countyFactsFixture())).not.toThrow();
    expect(() => parseSocietyObservationDocument(countyObservationFixture())).not.toThrow();
    const w1 = countyW1Fixture();
    for (const statement of w1.enterprisePnl)
      expect(() => parseEnterprisePnlView(statement)).not.toThrow();
    for (const ledger of w1.householdLedger)
      expect(() => parseHouseholdLedgerView(ledger)).not.toThrow();
  });

  test('the generator is deterministic and describes two chains and twelve people', () => {
    expect(JSON.stringify(countyFactsFixture())).toBe(JSON.stringify(countyFactsFixture()));
    expect(JSON.stringify(countyObservationFixture())).toBe(
      JSON.stringify(countyObservationFixture()),
    );
    const document = countyObservationFixture();
    expect(document.overview.population.residents).toBe(12);
    expect(document.residents).toHaveLength(12);
    expect(countyW1Fixture().chains.map((chain) => chain.id)).toEqual([
      'field-to-noodle',
      'forest-to-house',
    ]);
    expect(countyW1Fixture().importSubstitution[0]?.windows.at(-1)?.importShare).toBeLessThan(
      countyW1Fixture().importSubstitution[0]?.windows[0]?.importShare ?? 1,
    );
  });

  test('the committed fixture files are exactly what the generator writes', () => {
    expect(json('../../../../web/test/fixtures/w1-county-observation-v1.json')).toEqual(
      countyObservationFixture(),
    );
    expect(json('../../../../../specs/data/w1-county/observation-facts-v2.json')).toEqual(
      countyFactsFixture(),
    );
    expect(json('../../../../../specs/data/w1-county/w1-county-extension.json')).toEqual(
      countyW1Fixture(),
    );
  });
});
