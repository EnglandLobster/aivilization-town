/** Goods that are paid and on the way (`freight.ts` of the world), in the words a resident reads. */
import {
  freightExpectedAt,
  freightFor,
  trafficOf,
  type FreightFor,
  type WorldProjection,
} from '@aivilization/world';
import { portGateAt, type OutsidePort } from '@aivilization/economy';
import { formatTownTime } from './selfHeal';

type Whom = Pick<FreightFor, 'kind' | 'id'>;

/** What is on the way to somebody and about when it is there, the soonest first. */
export const onTheWayRows = (w: WorldProjection, whom: Whom, dayMs: number) =>
  freightFor(w, whom).map(({ goods, quantity, expectedAt }) => ({
    commodity: goods,
    quantity,
    arrivesAbout: formatTownTime(expectedAt, dayMs),
  }));

/** The first of these goods on the way to a firm: `钢材在路上，约 … 到`; undefined: none is. */
export function comingText(
  w: WorldProjection,
  enterpriseId: string,
  goods: readonly string[],
  dayMs: number,
): string | undefined {
  const one = freightFor(w, { kind: 'enterprise', id: enterpriseId }).find((each) =>
    goods.includes(each.goods),
  );
  return one && `${one.goods}在路上，约 ${formatTownTime(one.expectedAt, dayMs)} 到`;
}

/** About when something ordered at the port now is there. */
export function fromPortAbout(
  w: WorldProjection,
  port: Pick<OutsidePort, 'terms'>,
  whom: FreightFor,
  dayMs: number,
): string {
  const now = w.clock.now;
  const at = freightExpectedAt(w, {
    id: '',
    goods: '',
    quantity: 1,
    for: whom,
    from: trafficOf(w)?.terms.gate ?? '',
    orderedAt: now,
    readyAt: portGateAt(port.terms, now),
  });
  return formatTownTime(at, dayMs);
}
