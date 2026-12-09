import { describe, expect, test } from 'vitest';
import { emptyPresenceLedger } from '@aivilization/commerce';
import {
  applyCProjectionEvent,
  createWorldProjection,
  registeredWorldEventAppliers,
} from '@aivilization/world';
import { createEventEnvelope } from '@aivilization/sim-core';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import {
  W2A_CATALOG_FRAGMENTS,
  assembleFeatureCapabilityCatalog,
} from '../featureCatalogFragments';
import { enabledFeatures, featureRegistration } from '../featureRegistry';
import { presenceLedgerRecord, runPresenceScenario } from './scenario';

const scenario = runPresenceScenario();
const step = (name: string) => scenario.steps.find((entry) => entry.step === name);

describe('presence-service-v2 on the 24-person golden town v2', () => {
  test('opening the fixture sells tea seats and inn beds', () => {
    expect(scenario.people).toBe(24);
    expect(scenario.version).toBe('presence-service-v2-scenario');
    expect(step('tea-seat-1')).toMatchObject({ outcome: 'accepted' });
    expect(step('tea-seat-2')).toMatchObject({ outcome: 'accepted' });
    expect(step('inn-bed-1')).toMatchObject({ outcome: 'accepted' });
  });

  test('one seat and one bed-night are sold once; another period is free', () => {
    expect(step('tea-seat-taken')?.detail).toContain('presence-slot-taken');
    expect(step('inn-bed-taken')?.detail).toContain('presence-slot-taken');
    expect(step('tea-seat-next-period')).toMatchObject({ outcome: 'accepted' });
    expect(step('inn-bed-next-night')).toMatchObject({ outcome: 'accepted' });
    expect(scenario.teaCoPresent).toEqual(['r-sun-chengyi']);
  });

  test('a failed kitchen lane releases the seat atomically, leaving no dangling occupancy', () => {
    expect(step('meal-kitchen-fails')?.detail).toContain('presence-lane-tool-busy');
    expect(step('meal-kitchen-ok')).toMatchObject({ outcome: 'accepted' });
    const ledger = scenario.live.w2aPresence;
    expect(ledger).toBeDefined();
    expect(presenceLedgerRecord(ledger!, 'res-meal-a')).toBeUndefined();
    expect(presenceLedgerRecord(ledger!, 'res-meal-b')).toMatchObject({ status: 'released' });
    expect(scenario.releasedLanesFree).toBe(true);
  });

  test('a genesis replay of the committed facts is byte-identical to the live run', () => {
    expect(scenario.events.length).toBe(7);
    expect(scenario.replayDigest).toBe(scenario.liveDigest);
    expect(JSON.stringify(scenario.replayed)).toBe(JSON.stringify(scenario.live));
  });
});

describe('removal drill: presence-service-v2 off leaves the legacy town untouched', () => {
  test('the feature row is off by default and adds no tool to the catalog', () => {
    expect(featureRegistration('presence-service-v2').enabledByDefault).toBe(false);
    expect(featureRegistration('presence-service-v2').projectionReducers).toEqual([
      'presenceReservations',
    ]);
    expect(enabledFeatures([])).toEqual([]);
    const fragment = W2A_CATALOG_FRAGMENTS.find((entry) => entry.feature === 'presence-service-v2');
    expect(fragment).toEqual({ feature: 'presence-service-v2', tools: [], skillPages: [] });
    const baseline = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, []);
    const enabled = assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, ['presence-service-v2']);
    expect(enabled).toEqual(baseline);
  });

  test('a presence fact cannot enter a town that did not enable the feature', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 0, tickDurationMs: 1_000 },
    });
    const event = createEventEnvelope({
      id: 'presence-without-feature',
      simulationId: 'presence-removal-drill',
      type: 'PresenceServiceReserved',
      occurredAt: 1_000,
      sequence: 1,
      payload: {
        reservationId: 'res-1',
        serviceId: 'service-1',
        slotKind: 'seat-slot' as const,
        customerId: 'resident-1',
        at: 1_000,
        change: 'reserved' as const,
        slotIndex: 0,
      },
    });
    expect(() => applyCProjectionEvent(projection, event)).toThrow('presence-service-not-enabled');
    expect(
      applyCProjectionEvent(projection, { ...event, type: 'NoSuchEvent' } as never),
    ).toBeUndefined();
  });

  test('the Track C applier is in the central registry', () => {
    expect(registeredWorldEventAppliers()).toContain(applyCProjectionEvent);
  });

  test('the ledger factory is empty until a fact arrives', () => {
    expect(emptyPresenceLedger().reservations).toEqual({});
  });
});
