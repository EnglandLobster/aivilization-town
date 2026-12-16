/**
 * `online-trade-v1` daily sale settlement (`gen2.onlineTrade`): at the terms' daily `saleAt`
 * instant, outside buyers' existing port export willingness and daily export depth decide how many
 * units active online listings sell (never more than the port would take). The world's pure
 * `onlineSalesSettledEvent` builds the one committed fact; the runtime stops at that boundary.
 */
import {
  activeOnlineListings,
  dueOnlineSaleAt,
  onlineSalesSettledEvent,
  type TownDefinition,
} from '@aivilization/world';
import { currentPortDepthUsage } from './outsidePortV3Commands';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

export function onlineSalesEffects(input: {
  readonly state: OpenSocietyState;
  readonly definition: TownDefinition | undefined;
  readonly simulationId: string;
  readonly seed: string;
  readonly requestId: string;
  readonly dayMs?: number;
}): OpenSocietyEffects | undefined {
  const terms = input.definition?.gen2?.onlineTrade;
  const portTerms = input.definition?.w1?.port;
  const online = input.state.world.onlineTrade;
  if (terms === undefined || portTerms === undefined || online === undefined) return undefined;
  if (activeOnlineListings(online).length === 0) return undefined;
  const now = input.state.world.clock.now;
  const dayMs = input.dayMs ?? 86_400_000;
  const from = Math.max(online.lastSalesSettledAt, now - 2 * dayMs);
  const at = dueOnlineSaleAt(online, terms, from, now, dayMs);
  if (at === undefined) return undefined;
  const event = onlineSalesSettledEvent({
    state: online,
    terms,
    portTerms,
    portSeed: input.definition?.id ?? input.seed,
    portUsage: currentPortDepthUsage(input.state),
    at,
    requestId: input.requestId,
    simulationId: input.simulationId,
    nextSequence: input.state.worldSequence + 1,
  });
  return { worldEvents: [event] };
}
