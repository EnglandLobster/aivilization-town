import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../../manifest';
import { DEFAULT_KEYFRAME_EVERY_COMMITS, ObservationHistory } from './history';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test('structural relationships come from the committed household, enterprise and follow state', () => {
  const root = mkdtempSync(join(tmpdir(), 'observer-history-'));
  roots.push(root);
  const manifest = createOpenSocietyManifest({ count: 1, seed: 'observer-history' });
  const history = new ObservationHistory(root, manifest);
  const state = {
    households: {
      partnerships: {
        active: { id: 'active', status: 'active', memberIds: ['r1', 'r2'] },
        ended: { id: 'ended', status: 'ended', memberIds: ['r1', 'r3'] },
      },
      kin: {
        activeKin: { id: 'activeKin', status: 'active', memberIds: ['r1', 'r4'] },
        endedKin: { id: 'endedKin', status: 'ended', memberIds: ['r1', 'r5'] },
      },
    },
    world: {
      enterprises: {
        firm: { enterpriseId: 'firm', employeeAgentIds: ['r1'] },
        other: { enterpriseId: 'other', employeeAgentIds: [] },
      },
    },
    followEdges: { followers: { r2: ['r1'], r3: [] } },
  } as never;
  expect(history.structuralRelationships(state, 'r1')).toEqual([
    { otherId: 'r2', kind: 'partner', factId: 'household:active' },
    { otherId: 'r4', kind: 'kin', factId: 'kin:activeKin' },
    { otherId: 'firm', kind: 'employer', factId: 'enterprise:firm' },
    { otherId: 'r2', kind: 'follow', factId: 'follow:r2' },
  ]);
});

const guardManifest = createOpenSocietyManifest({
  count: 2,
  seed: 'history',
  simulationId: 'history',
});
const founded = () => {
  const root = mkdtempSync(join(tmpdir(), 'observation-history-'));
  roots.push(root);
  return new ObservationHistory(root, guardManifest);
};

describe('the observer history before any commit', () => {
  test('refuses a keyframe interval that is not a positive integer', () => {
    for (const interval of [0, -1, 1.5, Number.NaN])
      expect(() => new ObservationHistory('.', guardManifest, interval), String(interval)).toThrow(
        'invalid-observer-keyframe-interval',
      );
    expect(new ObservationHistory('.', guardManifest, 3).keyframeEveryCommits).toBe(3);
    expect(new ObservationHistory('.', guardManifest).keyframeEveryCommits).toBe(
      DEFAULT_KEYFRAME_EVERY_COMMITS,
    );
  });

  test('positions every query at the founding state and refuses negative or fractional ones', () => {
    const history = founded();
    expect(history.revision).toBe(0);
    expect(history.foundingTime).toBe(history.simulationTime);
    expect(history.clampCommit(10)).toBe(0);
    expect(history.clampTime(history.simulationTime + 1_000)).toBe(history.simulationTime);
    expect(history.commitAt(0)).toBe(0);
    expect(history.commitAt(history.simulationTime + 1)).toBe(0);
    expect(history.stateAt(5)).toBe(history.currentState);
    expect(history.commitsThrough(3)).toEqual([]);
    expect(history.keyframesThrough(3).map((keyframe) => keyframe.commit)).toEqual([0]);
    expect(history.countersAt(9)).toEqual(history.counterValues);
    expect(history.openingMoneySupply).toBe(history.currentState.world.moneySupply);
    for (const bad of [-1, 0.5, Number.POSITIVE_INFINITY]) {
      expect(() => history.clampCommit(bad)).toThrow('invalid-observer-commit');
      expect(() => history.clampTime(bad)).toThrow('invalid-observer-time');
    }
  });

  test('every resident starts with one founding stage and nothing else', () => {
    const history = founded();
    const [first] = Object.keys(history.currentState.residents).sort();
    const at = history.foundingTime;
    expect(history.transitionsFor(first!, at, at, 0)).toHaveLength(1);
    expect(history.transitionsFor(first!, at, at, 0)[0]).toMatchObject({ commit: 0, at });
    expect(history.ledgerFor(first!, 0, at, 0)).toEqual([]);
    expect(history.quotesFor(first!, 0, at, 0)).toEqual([]);
    expect(history.interactionsFor(first!, 0, at, 0)).toEqual([]);
    expect(history.ledgerFor('nobody', 0, at, 0)).toEqual([]);
  });
});
