/**
 * What an owner reads about the building they put up: while it goes up, when it is finished; for a
 * few days after, where it is and what its floors are for.
 */
import { homesOn, parcelRightHolder } from '@aivilization/premises';
import {
  builtLocationId,
  constructionDoneAt,
  firmAt,
  propertyRegistryOf,
  tenancyAt,
  w3PropertyStateOf,
  workRoomAt,
} from '@aivilization/world';
import { formatTownTime } from '../aiNative/selfHeal';
import type { OpenSocietyState } from '../types';

const NEW_FOR_DAYS = 3;

export function buildingLines(state: OpenSocietyState, actorId: string, dayMs: number): string[] {
  const w = state.world;
  const { construction } = w3PropertyStateOf(w);
  const lines = Object.values(construction?.open ?? {})
    .filter((work) => (work.principalId ?? work.builderId) === actorId)
    .map(
      (work) =>
        `你在 ${work.parcelId} 盖的楼正在施工，${formatTownTime(constructionDoneAt(work), dayMs)} 完工，到时会叫醒你；这之前不用管它。`,
    );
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
    const holds = parcelRightHolder(propertyRegistryOf(w), parcelId, 'building-title') === actorId;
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
            `能住 ${homes} 人：自己住，到了那里用 manage_property(action="home_move", place_id="${placeId}")；想出租就告诉人家，由租客来提租约（template="rent"，place_id="${placeId}"），你答应`,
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
          ? `你在 ${parcelId} 盖的楼完工了，是「${place.name}」（${placeId}）。${uses.join('。')}。`
          : `你租下了「${place.name}」（${placeId}），到 ${formatTownTime(rents.to, dayMs)}。${uses.join('。')}。`,
      );
  }
  return lines;
}
