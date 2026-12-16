import { describe, expect, test } from 'vitest';
import { assertDefinitionTransferSchedule } from '@aivilization/economy';
import { countyG2Opening, countyTownG2DefinitionFor } from './definition';
import { COUNTY_G2_SUPERIOR_GRANT_DAILY, countyG2TransferSchedule } from './transfers';

const DEFAULT_SEED = 'county-town-2024-v2';

describe('county-g2 definition transfers v2', () => {
  test('daily superior grant uses the county per-capita benchmark and keeps monthly remittances', () => {
    const opening = countyG2Opening(150, DEFAULT_SEED);
    const schedule = countyG2TransferSchedule(opening);
    expect(schedule.version).toBe('definition-transfers-v2');
    expect(() => assertDefinitionTransferSchedule(schedule)).not.toThrow();
    expect(schedule.rules[0]).toEqual(COUNTY_G2_SUPERIOR_GRANT_DAILY);
    expect(COUNTY_G2_SUPERIOR_GRANT_DAILY).toMatchObject({
      ruleId: 'superior-grant-daily-v2',
      kind: 'superior-grant',
      cadence: 'daily',
      perCapita: 2_510,
    });
    expect(
      (COUNTY_G2_SUPERIOR_GRANT_DAILY as { readonly perOffice?: number }).perOffice,
    ).toBeUndefined();
    const remittances = schedule.rules.filter((rule) => rule.kind === 'remittance');
    expect(remittances.length).toBeGreaterThan(0);
    expect(remittances.every((rule) => rule.cadence === 'monthly')).toBe(true);
  });

  test('the 150/300 and fishbowl generation-2 definitions carry the v2 schedule', () => {
    for (const [size, seed] of [
      [150, DEFAULT_SEED],
      [300, DEFAULT_SEED],
      [40, 's0'],
    ] as const) {
      const definition = countyTownG2DefinitionFor(size, seed);
      const opening = countyG2Opening(size, seed);
      expect(definition.w1?.transfers).toEqual(countyG2TransferSchedule(opening));
      expect(() => assertDefinitionTransferSchedule(definition.w1!.transfers)).not.toThrow();
    }
  });
});
