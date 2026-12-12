/**
 * W5 block Ⅰ's cadence entries (RFC W5 §6 节拍): `inter-town-ship-deadline`. Every day at 00:00 the
 * seller's town records each contract still unshipped past its ship-by instant as defaulted, and the
 * same fact sends the `trade.default` envelope that returns the escrow to the buyer. It reads the
 * town's own sidecar only.
 */
import {
  interTownDeadlineFacts,
  readInterTownTradeState,
  type WorldEvent,
} from '@aivilization/world';
import type { DomainCadenceEntry, DomainCadenceInput } from '../cadences/registry';

export const TRADE_CADENCE_ENTRIES: readonly DomainCadenceEntry[] = [
  {
    id: 'inter-town-ship-deadline',
    domain: 'trade',
    feature: 'inter-town-trade-v1',
    period: 'day',
    atMinute: 0,
    description: 'Record contracts past their ship-by deadline as defaulted and send the refund.',
    implemented: true,
  },
];

/** True when a federation midnight falls in `(from, now]`. */
function midnightBetween(
  from: number,
  now: number,
  startsAt: number,
  dayLengthMs: number,
): boolean {
  return Math.floor((now - startsAt) / dayLengthMs) > Math.floor((from - startsAt) / dayLengthMs);
}

export function advanceTradeCadences(input: DomainCadenceInput): readonly WorldEvent[] {
  const sidecar = readInterTownTradeState(input.state.world);
  if (sidecar === undefined) return [];
  const { startsAt, dayLengthMs } = sidecar.federation;
  if (!midnightBetween(input.from, input.now, startsAt, dayLengthMs)) return [];
  const result = interTownDeadlineFacts({
    command: {
      id: `${input.requestId}:inter-town-ship-deadline`,
      simulationId: input.manifest.simulationId,
      issuedAt: input.now,
      actorId: 'system',
      nextSequence: input.state.worldSequence + 1,
    },
    projection: input.state.world,
  });
  return result.status === 'accepted' ? result.events : [];
}
