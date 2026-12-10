import { describe, expect, test } from 'vitest';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { applyW3CityEvent } from './w3CityApplier';
import { readW3CityProjection, writeW3CityProjection } from './handlers/districts';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

const agent = (agentId: string, balance: number) => ({
  agentId,
  locationId: 'home',
  physiology: { energy: 100, satiety: 100, health: 100 },
  educationScore: 0,
  balance,
  residentialTier: 1,
  job: null,
  inventory: {},
});

function world(): WorldProjection {
  return {
    agents: { employer: agent('employer', 1_000), landlord: agent('landlord', 0) },
    enterprises: {},
    treasury: 0,
    moneySupply: 1_000,
    clock: { now: 0 },
  } as unknown as WorldProjection;
}

const event = (type: string, payload: unknown, sequence = 1): WorldEvent =>
  ({
    id: `e${sequence}`,
    type,
    payload,
    occurredAt: 0,
    sequence,
    simulationId: 's',
    commandId: 'c',
  }) as unknown as WorldEvent;

describe('w3CityApplier (block Ⅲ city facts)', () => {
  test('a non-city event is not owned; a legacy projection never gains the sidecar', () => {
    const legacy = world();
    expect(applyW3CityEvent(legacy, event('AgentRegistered', {}))).toBeUndefined();
    expect(readW3CityProjection(legacy)).toBeUndefined();
  });

  test('boundary flows move the money supply by exactly the flow; a remittance moves none', () => {
    let w = writeW3CityProjection(world(), {});
    const access = {
      version: 'migrant-labor-v1',
      visitorId: 'm1',
      walletId: 'wallet:m1',
      canTakePublicVacancies: true,
      canSignEmployment: true,
      canRent: true,
      canRemitAbroad: true,
      countsInPopulation: false,
      holdsElectorate: false,
    };
    w = applyW3CityEvent(
      w,
      event('MigrantAccessGranted', { access, walletBalance: 100, placeId: 'gate', at: 0 }),
    )!;
    w = applyW3CityEvent(
      w,
      event(
        'MigrantEmployed',
        { visitorId: 'm1', employerId: 'employer', contractId: 'k', at: 0, wagePerDay: 50 },
        2,
      ),
    )!;
    const wage = createMoneyTransfer({
      transactionId: 'w',
      reason: 'nonresident-compensation',
      from: economicAccount('agent', 'employer'),
      to: economicAccount('external', 'wallet:m1'),
      amount: 50,
    });
    w = applyW3CityEvent(
      w,
      event(
        'MigrantWagePaid',
        {
          visitorId: 'm1',
          employerId: 'employer',
          contractId: 'k',
          amount: 50,
          transaction: wage,
          at: 0,
        },
        3,
      ),
    )!;
    expect(w.moneySupply).toBe(950);
    expect(w.agents['employer']!.balance).toBe(950);
    expect(readW3CityProjection(w)?.migrants?.['m1']?.walletBalance).toBe(150);
    const remit = createMoneyTransfer({
      transactionId: 'r',
      reason: 'nonresident-remittance-abroad',
      from: economicAccount('external', 'wallet:m1'),
      to: economicAccount('external', 'outside'),
      amount: 40,
    });
    w = applyW3CityEvent(
      w,
      event('MigrantRemitted', { visitorId: 'm1', amount: 40, transaction: remit, at: 0 }, 4),
    )!;
    expect(w.moneySupply).toBe(950);
    expect(readW3CityProjection(w)?.migrants?.['m1']?.walletBalance).toBe(110);
    // A remittance above the wallet can never enter a replay.
    expect(() =>
      applyW3CityEvent(
        w,
        event('MigrantRemitted', { visitorId: 'm1', amount: 500, transaction: remit, at: 0 }, 5),
      ),
    ).toThrow('w3-city-wallet-overdrawn:m1');
  });

  test('naturalization creates the resident and moves the wallet into circulation exactly once', () => {
    let w = writeW3CityProjection(world(), {
      migrants: {
        m1: {
          visitorId: 'm1',
          walletId: 'wallet:m1',
          walletBalance: 80,
          occupation: 'cook',
          arrivedAt: 0,
          placeId: 'gate',
          employments: [],
          housing: {
            landlordId: 'landlord',
            placeId: 'room',
            districtId: 'd',
            since: 0,
            paidThrough: 10,
          },
          factRefs: ['e0'],
        },
      },
    });
    const transaction = {
      transactionId: 't',
      reason: 'naturalization-capital-transfer',
      entries: [
        { account: economicAccount('external', 'wallet:m1'), amount: -80 },
        { account: economicAccount('agent', 'm1'), amount: 80 },
      ],
    };
    w = applyW3CityEvent(
      w,
      event('NaturalizationRegistered', { claimId: 'k', residentId: 'm1', transaction, at: 5 }),
    )!;
    expect(w.agents['m1']).toMatchObject({ balance: 80, residenceLocationId: 'room' });
    expect(w.moneySupply).toBe(1_080);
    expect(readW3CityProjection(w)?.migrants?.['m1']).toMatchObject({
      walletBalance: 0,
      residentId: 'm1',
    });
    expect(() =>
      applyW3CityEvent(
        w,
        event(
          'NaturalizationRegistered',
          { claimId: 'k2', residentId: 'm1', transaction, at: 6 },
          2,
        ),
      ),
    ).toThrow('w3-city-unknown-applicant:m1');
  });
});
