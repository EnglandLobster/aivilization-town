/**
 * What somebody without a home or without work reads each time they look at their own standing:
 * what the town has now, who to ask and how. Facts of the town, the nearest first; whether to do
 * anything about it is theirs. Somebody who has both reads nothing of it.
 */
import { asLocationId } from '@aivilization/sim-core';
import type { ServiceUseRightGrant } from '@aivilization/services';
import {
  isAgentOnOutwork,
  publicPostApplications,
  readCivMigration,
  resolveAgentResidenceLocationId,
  resolveResidentialOccupancy,
  serviceStateOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { isHere } from '../aiNative/executors/talk';
import { walkMinutesTo } from '../aiNative/travelFacts';
import { hiringElsewhere } from '../aiNative/views/otherTowns';
import { formatTownTime, placeNameOf, residentNameOf } from '../aiNative/selfHeal';
import { tenanciesInForce } from '../housing/residencePermit';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';
import { homeToAskFor } from '../housing/homeNames';
import { homeRef, ordinaryHomeCall, ordinaryHomes } from '../housing/ordinaryHomes';
import { homesWithRoom, lastRentText, openPositions } from './townOpenings';

/** The home somebody rents, or will, and does not live in yet; `placeId`: that one. */
export function homeRentedBy(
  state: OpenSocietyState,
  tenantId: string,
  placeId?: string,
): ServiceUseRightGrant | undefined {
  const { world } = state;
  return Object.values(serviceStateOf(world).useRights).find(
    (right) =>
      right.customerId === tenantId &&
      right.status === 'active' &&
      right.to > world.clock.now &&
      right.locationId !== undefined &&
      (placeId === undefined || right.locationId === placeId) &&
      world.locations[right.locationId]?.kind === 'residence',
  );
}

/** Whether one more can be registered as living in a home now. */
export const canMoveIn = ({ world }: OpenSocietyState, placeId: string): boolean => {
  const { capacity } = world.locations[placeId]!;
  return capacity === null || resolveResidentialOccupancy(world, asLocationId(placeId)) < capacity;
};

/** What a tenant reads whose bed is taken: that it is, and the two ways out of the lease. */
export function bedTakenLines(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  { agreementId, locationId, customerId }: ServiceUseRightGrant,
): readonly [string, string] | undefined {
  const landlordId = tenanciesInForce(state, customerId).find(
    (one) => one.agreementId === agreementId,
  )?.landlordId;
  if (landlordId === undefined) return undefined;
  const placeId = locationId!;
  const living = resolveResidentialOccupancy(state.world, asLocationId(placeId));
  return [
    `你租下了${placeNameOf(state, placeId)}（${placeId}）的床（约定 ${agreementId}），可那里已经住满 ${living} 人，没有床给你，现在搬不进去；租约还在，租金照约定付`,
    `要退租：和房东${residentNameOf(state, landlordId, manifest)}（${landlordId}）都签 propose_agreement(template="end", to_person="${landlordId}", text="<要说的话>")；谈不拢可以请法官判退钱、了结租约：court_case(action="file", against="${agreementId}", amount_yuan=<要退多少>, text="<怎么回事>")`,
  ];
}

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
        : (walkMinutesTo(input, placeId) ?? Number.MAX_SAFE_INTEGER);
  const nearest = <T extends { readonly placeId?: string }>(list: readonly T[]): T | undefined =>
    [...list].sort((a, b) => minutes(a.placeId) - minutes(b.placeId))[0];
  const who = (id: string) => `${residentNameOf(state, id, manifest)}（${id}）`;
  const lines: string[] = [];
  // A visitor has both, at home; what they may want here is a bed for the night.
  const visiting = readCivMigration(world)?.sojourners[actorId] !== undefined;
  const ordinary = ordinaryHomes(world, manifest.townDefinition, actorId);
  const noHome = visiting ? '你在这个镇没有床' : '你没有住处';

  if (resolveAgentResidenceLocationId(world, me) === null) {
    const now = world.clock.now;
    const mine = homeRentedBy(state, actorId);
    const homes = homesWithRoom(state, manifest.townDefinition);
    const home =
      homes.find((one) => one.holderIds.some((id) => isHere(input, id))) ?? nearest(homes);
    // Rented, and somebody else sleeps in it: a child was born there, or more came than it holds.
    const taken =
      mine !== undefined && mine.from <= now && !canMoveIn(state, mine.locationId!)
        ? bedTakenLines(state, manifest, mine)
        : undefined;
    if (taken !== undefined) lines.push(...taken);
    if (mine !== undefined && taken === undefined) {
      const name = `${placeNameOf(state, mine.locationId)}（${mine.locationId}）`;
      lines.push(
        mine.from > now
          ? `你租下了${name}，${formatTownTime(mine.from, input.policies.calendar?.dayLengthMs)} 起可以搬进去`
          : me.locationId === mine.locationId
            ? `你租下了这里，还没搬进来：manage_property(action="home_move", place_id="${mine.locationId}")`
            : `你租下了${name}，还没搬进去：go_to(destination="${mine.locationId}")，到了再搬`,
      );
    } else if (home === undefined)
      lines.push(
        ordinary === undefined || ordinary.free === 0
          ? `${noHome}，镇上现在也没有空床可租`
          : `${noHome}。居民家里没有空床`,
      );
    else {
      const here = home.holderIds.find((id) => isHere(input, id));
      const ask = here ?? home.holderIds[0]!;
      const call =
        here === undefined
          ? `go_to(destination="${ask}")`
          : `propose_agreement(template="rent", my_side="pay", to_person="${ask}", place_id="${homeToAskFor(world, manifest.townDefinition, home.placeId, ask)}", quantity=<租几张床>, amount_yuan=<每次付多少>, every_days=<几天付一次>, due_time="1 小时后", until_time="<到什么时候>", text="<怎么租>")`;
      lines.push(
        `${noHome}。离你最近的空房：${placeNameOf(state, home.placeId)}（${home.placeId}），空着 ${home.beds} 张床，${lastRentText(home)}。全镇有 ${homes.length} 处：query_table(topic="property")`,
        here === undefined
          ? `那里的房主${home.holderIds.map(who).join('、')}，要租就找到对方当面提：${call}`
          : `房主${who(ask)}就在你身边，要租就提：${call}`,
      );
      const inn = homes.find((one) => one.inn === true);
      if (inn !== undefined && inn.placeId !== home.placeId)
        lines.push(
          `没谈妥之前可以先住旅馆：${placeNameOf(state, inn.placeId)}（${inn.placeId}），空着 ${inn.beds} 张床，按天租也行，找${who(inn.holderIds[0]!)}谈：go_to(destination="${inn.holderIds[0]!}")`,
        );
    }
  }

  // A home of one's own among ordinary people, signed for on the spot.
  if (
    ordinary !== undefined &&
    ordinary.free > 0 &&
    resolveAgentResidenceLocationId(world, me) === null &&
    homeRentedBy(state, actorId) === undefined
  )
    // How to sign stands in a line of its own: what is long is cut at its end.
    lines.push(
      `普通楼里空着 ${ordinary.free} 套房，开发商当场签：${ordinaryHomeCall(ordinary.homes[0])}`,
      `普通楼一套住 ${ordinary.beds} 人，比如${ordinary.homes
        .slice(0, 3)
        .map(
          (home) =>
            `「${homeRef(home)}」一个月 ${yuanText(home.monthlyCents)}、走 ${home.walkMin} 分钟`,
        )
        .join('，')}`,
    );

  const owner = Object.values(world.enterprises).some(
    (firm) => firm.status === 'active' && String(firm.ownerAgentId) === actorId,
  );
  const retired = state.lifeCourse?.retirements[actorId] !== undefined;
  if (me.job === null && !owner && !retired && !visiting) {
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
    const elsewhere = hiringElsewhere(world);
    const nearby =
      elsewhere === 0
        ? ''
        : `。邻近的镇登出来招人的有 ${elsewhere} 处${job === undefined ? '：query_table(topic="jobs", scope="open")' : '，在同一张表里'}`;
    lines.push(
      (job === undefined
        ? applied.size > 0
          ? `你没有工作，申请了「${[...applied].join('」「')}」，还没出结果`
          : '你没有工作，镇上现在也没有公开招人的'
        : `你没有工作。镇上在招人的有 ${jobs.length} 处（query_table(topic="jobs", scope="open")），离你最近的是${
            job.ownerId === undefined
              ? `${job.byTheDay === true ? '工地零工' : '公家岗位'}「${job.name}」，${job.forHours} 小时 ${yuanText(job.wageCents)}${job.asks === undefined ? '' : `，${job.asks}`}：job_employment(action="apply", public_post="${job.name}")`
              : `「${job.name}」，一天 ${yuanText(job.wageCents)}，老板${who(job.ownerId)}：job_employment(action="apply", firm_id="${job.enterpriseId}")`
          }`) + nearby,
    );
  }
  return lines;
}
