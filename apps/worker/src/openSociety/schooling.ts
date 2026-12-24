/** Where somebody's schooling stands, in words: the score, what the next level takes, how long. */
import { studyOutlook, type WorldCommandPolicies, type WorldProjection } from '@aivilization/world';

const short = (value: number, digits: number): number => Number(value.toPrecision(digits));
/** Hours of class as one would say them: nobody plans by the minute of the next thousand hours. */
const about = (hours: number): number => (hours < 10 ? Math.ceil(hours) : short(hours, 2));

/** Undefined where nobody can study. */
export function schoolingText(
  world: WorldProjection,
  actorId: string,
  policies: Pick<WorldCommandPolicies, 'mood'>,
): string | undefined {
  const outlook = studyOutlook(world, actorId, policies.mood);
  if (outlook === undefined) return undefined;
  const { score, level, pointsPerHour, next } = outlook;
  const now = `教育分 ${Math.round(score * 100) / 100}，学历档 ${level}`;
  if (next === undefined) return `${now}，已经是最高一档`;
  const wants = `${next.byExam ? `考 ${next.level} 级` : `升 ${next.level} 级`}要 ${next.required} 分`;
  return next.hours === 0
    ? `${now}；${wants}，已经够了`
    : `${now}；${wants}，照现在每上 1 小时课约涨 ${short(pointsPerHour, 2)} 分，大约还要上 ${about(next.hours)} 小时课`;
}
