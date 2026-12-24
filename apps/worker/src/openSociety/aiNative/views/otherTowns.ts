/**
 * The towns one can take the bus to: how far, what the ride costs, and what their last bulletin
 * says. Of another town people read only what it has published and what has got here.
 */
import { migrationFareCents } from '@aivilization/society';
import { readCivMigration, type WorldProjection } from '@aivilization/world';
import { centsToYuan, formatTownTime } from '../selfHeal';

const clockOf = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Each town with a road from here, nearest first, with its last bulletin. */
function neighboursOf(world: WorldProjection) {
  const slice = readCivMigration(world);
  const federation = slice?.federation;
  if (federation === undefined) return [];
  return federation.routes
    .map((route) => {
      const townId = route.towns.find((one) => one !== federation.townId)!;
      const bulletin = Object.values(slice?.gazettes.received[townId] ?? {}).sort(
        (a, b) => b.day - a.day,
      )[0];
      return { route, townId, town: federation.townNames[townId]!, bulletin };
    })
    .sort((a, b) => a.route.distanceKm - b.route.distanceKm);
}

/** For the `places` table; nothing in a town that stands alone. */
export function otherTownsView(world: WorldProjection, dayMs: number) {
  const towns = neighboursOf(world).map(({ route, townId, town, bulletin }) => {
    const { distanceKm, passenger } = route;
    return {
      townId,
      town,
      distanceKm,
      busFareYuan: centsToYuan(migrationFareCents(distanceKm, passenger.farePerKm)),
      rideMinutes: Math.ceil((distanceKm / passenger.speedKmPerHour) * 60),
      busLeavesAt: passenger.departures.map(clockOf),
      ...(bulletin === undefined
        ? {}
        : {
            bulletinOf: formatTownTime(bulletin.asOf, dayMs),
            population: bulletin.values.population ?? null,
            bedsToRent: bulletin.values.immigrationVacancies ?? null,
            hiring: bulletin.openings.reduce((sum, one) => sum + one.open, 0),
          }),
    };
  });
  const station = readCivMigration(world)?.federation?.passengerStationId;
  return towns.length === 0
    ? {}
    : {
        busStationId: station,
        otherTowns: towns,
        otherTownsNote: '坐班车去：go_to(destination="<镇名>")，自己走到客运站等车；回来一样。',
      };
}

/** For the `jobs` table: who takes people in the towns nearby, as their bulletins say. */
export function otherTownsHiring(world: WorldProjection, dayMs: number) {
  const rows = neighboursOf(world).flatMap(({ town, townId, bulletin }) =>
    (bulletin?.openings ?? []).map(({ name, open, wageCents, forHours, asks }) => ({
      town: `${town}（${townId}）`,
      bulletinOf: formatTownTime(bulletin!.asOf, dayMs),
      name,
      open,
      wageYuan: centsToYuan(wageCents),
      forHours: forHours ?? null,
      asks: asks ?? null,
    })),
  );
  return rows.length === 0
    ? {}
    : { otherTownsHiring: rows, otherTownsNote: '别的镇的活，人到了那个镇才能应聘。' };
}

/** How many firms and posts in the towns nearby take people, by their last bulletins. */
export const hiringElsewhere = (world: WorldProjection): number =>
  neighboursOf(world).reduce((sum, { bulletin }) => sum + (bulletin?.openings.length ?? 0), 0);

/** One line on where the town lies, for whoever lives in it. */
export function whereTheTownLies(world: WorldProjection): string | undefined {
  const federation = readCivMigration(world)?.federation;
  if (federation === undefined) return undefined;
  const near = neighboursOf(world).map(
    ({ town, townId, route }) => `${town}（${townId}，${route.distanceKm} 公里）`,
  );
  return `这个镇叫${federation.townNames[federation.townId]!}（${federation.townId}）；客运站有车去${near.join('、')}，见 query_table(topic="places")`;
}
