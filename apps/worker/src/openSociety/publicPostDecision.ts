/** When and how the town fills a public post, in words: nobody decides it, its rules of the day do. */
import { formatTownClock, publicEmploymentAtCycle } from '@aivilization/society';
import type { WorldProjection } from '@aivilization/world';

const BY = {
  knowledge: '教育分高的在前',
  housing: '住房等级高的在前',
  submitted: '先申请的在前',
} as const;

/** For the round applications made in `cycle` are in. */
export function publicPostDecision(
  world: WorldProjection,
  cycle: number,
  dayLengthMs = 86_400_000,
): { readonly at: string; readonly how: string } | undefined {
  const rules = world.publicEmployment;
  const terms = rules === undefined ? undefined : publicEmploymentAtCycle(rules, cycle)?.terms;
  if (rules === undefined || terms === undefined) return undefined;
  return {
    at: formatTownClock((cycle + 1) * rules.cycleDurationMs, dayLengthMs).label,
    how: `镇上按规矩自动录取，不归哪个人定：${terms.ranking.map((by) => BY[by]).join('，相同再看')}，录满空位为止${world.publicLabor?.configuration.enterpriseOwnersExcluded === true ? '；到时候自己管着店的不录' : ''}`,
  };
}

/** The round an application made now is in. */
export const recruitmentCycleNow = (world: WorldProjection): number =>
  world.publicEmployment === undefined
    ? 0
    : Math.floor(world.clock.now / world.publicEmployment.cycleDurationMs);
