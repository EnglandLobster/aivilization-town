import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createOpenSocietyManifest } from '../../manifest';
import { ObservationHistory } from './history';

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
