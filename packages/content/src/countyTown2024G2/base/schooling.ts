/**
 * School on one scale. A year of it is two terms of some 880 hours of class each and is worth 27
 * points, so a pupil who attends every day grows some 13 points a term and is ready for the next
 * school when a child of that age is: six years of primary school, three of junior, three of
 * senior high, four of university. The entrance examinations are held once a year.
 */
const HOURS_A_YEAR = 2 * 880;
const POINTS_A_YEAR = 27;
/** What a child brings along on the first day of school, at six. */
const AT_SIX = 20;

const after = (years: number): number => AT_SIX + POINTS_A_YEAR * years;

export const COUNTY_SCHOOLING = {
  scorePerStudyHour: POINTS_A_YEAR / HOURS_A_YEAR,
  /** To enter 小学, 初中, 高中, 大学, 研究生. */
  levelScoreThresholds: [after(0), after(6), after(9), after(12), after(16)],
  examCycleDurationMs: 365 * 86_400_000,
} as const;

/**
 * Whoever lived here before the town opened, by the school their age has had: children the years
 * since six, half a year either way; grown people around thirteen years at twenty and less the
 * older they are, as a county's schools grew. `draw` is one random number in [0, 1).
 */
export function openingEducationScore(ageDays: number, draw: number): number {
  const age = ageDays / 365;
  if (age < 6) return 0;
  const years =
    age < 18 ? age - 6 + (draw - 0.5) : Math.max(6.5, 13 - 0.15 * (age - 20)) + (draw - 0.5) * 7;
  return Math.round(after(Math.max(0, years)));
}
