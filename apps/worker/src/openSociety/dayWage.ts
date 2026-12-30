/** What a day's wage is the pay of: the full day of the town's pay policy; a shorter one, by its hours. */
import type { WorldProjection } from '@aivilization/world';
import { yuanText } from './units/humanUnits';

const minutesOf = (clock: string): number => {
  const [hours, minutes] = clock.split(':').map(Number);
  return hours! * 60 + minutes!;
};

/** How many hours of work a day's wage stands for. */
export const fullDayHours = ({ residentLabor }: WorldProjection): number =>
  (residentLabor?.configuration.pay.referenceSeconds ?? 28_800) / 3_600;

/** What the hours agreed on come to, where they are not a full day's. */
export function dayWageText(
  world: WorldProjection,
  dailyCents: number,
  agreed: { readonly from?: string | undefined; readonly until?: string | undefined } = {},
): string {
  const full = fullDayHours(world);
  const { from = '08:00', until = '16:00' } = agreed;
  const hours = ((minutesOf(until) - minutesOf(from) + 24 * 60) % (24 * 60)) / 60;
  const whole = `干满 ${full} 小时的钱`;
  return hours === full
    ? whole
    : `${whole}；${from} 到 ${until} 是 ${Math.round(hours * 100) / 100} 小时，一天 ${yuanText(Math.round((dailyCents * hours) / full))}`;
}
