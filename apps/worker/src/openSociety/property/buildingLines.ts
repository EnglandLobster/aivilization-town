/**
 * What an owner reads about the building they put up: while it goes up, when it is finished; for a
 * few days after, where it is and what its floors are for.
 */
import { homesOn, parcelRightHolder } from '@aivilization/premises';
import {
  builtLocationId,
  constructionDoneAt,
  propertyRegistryOf,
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
  const registry = propertyRegistryOf(w);
  for (const building of Object.values(w.premises?.builtStock?.buildings ?? {})) {
    const { buildingId, parcelId, floors } = building;
    const placeId = builtLocationId(buildingId);
    const place = w.locations[placeId];
    if (
      place === undefined ||
      parcelRightHolder(registry, parcelId, 'building-title') !== actorId ||
      w.clock.now - building.state.builtAt > NEW_FOR_DAYS * dayMs
    )
      continue;
    const homes = homesOn(floors);
    const lived = Object.values(w.agents).some((one) => one.residenceLocationId === placeId);
    const firm = Object.values(w.enterprises).find(
      (one) => one.status !== 'closed' && one.placeId === placeId,
    );
    const idle = Object.values(w.enterprises).find(
      (one) => one.status !== 'closed' && one.ownerAgentId === actorId && one.placeId === undefined,
    );
    const uses = [
      ...(homes === 0 || lived
        ? []
        : [
            `能住 ${homes} 人：自己住，到了那里用 manage_property(action="home_move", place_id="${placeId}")；想出租就告诉人家，由租客来提租约（template="rent"，place_id="${placeId}"），你答应`,
          ]),
      ...(!place.activityAffinities.includes('work') || firm !== undefined
        ? []
        : [
            `能开店做工，装得下 ${workRoomAt(w, placeId)} 人：${
              idle === undefined
                ? `到了那里用 manage_enterprise(action="found", firm_name="<店名>", amount_yuan=<注册资金>, place_id="${placeId}")`
                : `把你的「${idle.name}」搬进去用 set_shop_policy(firm_id="${idle.enterpriseId}", place_id="${placeId}")`
            }`,
          ]),
    ];
    if (uses.length > 0)
      lines.push(
        `你在 ${parcelId} 盖的楼完工了，是「${place.name}」（${placeId}）。${uses.join('。')}。`,
      );
  }
  return lines;
}
