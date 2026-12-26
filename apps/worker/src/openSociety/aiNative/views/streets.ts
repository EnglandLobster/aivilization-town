/**
 * What whoever governs reads of the streets: where one gets along worst and when, how many use the
 * buses and what they cost. Facts of the last days, from the list of every hour; nothing is advised.
 */
import { trafficOf, type StreetDay, type WorldProjection } from '@aivilization/world';
import { centsToYuan } from '../selfHeal';

const SHOWN = 4;
/** Hardly slower than empty: nobody would call it slow. */
const SLOW = 950;

export function streetsOfLate(w: WorldProjection) {
  const traffic = trafficOf(w);
  if (traffic === undefined) return undefined;
  const { days, terms } = traffic;
  const worst = new Map<string, StreetDay & { readonly day: number; readonly fair: boolean }>();
  for (const { day, fair, streets } of days)
    for (const [name, one] of Object.entries(streets))
      if (one.wheels < (worst.get(name)?.wheels ?? SLOW)) worst.set(name, { ...one, day, fair });
  const slower = (pace: number) => Math.round((1000 / pace - 1) * 100);
  const whole = days.at(-2) ?? days.at(-1);
  return {
    slowest: [...worst]
      .sort(([, a], [, b]) => a.wheels - b.wheels)
      .slice(0, SHOWN)
      .map(([street, one]) => ({
        street,
        when: `第 ${one.day + 1} 天 ${one.slowest} 点${one.fair ? '（赶集）' : ''}`,
        // Of its busiest hour, which is mostly the same one.
        peopleAnHour: one.people,
        vehiclesAnHour: one.vehicles,
        ridingTakesLongerPercent: slower(one.wheels),
        walkingTakesLongerPercent: slower(one.foot),
      })),
    buses: terms.lines.map(({ lineId, name, headwayMinutes, seats, fareCents }) => {
      const { runs = 0, riders = 0 } = whole?.buses[lineId] ?? {};
      return {
        line: name,
        everyMinutes: headwayMinutes,
        fareYuan: centsToYuan(fareCents),
        ...(whole === undefined ? {} : { day: `第 ${whole.day + 1} 天` }),
        runs,
        riders,
        seats: runs * seats,
        costYuan: centsToYuan(runs * terms.runCents),
      };
    }),
    ...(traffic.busesStopped === true ? { busesStopped: '镇上没钱，这会儿停开' } : {}),
  };
}
