import { describe, expect, test } from 'vitest';
import {
  DEFINITION_TRANSFER_VERSION,
  DEFINITION_TRANSFER_VERSION_V2,
  assertDefinitionTransferSchedule,
  type DefinitionTransferSchedule,
} from './definitionTransfers';
import {
  definitionTransferBoundariesBetween,
  postDefinitionTransfers,
} from './definitionTransfersExecution';

const DAY_MS = 86_400_000;

describe('definition transfers policy versions', () => {
  test('v1 keeps its cadence closed set and rejects daily', () => {
    const schedule: DefinitionTransferSchedule = {
      version: DEFINITION_TRANSFER_VERSION,
      currency: 'CNY',
      rules: [
        { ruleId: 'daily-grant', kind: 'superior-grant', cadence: 'daily', perCapita: 2_510 },
      ],
    };
    expect(() => assertDefinitionTransferSchedule(schedule)).toThrow(/cadence-daily-requires-v2/u);
  });

  test('v2 supports daily grants that pay once per simulated day', () => {
    const schedule: DefinitionTransferSchedule = {
      version: DEFINITION_TRANSFER_VERSION_V2,
      currency: 'CNY',
      rules: [
        { ruleId: 'daily-grant', kind: 'superior-grant', cadence: 'daily', perCapita: 2_510 },
      ],
    };
    expect(() => assertDefinitionTransferSchedule(schedule)).not.toThrow();
    expect(definitionTransferBoundariesBetween('daily', 0, 3 * DAY_MS)).toEqual([
      DAY_MS,
      2 * DAY_MS,
      3 * DAY_MS,
    ]);
    const postings = postDefinitionTransfers({
      schedule,
      at: 2 * DAY_MS,
      eligiblePeople: 150,
      filledOffices: 3,
    });
    expect(postings).toHaveLength(1);
    expect(postings[0]).toMatchObject({
      ruleId: 'daily-grant',
      kind: 'superior-grant',
      cadence: 'daily',
      period: 'daily:2',
      amount: 2_510 * 150,
      accountId: 'treasury:public-treasury',
    });
  });
});
