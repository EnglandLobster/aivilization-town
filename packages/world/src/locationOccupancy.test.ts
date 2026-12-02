import { asAgentId, asLocationId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';

import { countTransitReservations, listAgentsAtLocation } from './locationOccupancy';
import type { WorldAgentState, WorldAgentTransitState } from './projection';

const agent = (agentId: string, locationId: string | null): WorldAgentState => ({
  agentId: asAgentId(agentId),
  locationId: locationId === null ? null : asLocationId(locationId),
  physiology: { energy: 100, satiety: 100, health: 100 },
  educationScore: 0,
  balance: 0,
  residentialTier: 1,
  job: null,
  inventory: {},
});

const transit = (agentId: string, toLocationId: string) =>
  ({
    agentId: asAgentId(agentId),
    toLocationId: asLocationId(toLocationId),
  }) as WorldAgentTransitState;

describe('location occupancy index', () => {
  test('matches a full scan, in projection order, for every location', () => {
    // Integer-like keys enumerate first in Object.values; the index must keep that order.
    const agents = Object.fromEntries(
      [
        agent('z', 'square'),
        agent('10', 'square'),
        agent('a', 'home'),
        agent('2', 'square'),
        agent('b', null),
        agent('B', 'home'),
      ].map((entry) => [entry.agentId, entry]),
    );
    for (const locationId of ['square', 'home', 'nowhere'].map(asLocationId)) {
      expect(listAgentsAtLocation(agents, locationId)).toEqual(
        Object.values(agents).filter((candidate) => candidate.locationId === locationId),
      );
    }
  });

  test('rebuilds when a reducer replaces the agents record', () => {
    const before = { a: agent('a', 'square'), b: agent('b', 'home') };
    expect(listAgentsAtLocation(before, asLocationId('square'))).toHaveLength(1);
    const after = { ...before, b: agent('b', 'square') };
    expect(listAgentsAtLocation(after, asLocationId('square')).map((a) => a.agentId)).toEqual([
      'a',
      'b',
    ]);
    expect(listAgentsAtLocation(before, asLocationId('square'))).toHaveLength(1);
  });

  test('counts in-flight reservations per destination', () => {
    const transits = {
      a: transit('a', 'square'),
      b: transit('b', 'square'),
      c: transit('c', 'home'),
    };
    expect(countTransitReservations(transits, asLocationId('square'))).toBe(2);
    expect(countTransitReservations(transits, asLocationId('home'))).toBe(1);
    expect(countTransitReservations(transits, asLocationId('nowhere'))).toBe(0);
    expect(countTransitReservations(undefined, asLocationId('square'))).toBe(0);
  });
});
