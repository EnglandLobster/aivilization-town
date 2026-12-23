import { expect, test } from 'vitest';
import { quoteStudyTuition, type EducationSystemPolicy } from './educationSystem';

const policy = {
  compulsoryLevels: [1, 2],
  levelTuitionPerHour: { 2: 2_000, 3: 2_500 },
  pupilFeePerHour: { 3: 90 },
} as unknown as EducationSystemPolicy;
const pays = (level: 2 | 3, pupil: boolean, treasuryBalance = 1_000_000) =>
  quoteStudyTuition({ level, pupil, durationSeconds: 7_200, treasuryBalance, policy })!.selfPayCost;

test('compulsory years are free, a high-school pupil pays the public fee, a grown person the course', () => {
  expect(pays(2, true)).toBe(0);
  expect(pays(3, true)).toBe(180);
  expect(pays(3, false)).toBe(5_000);
});
