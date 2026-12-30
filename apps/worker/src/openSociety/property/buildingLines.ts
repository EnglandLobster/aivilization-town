/**
 * What people read about a building: whoever will own it and whoever builds it, how far it is and
 * what keeps it standing; the people who work on it, where to go; and when it is finished, for a
 * few days after, where it is and what its floors are for.
 */
import { lightWorkDone } from '../lifeCourse/legalCapacity';
import { portDayOf } from '@aivilization/economy';
import { isEnterpriseOperational } from '@aivilization/enterprise';
import { homesOn, parcelRightHolder, workLeftMs } from '@aivilization/premises';
import {
  builtLocationId,
  constructionSites,
  firmAt,
  isSiteCrew,
  propertyRegistryOf,
  siteHands,
  siteOwner,
  tenancyAt,
  workRoomAt,
  type ConstructionSite,
  type ConstructionStall,
  type WorkProficiencyTerms,
} from '@aivilization/world';
import { personOfParty } from '../agreements/agreementPolicy';
import { formatTownTime } from '../aiNative/selfHeal';
import { yuanText } from '../units/humanUnits';
import type { OpenSocietyState } from '../types';
import { comingText } from '../aiNative/onTheWay';
import { materialsReach, siteWageCents } from './siteSupply';

const NEW_FOR_DAYS = 3;
const DAY_MS = 86_400_000;

/** The two ways to have a building put up, as calls to fill in. */
export const buildCalls = (parcelId: string): string =>
  `自己雇人盖：build_on_land(action="build", parcel_id="${parcelId}", budget_yuan=<给工地买料付工钱的钱>, daily_wage_yuan=<日工资>, open_slots=<招几个人>, buy_from="<cheapest、town-first 或 port-only>")。整个包给一家店：build_on_land(action="build_contract", parcel_id="${parcelId}", firm_id="<企业ID>", price_yuan=<总价>, due_time="<几天后盖好>")。要多少料、多少工、哪里什么价，见 query_table(topic="property")`;

/** Why a site stands, for anybody who asks. */
export const standsText = ({ reason, commodities = [] }: ConstructionStall): string =>
  reason === 'hands'
    ? '有料没人干'
    : reason === 'money'
      ? `没钱买料付工钱${commodities.length === 0 ? '' : `，缺${commodities.join('、')}`}`
      : `缺${commodities.join('、')}`;

/** Why nothing gets built, and when or how it can go on. */
export function stallText(
  stall: ConstructionStall,
  site: { readonly enterpriseId: string; readonly reach: number },
  dayMs: number,
): string {
  const goods = stall.commodities?.join('、') ?? '';
  const id = site.enterpriseId;
  switch (stall.reason) {
    case 'hands':
      return `有料没人干，停了一整天。加工钱或多招人：job_employment(action="post_job", firm_id="${id}", open_slots=<人数>, daily_wage_yuan=<日工资>)；老板自己也能到工地上工`;
    case 'money':
      return `${goods === '' ? `账上的钱买料付工钱，只够盖到 ${site.reach}%` : `账上的钱不够买${goods}，停工了`}。加钱：manage_enterprise(action="fund", firm_id="${id}", amount_yuan=<金额>)，钱到了镇上会接着买料`;
    case 'materials': {
      const next = `${formatTownTime((portDayOf(stall.at) + 1) * DAY_MS, dayMs)} 起有新额度，到时会自动接着买`;
      const why =
        stall.because === 'port-quota-exhausted'
          ? `口岸今天的额度用完了，${next}`
          : stall.because === 'price-above-cap'
            ? `现价超过了你定的最高进价。改价：set_shop_policy(firm_id="${id}", skus=[…])`
            : stall.because === undefined
              ? `这家店没开自动进货。自己买：market_buy(item_or_offer_id="<料名>", quantity=<数量>, as_enterprise_id="${id}")`
              : '镇上和口岸现在都买不到，每 6 小时会再看一次';
      return `缺${goods}，停工了：${why}`;
    }
  }
}

/** How far a building is, who builds it, and what it waits for. */
function siteLine(
  state: OpenSocietyState,
  site: ConstructionSite,
  actorId: string,
  dayMs: number,
  proficiency: WorkProficiencyTerms | undefined,
) {
  const w = state.world;
  const holderId = siteOwner(w, site);
  const owner = personOfParty(w, holderId) === actorId;
  const firm = w.enterprises[site.enterpriseId];
  const { locationId } = site.place;
  const percent = Math.floor((site.workedMs / site.workMs) * 100);
  const head = `${owner ? `${holderId === actorId ? '你' : '镇上'}在 ${site.parcelId} 盖的「${site.houseName}」` : `「${firm?.name}」包的「${site.houseName}」（${site.parcelId}）`}盖了 ${percent}%，工地在 ${locationId}`;
  const again = `要接着盖，${buildCalls(site.parcelId)}`;
  if (firm === undefined || !isEnterpriseOperational(firm))
    return owner ? `${head}。承建的班子已经散了，没人在盖。${again}` : undefined;
  if (firm.ownerAgentId !== actorId) {
    if (!owner) return undefined;
    const late = site.dueAt !== undefined && site.dueAt <= w.clock.now;
    const due =
      site.dueAt === undefined ? '' : `，答应 ${formatTownTime(site.dueAt, dayMs)} 前盖好`;
    return `${head}。由「${firm.name}」包工包料${due}${late ? `，已经过期：可以换人。${again}` : ''}。`;
  }
  const { openSlots = 0, wageOffer = 0 } = firm.jobPosting ?? {};
  const reach = materialsReach(w, site);
  const coming = comingText(
    w,
    { kind: 'enterprise', id: firm.enterpriseId },
    Object.keys(site.materials),
    dayMs,
  );
  const wages = siteWageCents(w, firm.enterpriseId, workLeftMs(site), proficiency);
  const facts = [
    `现在 ${siteHands(w, site).length} 人在干`,
    `雇了 ${firm.employeeAgentIds.length} 人，招到 ${openSlots} 人为止，日工资 ${yuanText(wageOffer)}`,
    `料够盖到 ${reach}%${coming === undefined ? '' : `（还有${coming}）`}`,
    `账上 ${yuanText(firm.balance)}，剩下的工钱约 ${yuanText(wages)}`,
  ].join('；');
  const { stall } = site;
  const stands = stall !== undefined && (site.lastWorkedAt ?? site.at) <= stall.at;
  const waits =
    stands || (stall?.reason === 'money' && reach < 100)
      ? `${stallText(stall, { enterpriseId: firm.enterpriseId, reach }, dayMs)}。`
      : '买料和施工由镇上按你定的办，缺料、缺人、缺钱才会叫你。';
  return `${head}。「${firm.name}」（${firm.enterpriseId}）：${facts}。${waits}`;
}

function siteLines(
  state: OpenSocietyState,
  actorId: string,
  dayMs: number,
  proficiency: WorkProficiencyTerms | undefined,
): string[] {
  const w = state.world;
  return constructionSites(w).flatMap((site) => {
    const firm = w.enterprises[site.enterpriseId];
    const line = siteLine(state, site, actorId, dayMs, proficiency);
    const works = firm?.employeeAgentIds.some((id) => id === actorId) === true;
    const done = works ? lightWorkDone(state, actorId) : undefined;
    return [
      ...(line === undefined ? [] : [line]),
      ...(works
        ? [
            `你在「${firm.name}」的工地（${site.place.locationId}）干活：${
              done !== undefined
                ? `未成年人一天最多做 ${done} 小时，今天做满了，明天再上工`
                : w.agents[actorId]?.locationId === site.place.locationId
                  ? `上工用 work_shift(action="start", firm_id="${firm.enterpriseId}")`
                  : `先去 go_to(destination="${site.place.locationId}")，到了再上工`
            }${isSiteCrew(firm, site) ? '。楼盖好班子就散' : ''}。`,
          ]
        : []),
    ];
  });
}

export function buildingLines(
  state: OpenSocietyState,
  actorId: string,
  dayMs: number,
  proficiency: WorkProficiencyTerms | undefined,
): string[] {
  const w = state.world;
  const lines = siteLines(state, actorId, dayMs, proficiency);
  const now = w.clock.now;
  for (const building of Object.values(w.premises?.builtStock?.buildings ?? {})) {
    const { buildingId, parcelId, floors } = building;
    const placeId = builtLocationId(buildingId);
    const place = w.locations[placeId];
    if (place === undefined) continue;
    const isMine = (one: { readonly ownerAgentId: string; readonly status: string }) =>
      one.ownerAgentId === actorId && one.status !== 'closed';
    const firm = firmAt(w, placeId);
    const tenancy = tenancyAt(w, placeId, now);
    const rents = tenancy?.customerId === actorId ? tenancy : undefined;
    const holderId = parcelRightHolder(propertyRegistryOf(w), parcelId, 'building-title');
    const holds = holderId !== undefined && personOfParty(w, holderId) === actorId;
    const isTowns = holds && holderId !== actorId;
    if (rents !== undefined && firm !== undefined && isMine(firm)) {
      // The firm is out of the building when the lease is.
      if (rents.to - now <= NEW_FOR_DAYS * dayMs)
        lines.push(
          `「${firm.name}」租的「${place.name}」${formatTownTime(rents.to, dayMs)} 到期：要接着用，到期前跟房主续租；不续，店到时就搬出来，货和钱还是店里的。`,
        );
      continue;
    }
    if (rents === undefined && (!holds || now - building.state.builtAt > NEW_FOR_DAYS * dayMs))
      continue;
    // A firm built it for a price: the rest is paid once whoever ordered it says it is there.
    const unpaid = Object.values(state.agreements?.obligations ?? {}).find(
      (one) =>
        one.creditorId === (isTowns ? holderId : actorId) &&
        (one.status === 'open' || one.status === 'defaulted') &&
        one.content.kind === 'deed' &&
        one.content.placeId === placeId,
    );
    if (unpaid !== undefined)
      lines.push(
        `${parcelId} 的楼已经盖好，说好的尾款 ${yuanText(unpaid.priceCents ?? 0)} 等你确认才付：respond_agreement(ref_id="${unpaid.id}", answer="confirm")。`,
      );
    const homes = homesOn(floors);
    const lived = Object.values(w.agents).some((one) => one.residenceLocationId === placeId);
    const idle = Object.values(w.enterprises).find(
      (one) => isMine(one) && one.placeId === undefined,
    );
    const mayTrade =
      place.activityAffinities.includes('work') &&
      firm === undefined &&
      (rents === undefined ? tenancy === undefined : place.kind !== 'residence');
    const uses = [
      ...(homes === 0 || lived || rents !== undefined
        ? []
        : [
            `能住 ${homes} 人：${isTowns ? '' : `自己住，到了那里用 manage_property(action="home_move", place_id="${placeId}")；`}想出租就跟人提租约${isTowns ? '，租金进镇公账' : ''}：propose_agreement(template="rent_out", place_id="${placeId}", …)，quantity 写几张床，不写就是整处`,
          ]),
      ...(!mayTrade
        ? []
        : [
            `能开店做工，装得下 ${workRoomAt(w, placeId)} 人：${
              idle === undefined
                ? `到了那里用 manage_enterprise(action="found", firm_name="<店名>", amount_yuan=<注册资金>, place_id="${placeId}")`
                : `把你的「${idle.name}」搬进去用 manage_enterprise(action="move", firm_id="${idle.enterpriseId}", place_id="${placeId}")`
            }`,
          ]),
    ];
    if (uses.length > 0)
      lines.push(
        rents === undefined
          ? `${isTowns ? '镇上' : '你'}在 ${parcelId} 盖的楼完工了，是「${place.name}」（${placeId}）。${uses.join('。')}。`
          : `你租下了「${place.name}」（${placeId}），到 ${formatTownTime(rents.to, dayMs)}。${uses.join('。')}。`,
      );
  }
  return lines;
}
