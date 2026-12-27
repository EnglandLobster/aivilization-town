import type { InterTownOrderStatus } from './contracts';

/** The legal moves; anything else is a corrupt fact (the applier throws). */
export const INTER_TOWN_ORDER_TRANSITIONS: Readonly<
  Record<InterTownOrderStatus, readonly InterTownOrderStatus[]>
> = {
  ordered: ['sent', 'arrived', 'refunded'],
  sent: ['arrived'],
  arrived: [],
  refunded: [],
};

export function assertInterTownTransition(
  from: InterTownOrderStatus,
  to: InterTownOrderStatus,
): void {
  if (!INTER_TOWN_ORDER_TRANSITIONS[from].includes(to))
    throw new Error(`inter-town-order:transition:${from}->${to}`);
}
