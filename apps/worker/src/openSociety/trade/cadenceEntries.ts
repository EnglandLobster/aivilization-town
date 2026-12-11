/**
 * W5 block Ⅰ's cadence entries (RFC W5 §6 节拍). Block Ⅰ owns this file: it implements the
 * deadline check (a contract not dispatched by its deadline defaults and its escrow refund envelope
 * is sent) and flips `implemented`. Wave 0 registers the slot and produces nothing.
 */
import type { WorldEvent } from '@aivilization/world';
import type { DomainCadenceEntry, DomainCadenceInput } from '../cadences/registry';

export const TRADE_CADENCE_ENTRIES: readonly DomainCadenceEntry[] = [
  {
    id: 'inter-town-ship-deadline',
    domain: 'trade',
    feature: 'inter-town-trade-v1',
    period: 'day',
    atMinute: 0,
    description: 'Record contracts past their ship-by deadline as defaulted and send the refund.',
    implemented: false,
  },
];

export function advanceTradeCadences(input: DomainCadenceInput): readonly WorldEvent[] {
  void input;
  return [];
}
