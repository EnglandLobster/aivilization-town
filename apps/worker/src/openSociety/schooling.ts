/** Where somebody's schooling stands, in words: the score, what the next level takes, how long. */
import { studyOutlook, type WorldCommandPolicies, type WorldProjection } from '@aivilization/world';

const short = (value: number, digits: number): number => Number(value.toPrecision(digits));
/** Hours of class as one would say them: nobody plans by the minute of the next thousand hours. */
const about = (hours: number): number => (hours < 10 ? Math.ceil(hours) : short(hours, 2));

/** Undefined where nobody can study. `withRate` adds what one hour of class brings. */
export function schoolingText(
  world: WorldProjection,
  actorId: string,
  policies: Pick<WorldCommandPolicies, 'mood'>,
  withRate = false,
): string | undefined {
  const outlook = studyOutlook(world, actorId, policies.mood);
  if (outlook === undefined) return undefined;
  const { score, level, pointsPerHour, next } = outlook;
  const now = `教育分 ${Math.round(score * 100) / 100}，学历 ${level} 级`;
  if (next === undefined) return now;
  const wants = `${next.byExam ? '考' : '升'} ${next.level} 级要 ${next.required} 分`;
  if (next.hours === 0) return `${now}；${wants}，已经够了`;
  const rate = withRate ? `，照现在每上 1 小时课约涨 ${short(pointsPerHour, 2)} 分` : '';
  return `${now}；${wants}${rate}，约还要上 ${about(next.hours)} 小时课`;
}
