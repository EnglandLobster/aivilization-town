import { expect, test } from 'vitest';
import type { OpenSocietyState } from '../../types';
import { committedTradeRecords } from './trades';

function state(): OpenSocietyState {
  return {
    world: {
      agents: { 'resident-1': {}, 'resident-2': {} },
      enterprises: { 'enterprise-1': {} },
    },
  } as unknown as OpenSocietyState;
}

test('only a completed order with two in-town parties is an inside-town trade', () => {
  const records = committedTradeRecords(
    {
      worldEvents: [
        { type: 'TradeExecuted', payload: {} },
        { type: 'ExternalTradeExecuted', payload: {} },
        {
          type: 'ResidentCommerceCommitted',
          payload: {
            events: [
              {
                type: 'OrderChanged',
                order: {
                  id: 'order-1',
                  status: 'completed',
                  buyerId: 'resident-1',
                  sellerId: 'enterprise-1',
                },
              },
              {
                type: 'OrderChanged',
                order: {
                  id: 'order-2',
                  status: 'completed',
                  buyerId: 'resident-1',
                },
              },
              {
                type: 'OrderChanged',
                order: {
                  id: 'order-3',
                  status: 'cancelled',
                  buyerId: 'resident-1',
                  sellerId: 'resident-2',
                },
              },
            ],
          },
        },
      ],
    } as never,
    state(),
  );
  expect(records).toEqual([
    { kind: 'amm', insideTown: false },
    { kind: 'external', insideTown: false },
    { kind: 'order', insideTown: true, orderId: 'order-1' },
    { kind: 'order', insideTown: false, orderId: 'order-2' },
  ]);
});
