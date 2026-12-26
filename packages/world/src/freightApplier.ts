/** The hour's list goes on the streets, and lorries come to where they were going (`freight.ts`). */
import { addInventory } from '@aivilization/economy';
import { registerWorldEventApplier } from './applierRegistry';
import type { WorldEvent } from './events';
import { freightOf, withLorries, writeFreight, type FreightArrivedPayload } from './freight';
import { withParcelReady } from './onlineTrade';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';
import { withHouseSupplied } from './settlement';
import { withTrafficHour } from './traffic';

type Arrived = FreightArrivedPayload['arrived'][number];

/** Into whose stock it goes, or what is there with it now. */
function unloaded(w: WorldProjection, one: Arrived, at: number): WorldProjection {
  const { goods, quantity, receiver, for: whom } = one;
  if (whom.kind === 'online-order') return withParcelReady(w, whom.id, at);
  if (whom.kind === 'house') return withHouseSupplied(w, whom.id, at);
  if (receiver?.kind === 'enterprise') {
    const firm = w.enterprises[receiver.id];
    if (firm === undefined) throw new Error('freight-unknown-firm');
    const inventory = addInventory(firm.inventory, goods, quantity);
    return {
      ...w,
      enterprises: cowSet('enterprises', w.enterprises, receiver.id, { ...firm, inventory }),
    };
  }
  if (receiver === undefined) return w;
  const agent = w.agents[receiver.id];
  if (agent === undefined) throw new Error('freight-unknown-agent');
  const inventory = addInventory(agent.inventory, goods, quantity);
  return { ...w, agents: cowSet('agents', w.agents, receiver.id, { ...agent, inventory }) };
}

function applyFreightEvent(w: WorldProjection, event: WorldEvent): WorldProjection | undefined {
  if (event.type === 'TrafficHourBegan')
    return withLorries(withTrafficHour(w, event.payload), event.payload.hour);
  if (event.type !== 'FreightArrived') return undefined;
  const { at, arrived } = event.payload;
  const left = { ...freightOf(w) };
  let next = w;
  for (const one of arrived) {
    const sent = left[one.id];
    if (sent === undefined || sent.goods !== one.goods || sent.quantity !== one.quantity)
      throw new Error(`freight-not-on-the-way:${one.id}`);
    delete left[one.id];
    next = unloaded(next, one, sent.lorry?.arrivesAt ?? at);
  }
  return writeFreight(next, left);
}
registerWorldEventApplier(applyFreightEvent);
