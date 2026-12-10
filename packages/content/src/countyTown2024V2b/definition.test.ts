import { describe, expect, test } from 'vitest';
import { assertTownDefinition, W2B_INFORMATION_CLAUSE_KEYS } from '@aivilization/world';
import { countyTownV2DefinitionFor } from '../countyTown2024V2';
import {
  COUNTY_TOWN_2024_V2B_DEFINITION,
  COUNTY_V2B_WOODLOT_PARCEL,
  countyTownV2bDefinitionFor,
} from './definition';

describe('county-town-2024-v2b', () => {
  test('is a valid definition carrying every W2b clause on top of county-v2', () => {
    const v2b = COUNTY_TOWN_2024_V2B_DEFINITION;
    expect(() => assertTownDefinition(v2b)).not.toThrow();
    expect(v2b.id).toBe('county-town-2024-v2b');
    const w2b = v2b.w2b!;
    for (const key of [
      'statistics',
      'hazard',
      'loss',
      'insurance',
      'adjudication',
      'researchTrials',
      'craftMastery',
      'knowledgeTransfer',
      'regeneratingStock',
      'naturalStock',
      'meteredAccess',
      'information',
      'commerce',
    ] as const)
      expect(w2b[key], key).toBeDefined();
    expect(Object.keys(w2b.information!).sort()).toEqual([...W2B_INFORMATION_CLAUSE_KEYS].sort());
    expect(w2b.commerce?.customVenue?.version).toBe('custom-venue-v1');
    expect(w2b.commerce?.bundles?.version).toBe('bundles-v1');
    // The v2 town underneath is unchanged apart from the added parcel and scrap good.
    const v2 = countyTownV2DefinitionFor(150);
    expect(v2b.w2).toEqual(v2.w2);
    expect(v2b.founding).toEqual(v2.founding);
    expect(v2b.w1?.land?.parcels.map((parcel) => parcel.parcelId)).toContain(
      COUNTY_V2B_WOODLOT_PARCEL,
    );
  });

  test('marks about 8% of households as newcomers whose books hold only their household', () => {
    const clause = COUNTY_TOWN_2024_V2B_DEFINITION.w2b!.information!['contact-book-v1'] as {
      newcomerHouseholdIds: string[];
      newcomerResidentIds: string[];
      openingRelations: { a: string; b: string }[];
      newcomerCohortBps: number;
    };
    expect(clause.newcomerCohortBps).toBe(800);
    expect(clause.newcomerHouseholdIds.length).toBeGreaterThan(0);
    const newcomers = new Set(clause.newcomerResidentIds);
    for (const relation of clause.openingRelations) {
      expect(newcomers.has(relation.a)).toBe(false);
      expect(newcomers.has(relation.b)).toBe(false);
    }
    expect(clause.openingRelations.length).toBeGreaterThan(0);
    // Deterministic: the same size and seed give the same cohort.
    expect(countyTownV2bDefinitionFor(150).w2b).toEqual(COUNTY_TOWN_2024_V2B_DEFINITION.w2b);
  });

  test('the control arm differs only by the contact book and introductions', () => {
    const control = countyTownV2bDefinitionFor(150, undefined, { contactBook: false });
    expect(() => assertTownDefinition(control)).not.toThrow();
    expect(control.id).toBe('county-town-2024-v2b:no-contact-book');
    const { information: treated, ...treatedRest } = COUNTY_TOWN_2024_V2B_DEFINITION.w2b!;
    const { information: plain, ...plainRest } = control.w2b!;
    expect(plainRest).toEqual(treatedRest);
    const { 'contact-book-v1': _book, 'introductions-v1': _intro, ...treatedOther } = treated!;
    void _book;
    void _intro;
    expect(plain).toEqual(treatedOther);
    expect(control.founding).toEqual(COUNTY_TOWN_2024_V2B_DEFINITION.founding);
  });
});
