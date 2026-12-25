/** Where somebody's schooling stands, in words: the score, what the next level takes, how long. */
import { studyOutlook, type WorldCommandPolicies, type WorldProjection } from '@aivilization/world';

/**
 * A school year of class and homework (`content` schooling: 1,760 hours, 27 points). Said in school
 * years since an hour of class is worth too little to mean anything to anybody.
 */
const HOURS_A_YEAR = 1_760;
const inYears = (hours: number): string =>
  hours < 40
    ? `约 ${Math.ceil(hours)} 小时课`
    : hours < HOURS_A_YEAR / 2
      ? `约 ${Math.ceil(hours / 40)} 周的课（一周 40 小时）`
      : `约 ${Math.round((hours / HOURS_A_YEAR) * 10) / 10} 个学年的课（一学年约 ${HOURS_A_YEAR} 小时）`;

/** Undefined where nobody can study. `withRate` adds what learning brings and does not. */
export function schoolingText(
  world: WorldProjection,
  actorId: string,
  policies: Pick<WorldCommandPolicies, 'mood'>,
  withRate = false,
): string | undefined {
  const outlook = studyOutlook(world, actorId, policies.mood);
  if (outlook === undefined) return undefined;
  const { score, level, next } = outlook;
  const now = `教育分 ${Math.round(score * 100) / 100}，学历 ${level} 级`;
  if (next === undefined) return now;
  const wants = `${next.byExam ? '考' : '升'} ${next.level} 级要 ${next.required} 分`;
  if (next.hours === 0) return `${now}；${wants}，已经够了`;
  const worth = withRate
    ? '。上学和真的一样按学年算，几天看不出来；学历只在公岗招人时看，在店里、工地上干活的工钱看手艺，手艺靠上工练'
    : '';
  return `${now}；${wants}，还差${inYears(next.hours)}${worth}`;
}
