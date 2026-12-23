import { describe, expect, test } from 'vitest';
import type { OpenSocietyState } from '../types';
import { homeBedsOf } from './homeBeds';

const HOME = 'home';
const DAY = 86_400_000;

/** A home of four beds held by `owner`: who lives there, who rents what (beds, from day, to day), who is family. */
const town = (input: {
  readonly living?: readonly string[];
  readonly leases?: readonly (readonly [string, number | undefined, number, number])[];
  readonly family?: readonly string[];
}) =>
  homeBedsOf(
    {
      world: {
        clock: { now: 0 },
        locations: { [HOME]: { locationId: HOME, kind: 'residence', capacity: 4 } },
        agents: Object.fromEntries(
          (input.living ?? []).map((id) => [
            id,
            { agentId: id, locationId: null, residenceLocationId: HOME },
          ]),
        ),
        w3Property: {
          property: {
            records: {
              t: { propertyId: 't', parcelId: 'p', rightKind: 'building-title', holderId: 'owner' },
            },
          },
        },
        services: {
          useRights: Object.fromEntries(
            (input.leases ?? []).map(([customerId, beds, from, to], index) => [
              `g${index}`,
              {
                grantId: `g${index}`,
                customerId,
                status: 'active',
                locationId: HOME,
                from: from * DAY,
                to: to * DAY,
                ...(beds === undefined ? {} : { capacityUnits: beds }),
              },
            ]),
          ),
        },
      },
      households: {
        partnerships: {},
        kin: { k: { id: 'k', status: 'active', memberIds: input.family ?? [] } },
      },
    } as unknown as OpenSocietyState,
    {
      society: {
        housing: { assignment: { permit: { homes: [{ parcelId: 'p', locationId: HOME }] } } },
      },
    } as never,
  );
const days = (from: number, to: number) => ({ from: from * DAY, to: to * DAY });

describe('the beds of a home', () => {
  test('a rented bed is taken once, before and after its tenant moves in', () => {
    const leases = [['t', 1, 0, 30]] as const;
    expect(town({ living: ['owner'], leases }).free(HOME, days(0, 30))).toBe(2);
    expect(town({ living: ['owner', 't'], leases }).free(HOME, days(0, 30))).toBe(2);
  });

  test('a tenant’s family sleeps in the beds the tenant rents', () => {
    const home = town({
      living: ['owner', 't', 'child'],
      leases: [['t', 2, 0, 30]],
      family: ['t', 'child'],
    });
    expect(home.free(HOME, days(0, 30))).toBe(1);
  });

  test('who has family there is offered the beds nobody sleeps in, not the family’s', () => {
    const home = town({ living: ['owner', 'x', 'y'], family: ['owner', 'cousin'] });
    expect(home.free(HOME, days(0, 30), 'cousin')).toBe(1);
    const rented = town({
      living: ['owner', 'x'],
      leases: [['cousin', 1, 0, 30]],
      family: ['owner', 'cousin'],
    });
    expect(rented.free(HOME, days(0, 30))).toBe(1);
  });

  test('beds let one after the other are one bed; a lease that begins within the time counts', () => {
    const leases = [
      ['a', 2, 0, 10],
      ['b', 2, 10, 20],
      ['c', 1, 15, 20],
    ] as const;
    expect(town({ leases }).free(HOME, days(0, 15))).toBe(2);
    expect(town({ leases }).free(HOME, days(0, 20))).toBe(1);
  });

  test('a full home: the tenant can go on renting, nobody else can move in', () => {
    const full = town({ living: ['owner', 'x', 'y', 't'], leases: [['t', 1, 0, 30]] });
    expect(full.free(HOME, days(30, 60), 't')).toBe(1);
    expect(town({ living: ['owner', 'x', 'y', 't'] }).free(HOME, days(0, 30), 't')).toBe(1);
    expect(full.free(HOME, days(0, 30))).toBe(0);
  });

  test('a bed that is let waits for its tenant; a whole place let is nobody else’s', () => {
    const waiting = town({ living: ['owner', 'x', 'y'], leases: [['t', 1, 0, 30]] });
    expect(waiting.bedFor('t', HOME)).toBe(true);
    expect(waiting.bedFor('cousin', HOME)).toBe(false);
    const whole = town({ leases: [['t', undefined, 0, 30]] });
    expect(whole.free(HOME, days(0, 30))).toBe(0);
    expect(whole.free(HOME, days(30, 60))).toBe(4);
    expect(whole.bedFor('t', HOME)).toBe(true);
  });
});
