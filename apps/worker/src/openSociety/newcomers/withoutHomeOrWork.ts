/**
 * What somebody without a home or without work reads each time they look at their own standing:
 * what the town has now, who to ask and how. Facts of the town, the nearest first; whether to do
 * anything about it is theirs. Somebody who has both reads nothing of it.
 */
import {
  isAgentOnOutwork,
  publicPostApplications,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { isHere } from '../aiNative/executors/social';
import { travelMinutesFrom } from '../aiNative/travelFacts';
import { formatTownTime, placeNameOf, residentNameOf } from '../aiNative/selfHeal';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';
import { homesWithRoom, openPositions } from './townOpenings';

export function withoutHomeOrWorkLines(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
}): readonly string[] {
  const { state, manifest, actorId } = input;
  const { world } = state;
  const me = world.agents[actorId];
  if (me === undefined || legalCapacityOf(state, actorId) !== 'full') return [];
  if (isAgentOnOutwork(world, actorId)) return [];
  const minutes = (placeId: string | undefined) =>
    placeId === undefined
      ? Number.MAX_SAFE_INTEGER
      : placeId === me.locationId
        ? 0
        : (travelMinutesFrom(input, placeId).walkMinutes ?? Number.MAX_SAFE_INTEGER);
  const nearest = <T extends { readonly placeId?: string }>(list: readonly T[]): T | undefined =>
    [...list].sort((a, b) => minutes(a.placeId) - minutes(b.placeId))[0];
  const who = (id: string) => `${residentNameOf(state, id, manifest)}（${id}）`;
  const lines: string[] = [];

  if (resolveAgentResidenceLocationId(world, me) === null) {
    const now = world.clock.now;
    const mine = Object.values(serviceStateOf(world).useRights).find(
      (right) =>
        right.customerId === actorId &&
        right.status === 'active' &&
        right.to > now &&
        right.locationId !== undefined &&
        world.locations[right.locationId]?.kind === 'residence',
    );
    const homes = homesWithRoom(world, manifest.townDefinition);
    const home =
      homes.find((one) => one.holderIds.some((id) => isHere(input, id))) ?? nearest(homes);
    if (mine !== undefined) {
      const name = `${placeNameOf(state, mine.locationId)}（${mine.locationId}）`;
      lines.push(
        mine.from > now
          ? `你租下了${name}，${formatTownTime(mine.from, input.policies.calendar?.dayLengthMs)} 起可以搬进去`
          : me.locationId === mine.locationId
            ? `你租下了这里，还没搬进来：manage_property(action="home_move", place_id="${mine.locationId}")`
            : `你租下了${name}，还没搬进去：go_to(destination="${mine.locationId}")，到了再搬`,
      );
    } else if (home === undefined) lines.push('你没有住处，镇上现在也没有还能住人的房子');
    else {
      const here = home.holderIds.find((id) => isHere(input, id));
      const rent =
        home.lastMonthlyRentCents === undefined
          ? '没有房租记录，租金和房主谈'
          : `那里最近一份房租是一个月 ${yuanText(home.lastMonthlyRentCents)}`;
      const ask = here ?? home.holderIds[0]!;
      const call =
        here === undefined
          ? `go_to(destination="${ask}")`
          : `propose_agreement(template="rent", to_person="${ask}", place_id="${home.placeId}", price_yuan=<租金总数>, start_time="1 小时后", until_time="<到什么时候>", text="<怎么租>")`;
      lines.push(
        `你没有住处。离你最近的空房：${placeNameOf(state, home.placeId)}（${home.placeId}），还能住 ${home.beds} 人，${rent}。全镇有 ${homes.length} 处：query_table(topic="property")`,
        here === undefined
          ? `那里的房主${home.holderIds.map(who).join('、')}，要租就找到对方当面提：${call}`
          : `房主${who(ask)}就在你身边，要租就提：${call}`,
      );
    }
  }

  const owner = Object.values(world.enterprises).some(
    (firm) => firm.status === 'active' && String(firm.ownerAgentId) === actorId,
  );
  const retired = state.lifeCourse?.retirements[actorId] !== undefined;
  if (me.job === null && !owner && !retired) {
    // What they applied for already is not news to them.
    const applied = new Set(
      world.jobApplications
        .filter((one) => String(one.agentId) === actorId && one.status === 'pending')
        .map((one) => one.occupationName),
    );
    const rules = input.policies.jobApplication;
    const posts = rules === undefined ? undefined : publicPostApplications(world, me, rules);
    const mayApply = posts === undefined || posts.made.length < posts.allowed;
    const jobs = openPositions(world).filter(
      (one) => one.ownerId !== undefined || (mayApply && !applied.has(one.name)),
    );
    const job = nearest(jobs);
    lines.push(
      job === undefined
        ? applied.size > 0
          ? `你没有工作，申请了「${[...applied].join('」「')}」，还没出结果`
          : '你没有工作，镇上现在也没有公开招人的'
        : `你没有工作。镇上在招人的有 ${jobs.length} 处（query_table(topic="jobs", scope="open")），离你最近的是${
            job.ownerId === undefined
              ? `公家岗位「${job.name}」，${job.forHours} 小时 ${yuanText(job.wageCents)}${job.asks === undefined ? '' : `，${job.asks}`}：job_employment(action="apply", public_post="${job.name}")`
              : `「${job.name}」，一天 ${yuanText(job.wageCents)}，老板${who(job.ownerId)}：job_employment(action="apply", firm_id="${job.enterpriseId}")`
          }`,
    );
  }
  return lines;
}
