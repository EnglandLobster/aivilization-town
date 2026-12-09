import { describe, expect, test } from 'vitest';
import { eligibleVoters, isVoterEligible } from './electorateEligibility';

const rule = { adultAgeDays: 6_570 };

describe('voter eligibility', () => {
  test('a visitor and a ward are never eligible even when adult-aged', () => {
    expect(isVoterEligible({ residentId: 'v-1', visitor: true, ageDays: 30_000 }, rule)).toBe(
      false,
    );
    expect(isVoterEligible({ residentId: 'r-ward', ward: true, ageDays: 30_000 }, rule)).toBe(
      false,
    );
  });

  test('a minor and an unknown-age candidate are not eligible', () => {
    expect(isVoterEligible({ residentId: 'r-minor', ageDays: 6_569 }, rule)).toBe(false);
    expect(isVoterEligible({ residentId: 'r-unknown' }, rule)).toBe(false);
  });

  test('the electorate is the sorted set of adult residents', () => {
    expect(
      eligibleVoters(
        [
          { residentId: 'r-z', ageDays: 20_000 },
          { residentId: 'r-a', ageDays: 6_570 },
          { residentId: 'r-minor', ageDays: 1_000 },
          { residentId: 'v-guest', visitor: true, ageDays: 20_000 },
          { residentId: 'r-ward', ward: true, ageDays: 20_000 },
        ],
        rule,
      ),
    ).toEqual(['r-a', 'r-z']);
  });
});
