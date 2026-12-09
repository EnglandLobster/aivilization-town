import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  W2A_COUNTY_FIXTURE_VERSION,
  w2aCountyFixture,
  type W2aCountyFixture,
} from './w2aCountyFixture';

const at = (path: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')) as unknown;

const fixture = (): W2aCountyFixture => w2aCountyFixture();

describe('W2a golden-town v2 fixture', () => {
  test('the generator is deterministic and describes a 24-person mini county', () => {
    expect(JSON.stringify(fixture())).toBe(JSON.stringify(w2aCountyFixture()));
    expect(fixture().version).toBe(W2A_COUNTY_FIXTURE_VERSION);
    expect(fixture().people).toHaveLength(24);
    expect(fixture().visitors).toHaveLength(2);
  });

  test('covers three generations, a partnership, both utility modes and opening relations', () => {
    const document = fixture();
    const chen = document.households.find((household) => household.householdId === 'hh-chen');
    expect(chen?.memberIds).toHaveLength(7);
    expect(document.people.some((person) => person.lifeStage === 'unborn')).toBe(true);
    expect(
      document.people.filter((person) => person.householdId === 'hh-chen' && person.retired),
    ).toHaveLength(2);
    const noodle = document.enterprises.find(
      (enterprise) => enterprise.enterpriseId === 'e-noodle',
    );
    expect(noodle?.form).toBe('partnership');
    expect(noodle?.managerId).toBe('r-zhou-mianxiang');
    expect(noodle?.employeeIds).toHaveLength(2);
    expect(document.utilities.map((connection) => connection.mode).sort()).toEqual([
      'flat-rate',
      'metered',
    ]);
    expect(document.relations.length).toBeGreaterThan(0);
    expect(document.waste.stops.length).toBeGreaterThan(0);
  });

  test('covers every RFC §7 script beat exactly once', () => {
    const beats = fixture().scenario.map((entry) => entry.beat);
    for (const beat of [
      'directive-within-scope',
      'directive-outside-scope',
      'birth',
      'brain-threshold',
      'pension-posting',
      'renovation',
      'inspection-reveal',
      'use-reveal',
      'rationing',
      'subsidy',
      'guarantee-recourse',
      'low-cash-reminder',
      'sleep-batched',
      'sleep-exception-wake',
    ])
      expect(beats, beat).toContain(beat);
    expect(new Set(beats).size).toBe(beats.length);
  });

  test('the committed fixture file is exactly what the generator writes', () => {
    expect(at('../../../../../specs/data/w2a-county/w2a-county-fixture-v1.json')).toEqual(
      fixture(),
    );
  });
});
